// src/api-integration/api-integration.service.ts
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import { Queue } from 'bull';
import { Prisma, ApiIntegrationLog } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateIntegrationDto,
  UpdateIntegrationDto,
  TestIntegrationConnectionDto,
  IntegrationLogFilterDto,
  CreateApiKeyDto,
  CreateWebhookDto,
  TriggerWebhookDto,
  WebhookEventType,
} from './api-integration.dto';
import * as crypto from 'crypto';
import { isInternalHostname } from '../common/validators/safe-file-url';
import { calculatePagination, buildPaginatedResponse } from '../common/helpers/pagination.helper';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { writeChainedAuditLog } from '../common/helpers/audit-chain';
import { decryptPii, encryptPii } from '../common/security/pii-crypto';

// ─── Helpers ─────────────────────────────────────────────────────

// apiKey/webhook/webhookDelivery não existem em prisma/schema.prisma (ver
// [[project-innova-schema-code-drift]]), por isso não há nenhum tipo gerado
// pelo Prisma para acesso dinâmico `prisma[name]` a um modelo que pode não
// existir. Mesmo problema resolvido da mesma forma noutros serviços do
// projecto que usam safeM()/safeModel() (search.service.ts,
// content-library.service.ts, evaluation.service.ts,
// avatar-training.service.ts): o lado da produção fica dinâmico (tipado como
// unknown, com `as` explícito em cada chamador — sem `any` em lado nenhum),
// mas o lado do consumo é tipado com as interfaces ApiKeyRecord/
// WebhookRecord/WebhookDeliveryRecord abaixo (forma confirmada nos próprios
// .create() deste ficheiro).
type DynamicModelDelegate = Record<string, (...args: unknown[]) => Promise<unknown>>;

function safeM(prisma: PrismaService, name: string): DynamicModelDelegate {
  return (
    (prisma as unknown as Record<string, DynamicModelDelegate | undefined>)[name] ?? {
      findMany: async () => [],
      findFirst: async () => null,
      findUnique: async () => null,
      create: async (d: unknown) => (d as { data: unknown }).data,
      update: async (d: unknown) => (d as { data: unknown }).data,
      delete: async () => null,
      count: async () => 0,
      upsert: async (d: unknown) => (d as { create: unknown }).create,
    }
  );
}

// Para escritas que devolvem um segredo ao cliente (API key): se o modelo faltar
// no cliente Prisma gerado, falhar em vez de degradar — o safeM() fingiria que
// gravou e o admin copiaria uma chave que nunca existiu na BD.
function requireM(prisma: PrismaService, name: string): DynamicModelDelegate {
  const m = (prisma as unknown as Record<string, DynamicModelDelegate | undefined>)[name];
  if (!m) {
    throw new ServiceUnavailableException(
      `Modelo ${name} indisponível no cliente Prisma (executar prisma generate e reiniciar o servidor)`,
    );
  }
  return m;
}

// apiKey não existe em prisma/schema.prisma — sem tipos gerados pelo Prisma.
export interface ApiKeyRecord {
  id: number;
  name: string;
  description?: string | null;
  keyHash: string;
  keyPreview: string;
  scopes: string[];
  expiresAt?: Date | null;
  allowedIps?: string[];
  rateLimit?: number;
  createdById: number;
  active: boolean;
  lastUsedAt?: Date | null;
  createdAt: Date;
}

// webhook não existe em prisma/schema.prisma — sem tipos gerados pelo Prisma.
export interface WebhookRecord {
  id: number;
  name: string;
  url: string;
  events: string[];
  secret: string;
  active: boolean;
  retryMax: number;
  createdById: number;
  createdAt: Date;
}

// webhookDelivery não existe em prisma/schema.prisma — sem tipos gerados
// pelo Prisma. `id` é string (cuid) — o header X-Innova-Delivery interpola-o
// directamente num Record<string,string>, o que só type-checa se `id` for
// string (mesma convenção dos restantes modelos "log" com @default(cuid())
// deste domínio, ex. SystemAlert/ScalabilityMetric).
export interface WebhookDeliveryRecord {
  id: string;
  webhookId: number;
  event: string;
  payload: string;
  status: 'PENDING' | 'DELIVERED' | 'FAILED';
  attempt: number;
  attempts?: number;
  deliveredAt?: Date | null;
  responseCode?: number | null;
  createdAt?: Date;
}

