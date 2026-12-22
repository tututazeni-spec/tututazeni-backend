// src/integrations/connectors/int-connectors.service.ts
// 19.4 Gestão de conectores: catálogo, configuração por empresa, teste de ligação, ativar/desativar.
// Segredos cifrados e nunca devolvidos (máscara); falhas repetidas passam o conector a ERRO e
// notificam o administrador (§19.4). Os restantes serviços pedem a configuração por aqui
// (`getActive`) — os módulos de negócio nunca chamam sistemas externos diretamente (§1.8).
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CONNECTOR_CATALOG,
  INT_AUDIT,
  SINGLE_ACTIVE_CATEGORIES,
  catalogEntry,
  type ConnectorCatalogEntry,
} from '../int.constants';
import { CreateConnectorDto, UpdateConnectorDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { IntContextService } from '../int-context.service';
import { IntNotifyService } from '../int-notify.service';
import {
  maskSecrets,
  mergeSecrets,
  openSecrets,
  scrub,
  sealSecrets,
  splitConfig,
  type SecretMap,
} from '../lib/vault';
import { IntConnectorTester } from './int-connector.tester';

const MAX_FAILURES = 3;

export interface OpenConnector {
  id: string;
  code: string;
  category: string;
  name: string;
  config: Record<string, unknown>;
  secrets: SecretMap;
  conflictPolicy: string;
}

@Injectable()
export class IntConnectorsService {
  private readonly logger = new Logger(IntConnectorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly notify: IntNotifyService,
    private readonly tester: IntConnectorTester,
  ) {}

  catalog(): ConnectorCatalogEntry[] {
    return [...CONNECTOR_CATALOG];
  }

  private view(row: {
    id: string;
    code: string;
    category: string;
    name: string;
    config: Prisma.JsonValue;
    secrets: string | null;
    status: string;
    consecutiveFailures: number;
    lastTestAt: Date | null;
    lastTestOk: boolean | null;
    lastTestMessage: string | null;
    syncFrequencyMinutes: number | null;
    conflictPolicy: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const entry = catalogEntry(row.code);
    return {
      id: row.id,
      code: row.code,
      category: row.category,
      name: row.name,
      status: row.status,
      config: row.config,
      // Só a máscara dos campos secretos — o valor nunca sai (§10).
      secrets: maskSecrets(entry?.fields ?? [], openSecrets(row.secrets)),
      consecutiveFailures: row.consecutiveFailures,
      lastTestAt: row.lastTestAt,
      lastTestOk: row.lastTestOk,
      lastTestMessage: row.lastTestMessage,
      syncFrequencyMinutes: row.syncFrequencyMinutes,
      conflictPolicy: row.conflictPolicy,
      level: entry?.level ?? 1,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async list(category?: string) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.intConnectorInstance.findMany({
      where: { tenantId, ...(category ? { category } : {}) },
      orderBy: [{ category: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(r => this.view(r));
  }

  private async load(id: string) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intConnectorInstance.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Conector não encontrado.');
    return row;
  }

  async get(id: string) {
    return this.view(await this.load(id));
  }

  async create(userId: number, dto: CreateConnectorDto) {
    const entry = catalogEntry(dto.code);
    if (!entry) throw new BadRequestException('Conector desconhecido.');
    if (!entry.available) {
      throw new BadRequestException('Este conector ainda não está disponível.');
    }
    const tenantId = await this.ctx.tenantId();
    const { config, secrets } = splitConfig(entry.fields, dto.config ?? {});
    const row = await this.prisma.intConnectorInstance.create({
      data: {
        tenantId,
        code: entry.code,
        category: entry.category,
        name: dto.name.trim(),
        config: config as Prisma.InputJsonValue,
        secrets: sealSecrets(secrets),
        conflictPolicy: dto.conflictPolicy ?? 'MANUAL',
        syncFrequencyMinutes: dto.syncFrequencyMinutes ?? null,
        createdById: userId,
      },
    });
    await this.audit.log(userId, 'CONNECTOR_CREATED', INT_AUDIT.CONNECTOR, row.id, {
      code: row.code,
      category: row.category,
    });
    return this.view(row);
  }

  async update(userId: number, id: string, dto: UpdateConnectorDto) {
    const row = await this.load(id);
    const entry = catalogEntry(row.code);
    const data: Prisma.IntConnectorInstanceUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.conflictPolicy !== undefined) data.conflictPolicy = dto.conflictPolicy;
    if (dto.syncFrequencyMinutes !== undefined)
      data.syncFrequencyMinutes = dto.syncFrequencyMinutes;
    const changed: string[] = Object.keys(data);
    if (dto.config && entry) {
      const next = splitConfig(entry.fields, dto.config);
      const prevConfig = (row.config ?? {}) as Record<string, unknown>;
      data.config = { ...prevConfig, ...next.config } as Prisma.InputJsonValue;
      data.secrets = sealSecrets(mergeSecrets(openSecrets(row.secrets), next.secrets));
      // Credenciais ou parâmetros novos → a ligação tem de ser testada outra vez antes de ativar.
      data.lastTestOk = null;
      data.lastTestAt = null;
      data.lastTestMessage = null;
      changed.push('config', ...Object.keys(next.secrets).map(k => `secret:${k}`));
    }
    const updated = await this.prisma.intConnectorInstance.update({ where: { id }, data });
    await this.audit.log(userId, 'CONNECTOR_UPDATED', INT_AUDIT.CONNECTOR, id, { changed });
    return this.view(updated);
  }

  async test(userId: number, id: string) {
    const row = await this.load(id);
    const entry = catalogEntry(row.code);
    if (!entry) throw new BadRequestException('Conector desconhecido.');
    const secrets = openSecrets(row.secrets);
    const result = await this.tester.run(
      entry,
      (row.config ?? {}) as Record<string, unknown>,
      secrets,
    );
    const message = scrub(result.message, secrets);
    await this.prisma.intConnectorInstance.update({
      where: { id },
      data: {
        lastTestAt: new Date(),
        lastTestOk: result.ok,
        lastTestMessage: message,
        ...(result.ok && row.status === 'ERROR'
          ? { status: 'INACTIVE', consecutiveFailures: 0 }
          : {}),
      },
    });
    await this.audit.log(userId, 'CONNECTOR_TESTED', INT_AUDIT.CONNECTOR, id, { ok: result.ok });
    return { ok: result.ok, message };
  }

  async activate(userId: number, id: string) {
    const row = await this.load(id);
    if (row.lastTestOk !== true) {
      throw new BadRequestException('Teste a ligação com sucesso antes de ativar o conector.');
    }
    if ((SINGLE_ACTIVE_CATEGORIES as readonly string[]).includes(row.category)) {
      const other = await this.prisma.intConnectorInstance.findFirst({
        where: { tenantId: row.tenantId, category: row.category, status: 'ACTIVE', NOT: { id } },
        select: { name: true },
      });
      if (other) {
        throw new ConflictException(
          `Já existe um conector ativo nesta categoria («${other.name}»). Desative-o primeiro.`,
        );
      }
    }
    const updated = await this.prisma.intConnectorInstance.update({
      where: { id },
      data: { status: 'ACTIVE', consecutiveFailures: 0 },
    });
    await this.audit.log(userId, 'CONNECTOR_ACTIVATED', INT_AUDIT.CONNECTOR, id, {
      code: row.code,
    });
    return this.view(updated);
  }

  async deactivate(userId: number, id: string) {
    await this.load(id);
    const updated = await this.prisma.intConnectorInstance.update({
      where: { id },
      data: { status: 'INACTIVE' },
    });
    await this.audit.log(userId, 'CONNECTOR_DEACTIVATED', INT_AUDIT.CONNECTOR, id);
    return this.view(updated);
  }

  async remove(userId: number, id: string) {
    const row = await this.load(id);
    if (row.status === 'ACTIVE') {
      throw new ConflictException('Desative o conector antes de o eliminar.');
    }
    await this.prisma.$transaction([
      this.prisma.intSyncMapping.deleteMany({ where: { connectorId: id } }),
      this.prisma.intConnectorInstance.delete({ where: { id } }),
    ]);
    await this.audit.log(userId, 'CONNECTOR_DELETED', INT_AUDIT.CONNECTOR, id, { code: row.code });
    return { deleted: true };
  }

  /** Configuração aberta (segredos decifrados) — uso interno dos serviços do módulo, nunca na API. */
  async open(id: string): Promise<OpenConnector> {
    const row = await this.load(id);
    return this.toOpen(row);
  }

  async getActive(category: string, code?: string): Promise<OpenConnector | null> {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intConnectorInstance.findFirst({
      where: { tenantId, category, status: 'ACTIVE', ...(code ? { code } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    return row ? this.toOpen(row) : null;
  }

  private toOpen(row: {
    id: string;
    code: string;
    category: string;
    name: string;
    config: Prisma.JsonValue;
    secrets: string | null;
    conflictPolicy: string;
  }): OpenConnector {
    return {
      id: row.id,
      code: row.code,
      category: row.category,
      name: row.name,
      config: (row.config ?? {}) as Record<string, unknown>,
      secrets: openSecrets(row.secrets),
      conflictPolicy: row.conflictPolicy,
    };
  }

  /** Falha de execução: ao fim de 3 seguidas o conector passa a ERRO e o administrador é avisado. */
  async recordFailure(connectorId: string, message: string): Promise<void> {
    try {
      const row = await this.prisma.intConnectorInstance.findUnique({ where: { id: connectorId } });
      if (!row) return;
      const failures = row.consecutiveFailures + 1;
      const toError = failures >= MAX_FAILURES && row.status === 'ACTIVE';
      await this.prisma.intConnectorInstance.update({
        where: { id: connectorId },
        data: {
          consecutiveFailures: failures,
          lastTestMessage: scrub(message, openSecrets(row.secrets)),
          ...(toError ? { status: 'ERROR' } : {}),
        },
      });
      if (toError) {
        await this.notify.admins(
          'Integração com erro',
          `O conector «${row.name}» falhou ${failures} vezes seguidas e foi suspenso. Verifique as credenciais e teste a ligação.`,
        );
      }
    } catch (e) {
      this.logger.warn(`recordFailure: ${e instanceof Error ? e.message : 'erro'}`);
    }
  }

  async recordSuccess(connectorId: string): Promise<void> {
    await this.prisma.intConnectorInstance
      .update({ where: { id: connectorId }, data: { consecutiveFailures: 0 } })
      .catch((): void => undefined);
  }
}