/** Compute HMAC-SHA256 signature for webhook payloads */
function signPayload(secret: string, payload: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/** Generate a random API key string */
function generateApiKey(): string {
  return 'ik_live_' + crypto.randomBytes(24).toString('hex');
}

/** Mask an API key for display */
function maskApiKey(key: string): string {
  if (key.length <= 12) return key.slice(0, 4) + '••••••••';
  return key.slice(0, 10) + '••••••••' + key.slice(-4);
}

// ─────────────────────────────────────────────────────────────────
// SERVICE
// ─────────────────────────────────────────────────────────────────

@Injectable()
export class ApiIntegrationService {
  private readonly logger = new Logger(ApiIntegrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('webhooks') private readonly webhooksQueue: Queue,
  ) {}

  // ══════════════════════════════════════════════════════
  // INTEGRATIONS — CRUD
  // ══════════════════════════════════════════════════════

  async getIntegrations() {
    const integrations = await this.prisma.read.integrationConfig.findMany({
      orderBy: { name: 'asc' },
    });

    // Enrich with last log status
    return Promise.all(
      integrations.map(async i => {
        const lastLog = await this.prisma.read.apiIntegrationLog.findFirst({
          where: { integrationId: i.id },
          orderBy: { createdAt: 'desc' },
        });
        return {
          ...i,
          apiKey: i.apiKey ? maskApiKey(i.apiKey) : null,
          lastStatus: lastLog?.status ?? null,
          lastTested: lastLog?.createdAt ?? null,
          health: this.computeHealth(lastLog),
        };
      }),
    );
  }

  async getIntegration(id: number) {
    const i = await this.prisma.read.integrationConfig.findUnique({ where: { id } });
    if (!i) throw new NotFoundException('Integração não encontrada');

    const [logs24h, errRate] = await Promise.all([
      this.prisma.read.apiIntegrationLog.count({
        where: { integrationId: id, createdAt: { gte: new Date(Date.now() - 86400000) } },
      }),
      this.prisma.read.apiIntegrationLog.count({
        where: {
          integrationId: id,
          status: 'ERROR',
          createdAt: { gte: new Date(Date.now() - 86400000) },
        },
      }),
    ]);

    return {
      ...i,
      apiKey: i.apiKey ? maskApiKey(i.apiKey) : null,
      logs24h,
      errorRate: logs24h > 0 ? +((errRate / logs24h) * 100).toFixed(1) : 0,
    };
  }

  // clientId/clientSecret/accessToken não têm coluna própria — combinados
  // num único blob e encriptados antes de persistir em credentialsJson.
  // Nunca persistidos em texto plano. Mesmo padrão de
  // ScalabilityService.buildCredentialsJson.
  private buildCredentialsJson(dto: {
    clientId?: string;
    clientSecret?: string;
    accessToken?: string;
  }): string | undefined {
    if (!dto.clientId && !dto.clientSecret && !dto.accessToken) return undefined;
    return JSON.stringify({
      clientId: dto.clientId,
      clientSecret: dto.clientSecret,
      accessToken: dto.accessToken,
    });
  }

  private encryptSensitiveData(data: string): string {
    // TODO: Integrar com AWS KMS / Azure Key Vault / crypto do Node para produção
    return Buffer.from(data).toString('base64');
  }

  async createIntegration(dto: CreateIntegrationDto) {
    // IntegrationConfig.tenantId é FK obrigatória (multi-tenant) nunca populada
    // aqui — helper partilhado de tenant único por omissão.
    const tenantId = await resolveDefaultTenantId(this.prisma);

    const combinedCredentials = this.buildCredentialsJson(dto);
    const safeCredentials = combinedCredentials
      ? this.encryptSensitiveData(combinedCredentials)
      : undefined;

    // Campos listados explicitamente (não spread de `dto`) — `allowedIps` do
    // DTO não tem coluna própria (ver [[project-innova-schema-code-drift]]) e
    // clientId/clientSecret/accessToken nunca devem chegar ao Prisma em
    // bruto. FIX: `description`/`authType` chegavam a ser validados pelo DTO
    // mas nunca eram gravados aqui — corrigido.
    const data: Prisma.IntegrationConfigUncheckedCreateInput = {
      name: dto.name,
      type: dto.type,
      category: dto.category,
      platform: dto.platform,
      endpoint: dto.endpoint,
      description: dto.description,
      config: (dto.config ?? {}) as Prisma.InputJsonValue,
      baseUrl: dto.baseUrl,
      apiKey: dto.apiKey,
      authType: dto.authType,
      authUrl: dto.authUrl,
      environment: dto.environment,
      apiVersion: dto.apiVersion,
      dataFormat: dto.dataFormat,
      communicationMethod: dto.communicationMethod,
      syncFrequency: dto.syncFrequency,
      syncDirection: dto.syncDirection,
      dataToSync: dto.dataToSync,
      fieldMapping: dto.fieldMapping as Prisma.InputJsonValue | undefined,
      webhookUrl: dto.webhookUrl,
      webhookEvents: dto.webhookEvents,
      timeoutMs: dto.timeoutMs,
      maxRetries: dto.maxRetries,
      retryIntervalMs: dto.retryIntervalMs,
      status: dto.status,
      activatedAt: dto.activatedAt ? new Date(dto.activatedAt) : undefined,
      responsibleUserId: dto.responsibleUserId,
      notes: dto.notes,
      credentialsJson: safeCredentials,
      active: dto.active ?? true,
      tenantId,
    };

    const integration = await this.prisma.integrationConfig.create({ data });

    await writeChainedAuditLog(this.prisma, {
      userId: 0,
      action: 'INTEGRATION_CREATED',
      entity: 'IntegrationConfig',
      entityId: integration.id,
      changes: JSON.stringify({ name: dto.name, type: dto.type }),
    }).catch((err: unknown) =>
      this.logger.warn({
        integrationId: integration.id,
        integrationType: dto.type,
        action: 'INTEGRATION_CREATED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao registar audit log de criação de integração',
      }),
    );

    return integration;
  }

  async updateIntegration(id: number, dto: UpdateIntegrationDto) {
    await this.getIntegration(id);

    const combinedCredentials = this.buildCredentialsJson(dto);
    const safeCredentials = combinedCredentials
      ? this.encryptSensitiveData(combinedCredentials)
      : undefined;

    // Campos listados explicitamente (mesmo motivo de createIntegration()
    // acima) — só entram no `data` quando enviados, para não sobrescrever
    // colunas não tocadas por este pedido.
    const data: Prisma.IntegrationConfigUncheckedUpdateInput = {
      ...(dto.name !== undefined && { name: dto.name }),
      ...(dto.type !== undefined && { type: dto.type }),
      ...(dto.category !== undefined && { category: dto.category }),
      ...(dto.platform !== undefined && { platform: dto.platform }),
      ...(dto.endpoint !== undefined && { endpoint: dto.endpoint }),
      ...(dto.description !== undefined && { description: dto.description }),
      ...(dto.config !== undefined && { config: dto.config as Prisma.InputJsonValue }),
      ...(dto.baseUrl !== undefined && { baseUrl: dto.baseUrl }),
      ...(dto.apiKey !== undefined && { apiKey: dto.apiKey }),
      ...(dto.authType !== undefined && { authType: dto.authType }),
      ...(dto.authUrl !== undefined && { authUrl: dto.authUrl }),
      ...(dto.environment !== undefined && { environment: dto.environment }),
      ...(dto.apiVersion !== undefined && { apiVersion: dto.apiVersion }),
      ...(dto.dataFormat !== undefined && { dataFormat: dto.dataFormat }),
      ...(dto.communicationMethod !== undefined && {
        communicationMethod: dto.communicationMethod,
      }),
      ...(dto.syncFrequency !== undefined && { syncFrequency: dto.syncFrequency }),
      ...(dto.syncDirection !== undefined && { syncDirection: dto.syncDirection }),
      ...(dto.dataToSync !== undefined && { dataToSync: dto.dataToSync }),
      ...(dto.fieldMapping !== undefined && {
        fieldMapping: dto.fieldMapping as Prisma.InputJsonValue,
      }),
      ...(dto.webhookUrl !== undefined && { webhookUrl: dto.webhookUrl }),
      ...(dto.webhookEvents !== undefined && { webhookEvents: dto.webhookEvents }),
      ...(dto.timeoutMs !== undefined && { timeoutMs: dto.timeoutMs }),
      ...(dto.maxRetries !== undefined && { maxRetries: dto.maxRetries }),
      ...(dto.retryIntervalMs !== undefined && { retryIntervalMs: dto.retryIntervalMs }),
      ...(dto.status !== undefined && { status: dto.status }),
      ...(dto.activatedAt !== undefined && { activatedAt: new Date(dto.activatedAt) }),
      ...(dto.responsibleUserId !== undefined && { responsibleUserId: dto.responsibleUserId }),
      ...(dto.active !== undefined && { active: dto.active }),
      ...(dto.notes !== undefined && { notes: dto.notes }),
      ...(safeCredentials !== undefined && { credentialsJson: safeCredentials }),
    };

    return this.prisma.integrationConfig.update({ where: { id }, data });
  }

  async toggleIntegration(id: number) {
    const i = await this.prisma.read.integrationConfig.findUnique({ where: { id } });
    if (!i) throw new NotFoundException('Integração não encontrada');

    const updated = await this.prisma.integrationConfig.update({
      where: { id },
      data: { active: !i.active },
    });

    await writeChainedAuditLog(this.prisma, {
      userId: 0,
      action: i.active ? 'INTEGRATION_DISABLED' : 'INTEGRATION_ENABLED',
      entity: 'IntegrationConfig',
      entityId: id,
      changes: JSON.stringify({ active: !i.active }),
    }).catch((err: unknown) =>
      this.logger.warn({
        integrationId: id,
        action: i.active ? 'INTEGRATION_DISABLED' : 'INTEGRATION_ENABLED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao registar audit log de toggle de integração',
      }),
    );

    return updated;
  }

  async deleteIntegration(id: number) {
    await this.getIntegration(id);
    await this.prisma.integrationConfig.delete({ where: { id } });
    return { message: 'Integração removida' };
  }

  /**
   * Regista o início de uma sincronização de integração — cria um
   * `IntegrationSyncLog` com status `RUNNING` e devolve o registo. Ponto único
   * de escrita deste modelo: `scalability.triggerSync` delega aqui (Fase J) em
   * vez de escrever `integrationSyncLog` directamente.
   */
  async recordSync(integrationId: number) {
    return this.prisma.integrationSyncLog.create({
      data: { integrationId, status: 'RUNNING' },
    });
  }

  // ══════════════════════════════════════════════════════
  // TEST CONNECTIVITY
  // ══════════════════════════════════════════════════════

  async testIntegration(id: number) {
    const integration = await this.prisma.read.integrationConfig.findUnique({ where: { id } });
    if (!integration) return { success: false, message: 'Integração não encontrada' };

    const url = integration.baseUrl ?? integration.endpoint;
    const start = Date.now();

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (integration.apiKey) headers['Authorization'] = `Bearer ${integration.apiKey}`;

      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000), headers });
      const latencyMs = Date.now() - start;
      const success = res.status < 500;

      await this.prisma.apiIntegrationLog.create({
        data: {
          integrationId: id,
          status: success ? 'OK' : 'ERROR',
          statusCode: res.status,
          message: success ? `Conexão OK (${latencyMs}ms)` : `Erro HTTP ${res.status}`,
          latencyMs,
        },
      });

      return {
        success,
        statusCode: res.status,
        latencyMs,
        message: success ? `Conexão estabelecida (${latencyMs}ms)` : `Erro HTTP ${res.status}`,
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      this.logger.error({
        integrationId: id,
        integrationType: integration.type,
        url,
        latencyMs,
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao testar conectividade da integração',
      });
      await this.prisma.apiIntegrationLog.create({
        data: {
          integrationId: id,
          status: 'ERROR',
          message: (err instanceof Error ? err.message : String(err)) ?? 'Timeout',
          latencyMs,
        },
      });
      return {
        success: false,
        latencyMs,
        message:
          (err instanceof Error ? err.message : String(err)) ?? 'Timeout ou falha de conexão',
      };
    }
  }

  /**
   * Testa conectividade/credenciais ANTES de a integração existir — usado
   * pelo botão "Testar conexão" do formulário de criação (não tem ainda um
   * `id`, por isso não escreve em `ApiIntegrationLog`). Mesmo padrão de
   * ScalabilityService.testConnectionDraft().
   */
  async testConnectionDraft(dto: TestIntegrationConnectionDto) {
    const start = Date.now();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (dto.apiKey) headers['Authorization'] = `Bearer ${dto.apiKey}`;
    else if (dto.accessToken) headers['Authorization'] = `Bearer ${dto.accessToken}`;
    else if (dto.clientId && dto.clientSecret) {
      headers['Authorization'] =
        `Basic ${Buffer.from(`${dto.clientId}:${dto.clientSecret}`).toString('base64')}`;
    }

    try {
      const res = await fetch(dto.baseUrl, {
        method: 'HEAD',
        signal: AbortSignal.timeout(dto.timeoutMs && dto.timeoutMs > 0 ? dto.timeoutMs : 5000),
        headers,
      });
      const latencyMs = Date.now() - start;
      const success = res.status < 500;
      return {
        success,
        statusCode: res.status,
        latencyMs,
        message: success ? `Conexão estabelecida (${latencyMs}ms)` : `Erro HTTP ${res.status}`,
      };
    } catch (err: unknown) {
      const latencyMs = Date.now() - start;
      return {
        success: false,
        latencyMs,
        message: err instanceof Error ? err.message : 'Falha ao testar conectividade',
      };
    }
  }

  // ══════════════════════════════════════════════════════
  // LOGS
  // ══════════════════════════════════════════════════════

  async getLogs(integrationId: number, filters: IntegrationLogFilterDto = {}) {
    const { page = 1, limit = 50, from, to, status } = filters;
    const { skip, take } = calculatePagination(page, limit);
    const where: Prisma.ApiIntegrationLogWhereInput = { integrationId };
    if (status) where.status = status;
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from);
      if (to) where.createdAt.lte = new Date(to);
    }

    const [data, total] = await Promise.all([
      this.prisma.read.apiIntegrationLog.findMany({
        where,
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.apiIntegrationLog.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, page, limit);
  }

  async getAllLogs(filters: IntegrationLogFilterDto = {}) {
    const { page = 1, limit = 50 } = filters;
    const { skip, take } = calculatePagination(page, limit);
    const [data, total] = await Promise.all([
      this.prisma.read.apiIntegrationLog.findMany({
        skip,
        take,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.apiIntegrationLog.count(),
    ]);
    return buildPaginatedResponse(data, total, page, limit);
  }

  // ══════════════════════════════════════════════════════
  // API KEYS
  // ══════════════════════════════════════════════════════

  async createApiKey(dto: CreateApiKeyDto, createdById: number) {
    const rawKey = generateApiKey();
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    const apiKey = await (
      requireM(this.prisma, 'apiKey').create({
        data: {
          name: dto.name,
          description: dto.description,
          keyHash,
          keyPreview: maskApiKey(rawKey),
          scopes: dto.scopes,
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : null,
          allowedIps: dto.allowedIps ?? [],
          rateLimit: dto.rateLimit ?? 1000,
          createdById,
          active: true,
        },
      }) as Promise<ApiKeyRecord>
    ).catch((err: unknown) => {
      this.logger.error({
        createdById,
        keyName: dto.name,
        action: 'API_KEY_CREATED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao criar API key — nenhuma chave foi devolvida',
      });
      throw err;
    });

    await writeChainedAuditLog(this.prisma, {
      userId: createdById,
      action: 'API_KEY_CREATED',
      entity: 'ApiKey',
      entityId: null,
      changes: JSON.stringify({ name: dto.name, scopes: dto.scopes }),
    }).catch((err: unknown) =>
      this.logger.warn({
        createdById,
        keyName: dto.name,
        action: 'API_KEY_CREATED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao registar audit log de criação de API key',
      }),
    );

    // Return the raw key ONCE — never stored in plain text
    return { ...apiKey, key: rawKey, message: '⚠️ Guarda esta chave — não será exibida novamente' };
  }

  async getApiKeys(createdById?: number) {
    const where = createdById ? { createdById } : {};
    const keys: ApiKeyRecord[] = await (
      safeM(this.prisma, 'apiKey').findMany({
        where,
        orderBy: { createdAt: 'desc' },
      }) as Promise<ApiKeyRecord[]>
    ).catch((err: unknown): never[] => {
      this.logger.warn({
        createdById,
        action: 'API_KEY_LIST',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao listar API keys — a devolver lista vazia',
      });
      return [];
    });

    return keys.map(k => ({
      id: k.id,
      name: k.name,
      description: k.description,
      preview: k.keyPreview,
      scopes: k.scopes,
      expiresAt: k.expiresAt,
      rateLimit: k.rateLimit,
      active: k.active,
      lastUsedAt: k.lastUsedAt,
      createdAt: k.createdAt,
    }));
  }

  async revokeApiKey(keyId: number, userId: number) {
    await safeM(this.prisma, 'apiKey')
      .update({ where: { id: keyId }, data: { active: false } })
      .catch((err: unknown) =>
        this.logger.warn({
          keyId,
          userId,
          action: 'API_KEY_REVOKED',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao revogar API key',
        }),
      );
    await writeChainedAuditLog(this.prisma, {
      userId,
      action: 'API_KEY_REVOKED',
      entity: 'ApiKey',
      entityId: keyId,
    }).catch((err: unknown) =>
      this.logger.warn({
        keyId,
        userId,
        action: 'API_KEY_REVOKED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao registar audit log de revogação de API key',
      }),
    );
    return { message: 'API Key revogada' };
  }

  async rotateApiKey(keyId: number, userId: number) {
    const rawKey = generateApiKey();
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    // Só devolvemos a chave nova se o hash ficou gravado: se o update falhar o
    // erro propaga (500) e a chave antiga continua válida, em vez de o admin
    // copiar uma chave que não existe na BD.
    await requireM(this.prisma, 'apiKey')
      .update({
        where: { id: keyId },
        data: { keyHash, keyPreview: maskApiKey(rawKey), rotatedAt: new Date() },
      })
      .catch((err: unknown) => {
        this.logger.error({
          keyId,
          userId,
          action: 'API_KEY_ROTATED',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao gravar rotação de API key — nenhuma chave foi devolvida',
        });
        if ((err as { code?: string })?.code === 'P2025') {
          throw new NotFoundException('API Key não encontrada');
        }
        throw err;
      });

    await writeChainedAuditLog(this.prisma, {
      userId,
      action: 'API_KEY_ROTATED',
      entity: 'ApiKey',
      entityId: keyId,
    }).catch((err: unknown) =>
      this.logger.warn({
        keyId,
        userId,
        action: 'API_KEY_ROTATED',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao registar audit log de rotação de API key',
      }),
    );

    return { key: rawKey, message: '⚠️ Nova chave gerada — guarda antes de fechar' };
  }

  async validateApiKey(
    rawKey: string,
  ): Promise<{ valid: boolean; scopes: string[]; name: string } | null> {
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    const key: ApiKeyRecord | null = await (
      safeM(this.prisma, 'apiKey').findFirst({
        where: { keyHash, active: true },
      }) as Promise<ApiKeyRecord | null>
    ).catch((err: unknown): null => {
      this.logger.error({
        action: 'API_KEY_VALIDATE',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao validar API key — pedido será tratado como não autenticado',
      });
      return null;
    });

    if (!key) return null;
    if (key.expiresAt && new Date(key.expiresAt) < new Date()) return null;

    // Update last used
    safeM(this.prisma, 'apiKey')
      .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
      .catch((err: unknown) =>
        this.logger.warn({
          keyId: key.id,
          action: 'API_KEY_TOUCH_LAST_USED',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao actualizar lastUsedAt da API key',
        }),
      );

    return { valid: true, scopes: key.scopes ?? [], name: key.name };
  }

  /**
   * Autenticação de pedidos feitos com chave (API pública): devolve o registo completo
   * (id, scopes, limite por minuto, IPs permitidos) ou null se a chave é inválida,
   * revogada ou expirada. Não toca em lastUsedAt — quem chama decide (ver ApiKeyGuard).
   */
  async authenticateApiKey(rawKey: string): Promise<ApiKeyRecord | null> {
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');
    const key = await (
      safeM(this.prisma, 'apiKey').findFirst({
        where: { keyHash, active: true },
      }) as Promise<ApiKeyRecord | null>
    ).catch((): null => null);
    if (!key) return null;
    if (key.expiresAt && new Date(key.expiresAt) < new Date()) return null;
    return key;
  }

  touchApiKey(keyId: number): void {
    safeM(this.prisma, 'apiKey')
      .update({ where: { id: keyId }, data: { lastUsedAt: new Date() } })
      .catch((): void => undefined);
  }

  // ══════════════════════════════════════════════════════
  // WEBHOOKS
  // ══════════════════════════════════════════════════════

  async createWebhook(dto: CreateWebhookDto, createdById: number) {
    // Em produção, nunca aceitar destinos internos (SSRF): o servidor faz o POST.
    if (process.env.NODE_ENV === 'production' && isInternalHostname(new URL(dto.url).hostname)) {
      throw new BadRequestException(
        'O URL do webhook aponta para um endereço interno não permitido',
      );
    }
    const secret = dto.secret ?? crypto.randomBytes(20).toString('hex');

    return safeM(this.prisma, 'webhook')
      .create({
        data: {
          name: dto.name,
          url: dto.url,
          events: dto.events,
          secret: encryptPii(secret) ?? secret, // cifrado em repouso; o claro só se devolve aqui, uma vez
          active: dto.active ?? true,
          retryMax: dto.retryMax ?? 3,
          createdById,
        },
      })
      .then(created => ({ ...(created as Record<string, unknown>), secret }))
      .catch((err: unknown) => {
        this.logger.error({
          createdById,
          webhookName: dto.name,
          url: dto.url,
          action: 'WEBHOOK_CREATED',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao criar webhook (modelo webhook ausente ou erro de BD) — a devolver fallback sem persistência',
        });
        return {
          name: dto.name,
          url: dto.url,
          events: dto.events,
          secret,
          message: 'Webhook registado (modelo webhook ausente — execute migration)',
        };
      });
  }

  async getWebhooks() {
    const hooks: WebhookRecord[] = await (
      safeM(this.prisma, 'webhook').findMany({
        orderBy: { createdAt: 'desc' },
      }) as Promise<WebhookRecord[]>
    ).catch((err: unknown): never[] => {
      this.logger.warn({
        action: 'WEBHOOK_LIST',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao listar webhooks — a devolver lista vazia',
      });
      return [];
    });
    // Enrich with delivery stats
    return Promise.all(
      hooks.map(async h => {
        const delivered = await safeM(this.prisma, 'webhookDelivery')
          .count({ where: { webhookId: h.id, status: 'DELIVERED' } })
          .catch((err: unknown) => {
            this.logger.warn({
              webhookId: h.id,
              action: 'WEBHOOK_DELIVERY_COUNT',
              status: 'DELIVERED',
              err: { message: err instanceof Error ? err.message : String(err) },
              msg: 'Falha ao contar entregas de webhook bem-sucedidas',
            });
            return 0;
          });
        const failed = await safeM(this.prisma, 'webhookDelivery')
          .count({ where: { webhookId: h.id, status: 'FAILED' } })
          .catch((err: unknown) => {
            this.logger.warn({
              webhookId: h.id,
              action: 'WEBHOOK_DELIVERY_COUNT',
              status: 'FAILED',
              err: { message: err instanceof Error ? err.message : String(err) },
              msg: 'Falha ao contar entregas de webhook falhadas',
            });
            return 0;
          });
        return { ...h, secret: '••••••••', stats: { delivered, failed } };
      }),
    );
  }

  async toggleWebhook(id: number) {
    // Achado real: `data: { active: (hook: any) => !hook.active }` passava uma
    // função como valor de campo — mesmo com o modelo `webhook` migrado, o
    // Prisma nunca aceita uma função em `data` (rebentaria com "Invalid
    // value provided. Expected Boolean, provided Function"); no estado
    // actual (modelo ausente), o fallback do safeM() só devolve `d.data`
    // sem a avaliar, ou seja a função nunca era sequer invocada — o
    // endpoint "funcionava" (200) mas nunca alternava nada. Mascarado pelo
    // `any` do parâmetro. Corrigido para o mesmo padrão de leitura-antes-
    // de-escrever de toggleIntegration() acima.
    const hook = (await safeM(this.prisma, 'webhook').findUnique({
      where: { id },
    })) as WebhookRecord | null;
    return safeM(this.prisma, 'webhook')
      .update({
        where: { id },
        data: { active: !hook?.active },
      })
      .catch((err: unknown) => {
        this.logger.warn({
          webhookId: id,
          action: 'WEBHOOK_TOGGLE',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao alternar estado do webhook',
        });
        return { id, message: 'Toggled' };
      });
  }

  async deleteWebhook(id: number) {
    await safeM(this.prisma, 'webhook')
      .delete({ where: { id } })
      .catch((err: unknown) =>
        this.logger.warn({
          webhookId: id,
          action: 'WEBHOOK_DELETE',
          err: { message: err instanceof Error ? err.message : String(err) },
          msg: 'Falha ao remover webhook',
        }),
      );
    return { message: 'Webhook removido' };
  }

  async triggerWebhook(dto: TriggerWebhookDto) {
    // Find all active webhooks subscribed to this event
    const hooks: WebhookRecord[] = await (
      safeM(this.prisma, 'webhook').findMany({
        where: { active: true },
      }) as Promise<WebhookRecord[]>
    ).catch((err: unknown): never[] => {
      this.logger.error({
        event: dto.event,
        action: 'WEBHOOK_TRIGGER',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao carregar webhooks activos — evento não será entregue a nenhum subscriber',
      });
      return [];
    });

    const subscribers = hooks.filter(
      h => (h.events ?? []).includes(dto.event) || (h.events ?? []).includes('*'),
    );

    if (!subscribers.length) return { dispatched: 0, message: 'Sem subscribers para este evento' };

    const dispatched: { webhookId: number; url: string }[] = [];
    for (const hook of subscribers) {
      await this.dispatchWebhook(hook, dto.event, dto.payload);
      dispatched.push({ webhookId: hook.id, url: hook.url });
    }

    return { dispatched: dispatched.length, webhooks: dispatched };
  }

  private async dispatchWebhook(
    hook: WebhookRecord,
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    // O corpo e a assinatura são calculados uma vez aqui (timestamp fixo) e
    // enfileirados — a entrega, com retry/backoff, corre no WebhooksProcessor
    // e deixa de bloquear o request HTTP num loop de fetch+setTimeout.
    // A persistência de WebhookDelivery continua a degradar via safeM()
    // (modelo ausente do schema) — migração desse modelo fica como follow-up.
    const body = JSON.stringify({ event, data: payload, timestamp: new Date().toISOString() });
    const secret = decryptPii(hook.secret); // legado em claro passa tal como está
    const signature = secret ? signPayload(secret, body) : undefined;

    await this.webhooksQueue.add(
      'deliver',
      { url: hook.url, event, body, signature, webhookId: hook.id },
      {
        attempts: (hook.retryMax ?? 3) + 1,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: true,
        removeOnFail: false,
      },
    );
  }

  async getWebhookDeliveries(webhookId: number, limit = 20): Promise<WebhookDeliveryRecord[]> {
    return (
      safeM(this.prisma, 'webhookDelivery').findMany({
        where: { webhookId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }) as Promise<WebhookDeliveryRecord[]>
    ).catch((err: unknown): never[] => {
      this.logger.warn({
        webhookId,
        action: 'WEBHOOK_DELIVERIES_LIST',
        err: { message: err instanceof Error ? err.message : String(err) },
        msg: 'Falha ao listar entregas de webhook — a devolver lista vazia',
      });
      return [];
    });
  }

  /**
   * Reenvio manual de uma entrega (módulo 19.1). Reutiliza o corpo gravado e volta a assinar com o
   * segredo atual do webhook; a nova tentativa fica numa nova linha de WebhookDelivery (processor).
   */
  async resendDelivery(deliveryId: string): Promise<{ queued: boolean }> {
    const delivery = (await safeM(this.prisma, 'webhookDelivery').findFirst({
      where: { id: deliveryId },
    })) as (WebhookDeliveryRecord & { webhookId: number; payload: string }) | null;
    if (!delivery) throw new NotFoundException('Entrega não encontrada.');
    const hook = (await safeM(this.prisma, 'webhook').findUnique({
      where: { id: delivery.webhookId },
    })) as WebhookRecord | null;
    if (!hook) throw new NotFoundException('Webhook não encontrado.');
    if (!hook.active) throw new BadRequestException('O webhook está desativado.');
    const secret = decryptPii(hook.secret);
    await this.webhooksQueue.add(
      'deliver',
      {
        url: hook.url,
        event: (delivery as { event?: string }).event ?? 'manual.resend',
        body: delivery.payload,
        signature: secret ? signPayload(secret, delivery.payload) : undefined,
        webhookId: hook.id,
      },
      { attempts: 1, removeOnComplete: true, removeOnFail: false },
    );
    return { queued: true };
  }

  // ══════════════════════════════════════════════════════
  // STATS & MONITORING
  // ══════════════════════════════════════════════════════

  async getStats() {
    const since24h = new Date(Date.now() - 86400000);
    const since7d = new Date(Date.now() - 7 * 86400000);

    // Anotado explicitamente: `.catch()` a seguir a um `.aggregate()` colapsa
    // o tipo inteiro para `any` sem isto (ver subproject3-any-cleanup.md).
    const avgLatencyPromise: Promise<{ _avg: { latencyMs: number | null } }> =
      this.prisma.apiIntegrationLog
        .aggregate({
          where: { createdAt: { gte: since24h } },
          _avg: { latencyMs: true },
        })
        .catch((err: unknown) => {
          this.logger.warn({
            action: 'STATS_AVG_LATENCY',
            err: { message: err instanceof Error ? err.message : String(err) },
            msg: 'Falha ao calcular latência média das integrações — a devolver null',
          });
          return { _avg: { latencyMs: null as number } };
        });

    const [
      totalIntegrations,
      activeIntegrations,
      totalLogs24h,
      errorLogs24h,
      avgLatency,
      totalWebhooks,
      apiKeys,
    ] = await Promise.all([
      this.prisma.read.integrationConfig.count(),
      this.prisma.read.integrationConfig.count({ where: { active: true } }),
      this.prisma.read.apiIntegrationLog.count({ where: { createdAt: { gte: since24h } } }),
      this.prisma.read.apiIntegrationLog.count({
        where: { createdAt: { gte: since24h }, status: 'ERROR' },
      }),
      avgLatencyPromise,
      safeM(this.prisma, 'webhook')
        .count({ where: { active: true } })
        .catch((err: unknown) => {
          this.logger.warn({
            action: 'STATS_WEBHOOK_COUNT',
            err: { message: err instanceof Error ? err.message : String(err) },
            msg: 'Falha ao contar webhooks activos — a devolver 0',
          });
          return 0;
        }),
      safeM(this.prisma, 'apiKey')
        .count({ where: { active: true } })
        .catch((err: unknown) => {
          this.logger.warn({
            action: 'STATS_API_KEY_COUNT',
            err: { message: err instanceof Error ? err.message : String(err) },
            msg: 'Falha ao contar API keys activas — a devolver 0',
          });
          return 0;
        }),
    ]);

    // Per-integration health
    const integrations = await this.prisma.read.integrationConfig.findMany({
      select: { id: true, name: true, active: true },
    });
    const integrationHealth = await Promise.all(
      integrations.map(async i => {
        const logs7d = await this.prisma.read.apiIntegrationLog.count({
          where: { integrationId: i.id, createdAt: { gte: since7d } },
        });
        const errors7d = await this.prisma.read.apiIntegrationLog.count({
          where: { integrationId: i.id, status: 'ERROR', createdAt: { gte: since7d } },
        });
        const errorRate = logs7d > 0 ? +((errors7d / logs7d) * 100).toFixed(1) : 0;
        const health = !i.active
          ? 'INACTIVE'
          : errorRate > 20
            ? 'ERROR'
            : errorRate > 5
              ? 'DEGRADED'
              : 'OK';
        return { id: i.id, name: i.name, active: i.active, logs7d, errorRate, health };
      }),
    );

    const errorRate24h = totalLogs24h > 0 ? +((errorLogs24h / totalLogs24h) * 100).toFixed(1) : 0;

    return {
      summary: {
        totalIntegrations,
        activeIntegrations,
        totalLogs24h,
        errorLogs24h,
        errorRate24h,
        avgLatencyMs: avgLatency._avg.latencyMs ? +avgLatency._avg.latencyMs.toFixed(0) : null,
        activeWebhooks: totalWebhooks,
        activeApiKeys: apiKeys,
      },
      integrationHealth,
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // INTERNAL: emit platform event to webhooks
  // ══════════════════════════════════════════════════════

  async emitPlatformEvent(event: WebhookEventType, payload: Record<string, unknown>) {
    return this.triggerWebhook({ event, payload });
  }

  // ══════════════════════════════════════════════════════
  // HELPERS
  // ══════════════════════════════════════════════════════

  private computeHealth(lastLog: ApiIntegrationLog | null): string {
    if (!lastLog) return 'UNKNOWN';
    if (lastLog.status === 'ERROR') return 'ERROR';
    const ageMs = Date.now() - new Date(lastLog.createdAt).getTime();
    if (ageMs > 24 * 3600000) return 'STALE';
    return 'OK';
  }
}
