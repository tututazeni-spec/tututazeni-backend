// src/integrations/sync/int-sync.service.ts
// 19.12 Gestão de sincronização: jobs idempotentes, fila com tentativas de espera crescente,
// bloqueio por conector, erros por item, mapeamentos de IDs externos e agendamento por conector.
// Sem Redis (decisão da Fase 0): a tabela IntSyncJob é a fila e um cron de 1 min é o relógio; a
// reivindicação do job é atómica (updateMany), por isso duas instâncias não o executam duas vezes.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { CreateSyncJobDto, MappingDto, MappingQueryDto, SyncJobsQueryDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { paged } from '../lib/paged';
import { IntContextService } from '../int-context.service';
import { IntNotifyService } from '../int-notify.service';
import { IntConnectorsService } from '../connectors/int-connectors.service';

export interface SyncItemFailure {
  reference?: string;
  field?: string;
  message: string;
}

export interface SyncOutcome {
  total: number;
  ok: number;
  errors: SyncItemFailure[];
  summary?: Record<string, unknown>;
}

export interface SyncRunContext {
  jobId: string;
  tenantId: string;
  connectorId: string | null;
  params: Record<string, unknown>;
  /** Presente em «repetir só os falhados»: referências a reprocessar. */
  onlyRefs?: string[];
}

export type SyncHandler = (ctx: SyncRunContext) => Promise<SyncOutcome>;

const BACKOFF_SECONDS = [60, 300, 1800];
const STALE_RUNNING_MS = 30 * 60 * 1000;

@Injectable()
export class IntSyncService {
  private readonly logger = new Logger(IntSyncService.name);
  private readonly handlers = new Map<string, SyncHandler>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly notify: IntNotifyService,
    private readonly connectors: IntConnectorsService,
  ) {}

  /** Cada fornecedor regista aqui o que sabe fazer; adicionar um não altera o resto (§3.3). */
  registerHandler(direction: 'PUSH' | 'PULL', entity: string, fn: SyncHandler): void {
    this.handlers.set(`${direction}:${entity}`, fn);
  }

  hasHandler(direction: string, entity: string): boolean {
    return this.handlers.has(`${direction}:${entity}`);
  }

  // ─── Criação e execução ────────────────────────────────────────────────
  async createJob(
    userId: number | null,
    dto: CreateSyncJobDto,
    trigger = 'MANUAL',
    idempotencyKey?: string,
  ) {
    const tenantId = await this.ctx.tenantId();
    const connector = await this.prisma.intConnectorInstance.findFirst({
      where: { id: dto.connectorId, tenantId },
      select: { id: true, status: true },
    });
    if (!connector) throw new NotFoundException('Conector não encontrado.');
    if (connector.status !== 'ACTIVE') {
      throw new BadRequestException('O conector tem de estar ativo para sincronizar.');
    }
    if (!this.hasHandler(dto.direction, dto.entity)) {
      throw new BadRequestException('Esta combinação de direção e entidade não é suportada.');
    }
    if (idempotencyKey) {
      const existing = await this.prisma.intSyncJob.findUnique({ where: { idempotencyKey } });
      if (existing) return { job: existing, duplicate: true };
    }
    try {
      const job = await this.prisma.intSyncJob.create({
        data: {
          tenantId,
          connectorId: connector.id,
          direction: dto.direction,
          entity: dto.entity,
          trigger,
          idempotencyKey: idempotencyKey ?? null,
          params: (dto.params ?? {}) as Prisma.InputJsonValue,
          requestedById: userId,
        },
      });
      if (userId) {
        await this.audit.log(userId, 'SYNC_JOB_CREATED', INT_AUDIT.SYNC_JOB, job.id, {
          entity: job.entity,
          direction: job.direction,
        });
      }
      return { job, duplicate: false };
    } catch (e) {
      // Corrida de dois pedidos com a mesma chave: devolve o que ganhou.
      if (
        idempotencyKey &&
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        const existing = await this.prisma.intSyncJob.findUnique({ where: { idempotencyKey } });
        if (existing) return { job: existing, duplicate: true };
      }
      throw e;
    }
  }

  /** Cria e executa já (pedidos manuais). */
  async createAndRun(
    userId: number | null,
    dto: CreateSyncJobDto,
    trigger = 'MANUAL',
    idempotencyKey?: string,
  ) {
    const created = await this.createJob(userId, dto, trigger, idempotencyKey);
    if (!created.duplicate) await this.run(created.job.id);
    return this.detail(created.job.id);
  }

  async run(jobId: string): Promise<void> {
    const job = await this.prisma.intSyncJob.findUnique({ where: { id: jobId } });
    if (!job || job.status !== 'PENDING') return;
    const handler = this.handlers.get(`${job.direction}:${job.entity}`);

    // Um conector de cada vez: se outro job está a correr, adia-se este (sem gastar tentativas).
    if (job.connectorId) {
      const busy = await this.prisma.intSyncJob.findFirst({
        where: {
          connectorId: job.connectorId,
          status: 'RUNNING',
          id: { not: job.id },
          startedAt: { gt: new Date(Date.now() - STALE_RUNNING_MS) },
        },
        select: { id: true },
      });
      if (busy) {
        await this.prisma.intSyncJob.update({
          where: { id: job.id },
          data: { nextAttemptAt: new Date(Date.now() + 60_000) },
        });
        return;
      }
    }

    const claimed = await this.prisma.intSyncJob.updateMany({
      where: { id: job.id, status: 'PENDING' },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
        attempts: { increment: 1 },
        nextAttemptAt: null,
      },
    });
    if (claimed.count === 0) return;
    const attempt = job.attempts + 1;

    try {
      if (!handler) throw new Error('Sem tratamento registado para esta entidade.');
      const params = (job.params ?? {}) as Record<string, unknown>;
      const onlyRefs = Array.isArray(params.onlyRefs) ? (params.onlyRefs as string[]) : undefined;
      const out = await handler({
        jobId: job.id,
        tenantId: job.tenantId,
        connectorId: job.connectorId,
        params,
        onlyRefs,
      });
      await this.finish(job.id, job.connectorId, out);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Erro desconhecido';
      await this.fail(job.id, job.connectorId, job.maxAttempts, attempt, message);
    }
  }

  private async finish(jobId: string, connectorId: string | null, out: SyncOutcome) {
    const failed = out.errors.length;
    const status =
      failed === 0
        ? 'COMPLETED'
        : out.ok > 0
          ? 'PARTIAL'
          : out.total === 0
            ? 'COMPLETED'
            : 'FAILED';
    if (failed > 0) {
      await this.prisma.intSyncItemError.createMany({
        data: out.errors.slice(0, 500).map(er => ({
          jobId,
          reference: er.reference?.slice(0, 120) ?? null,
          field: er.field?.slice(0, 60) ?? null,
          message: er.message.slice(0, 500),
        })),
      });
    }
    await this.prisma.intSyncJob.update({
      where: { id: jobId },
      data: {
        status,
        finishedAt: new Date(),
        totalItems: out.total,
        okItems: out.ok,
        errorItems: failed,
        error: null,
        summary: (out.summary ?? {}) as Prisma.InputJsonValue,
      },
    });
    if (connectorId) {
      if (status === 'FAILED')
        await this.connectors.recordFailure(connectorId, 'Todos os itens falharam.');
      else await this.connectors.recordSuccess(connectorId);
    }
  }

  private async fail(
    jobId: string,
    connectorId: string | null,
    maxAttempts: number,
    attempt: number,
    message: string,
  ) {
    const final = attempt >= maxAttempts;
    const wait = BACKOFF_SECONDS[Math.min(attempt - 1, BACKOFF_SECONDS.length - 1)];
    await this.prisma.intSyncJob.update({
      where: { id: jobId },
      data: final
        ? { status: 'FAILED', finishedAt: new Date(), error: message.slice(0, 500) }
        : {
            status: 'PENDING',
            error: message.slice(0, 500),
            nextAttemptAt: new Date(Date.now() + wait * 1000),
          },
    });
    if (connectorId) await this.connectors.recordFailure(connectorId, message);
    if (final) {
      await this.notify.admins(
        'Sincronização falhou',
        `Uma sincronização falhou após ${attempt} tentativas: ${message.slice(0, 200)}`,
      );
    }
  }

  /** Para operações síncronas (receção de resultados LMS, envio de lote) que também ficam no painel. */
  async recordCompleted(input: {
    userId: number | null;
    connectorId?: string | null;
    direction: 'PUSH' | 'PULL';
    entity: string;
    trigger?: string;
    idempotencyKey?: string;
    total: number;
    ok: number;
    errors: SyncItemFailure[];
    summary?: Record<string, unknown>;
  }) {
    const tenantId = await this.ctx.tenantId();
    const status = input.errors.length === 0 ? 'COMPLETED' : input.ok > 0 ? 'PARTIAL' : 'FAILED';
    const job = await this.prisma.intSyncJob.create({
      data: {
        tenantId,
        connectorId: input.connectorId ?? null,
        direction: input.direction,
        entity: input.entity,
        trigger: input.trigger ?? 'MANUAL',
        status,
        idempotencyKey: input.idempotencyKey ?? null,
        totalItems: input.total,
        okItems: input.ok,
        errorItems: input.errors.length,
        attempts: 1,
        startedAt: new Date(),
        finishedAt: new Date(),
        summary: (input.summary ?? {}) as Prisma.InputJsonValue,
        requestedById: input.userId,
        errors: {
          create: input.errors.slice(0, 500).map(er => ({
            reference: er.reference?.slice(0, 120) ?? null,
            field: er.field?.slice(0, 60) ?? null,
            message: er.message.slice(0, 500),
          })),
        },
      },
    });
    return job;
  }

  // ─── Consulta ──────────────────────────────────────────────────────────
  async list(q: SyncJobsQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 25;
    const where: Prisma.IntSyncJobWhereInput = {
      tenantId,
      ...(q.connectorId ? { connectorId: q.connectorId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lte: new Date(q.to) } : {}),
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.intSyncJob.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          connectorId: true,
          direction: true,
          entity: true,
          trigger: true,
          status: true,
          totalItems: true,
          okItems: true,
          errorItems: true,
          attempts: true,
          maxAttempts: true,
          nextAttemptAt: true,
          startedAt: true,
          finishedAt: true,
          error: true,
          createdAt: true,
        },
      }),
      this.prisma.intSyncJob.count({ where }),
    ]);
    return paged(items, total, page, limit);
  }

  async detail(id: string) {
    const tenantId = await this.ctx.tenantId();
    const job = await this.prisma.intSyncJob.findFirst({
      where: { id, tenantId },
      include: { errors: { orderBy: { createdAt: 'asc' }, take: 500 } },
    });
    if (!job) throw new NotFoundException('Sincronização não encontrada.');
    // `params` pode trazer referências internas; o resumo e os erros bastam ao painel.
    const { params: _params, ...rest } = job;
    return rest;
  }

  async retry(userId: number, id: string, onlyFailed: boolean) {
    const tenantId = await this.ctx.tenantId();
    const job = await this.prisma.intSyncJob.findFirst({
      where: { id, tenantId },
      include: { errors: { where: { resolved: false } } },
    });
    if (!job) throw new NotFoundException('Sincronização não encontrada.');
    if (job.status === 'RUNNING' || job.status === 'PENDING') {
      throw new BadRequestException('Esta sincronização ainda está em curso ou agendada.');
    }
    if (job.status === 'COMPLETED') {
      throw new BadRequestException('Esta sincronização já foi concluída sem erros.');
    }
    const params = { ...((job.params ?? {}) as Record<string, unknown>) };
    delete params.onlyRefs;
    if (onlyFailed) {
      const refs = job.errors.map(e => e.reference).filter((r): r is string => !!r);
      if (refs.length === 0) {
        throw new BadRequestException('Não há itens falhados identificáveis para repetir.');
      }
      params.onlyRefs = [...new Set(refs)];
    }
    await this.prisma.intSyncJob.update({
      where: { id },
      data: {
        status: 'PENDING',
        attempts: 0,
        error: null,
        nextAttemptAt: null,
        finishedAt: null,
        params: params as Prisma.InputJsonValue,
      },
    });
    await this.audit.log(userId, 'SYNC_JOB_RETRIED', INT_AUDIT.SYNC_JOB, id, { onlyFailed });
    await this.run(id);
    return this.detail(id);
  }

  async errors(jobId?: string, resolved?: boolean, page = 1, limit = 50) {
    const tenantId = await this.ctx.tenantId();
    const where: Prisma.IntSyncItemErrorWhereInput = {
      job: { tenantId },
      ...(jobId ? { jobId } : {}),
      ...(resolved !== undefined ? { resolved } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.intSyncItemError.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intSyncItemError.count({ where }),
    ]);
    return paged(items, total, page, limit);
  }

  async resolveError(userId: number, errorId: string, resolved: boolean) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intSyncItemError.findFirst({
      where: { id: errorId, job: { tenantId } },
      select: { id: true, jobId: true },
    });
    if (!row) throw new NotFoundException('Erro não encontrado.');
    const updated = await this.prisma.intSyncItemError.update({
      where: { id: errorId },
      data: { resolved },
    });
    await this.audit.log(userId, 'SYNC_ERROR_RESOLVED', INT_AUDIT.SYNC_JOB, row.jobId, {
      errorId,
      resolved,
    });
    return updated;
  }

  // ─── Mapeamentos ───────────────────────────────────────────────────────
  async mappings(q: MappingQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const where: Prisma.IntSyncMappingWhereInput = {
      tenantId,
      ...(q.connectorId ? { connectorId: q.connectorId } : {}),
      ...(q.entity ? { entity: q.entity } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.intSyncMapping.findMany({
        where,
        orderBy: [{ entity: 'asc' }, { internalId: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intSyncMapping.count({ where }),
    ]);
    return paged(items, total, page, limit);
  }

  async upsertMapping(userId: number, dto: MappingDto) {
    const tenantId = await this.ctx.tenantId();
    const connector = await this.prisma.intConnectorInstance.findFirst({
      where: { id: dto.connectorId, tenantId },
      select: { id: true },
    });
    if (!connector) throw new NotFoundException('Conector não encontrado.');
    const row = await this.prisma.intSyncMapping.upsert({
      where: {
        connectorId_entity_internalId: {
          connectorId: dto.connectorId,
          entity: dto.entity,
          internalId: dto.internalId,
        },
      },
      create: { tenantId, ...dto },
      update: { externalId: dto.externalId },
    });
    await this.audit.log(userId, 'SYNC_MAPPING_SAVED', INT_AUDIT.SYNC_MAPPING, row.id, {
      entity: dto.entity,
    });
    return row;
  }

  async deleteMapping(userId: number, id: string) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intSyncMapping.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Mapeamento não encontrado.');
    await this.prisma.intSyncMapping.delete({ where: { id } });
    await this.audit.log(userId, 'SYNC_MAPPING_DELETED', INT_AUDIT.SYNC_MAPPING, id, {
      entity: row.entity,
    });
    return { deleted: true };
  }

  async externalId(
    connectorId: string,
    entity: string,
    internalId: string,
  ): Promise<string | null> {
    const row = await this.prisma.intSyncMapping.findUnique({
      where: { connectorId_entity_internalId: { connectorId, entity, internalId } },
      select: { externalId: true },
    });
    return row?.externalId ?? null;
  }

  async internalId(
    connectorId: string,
    entity: string,
    externalId: string,
  ): Promise<string | null> {
    const row = await this.prisma.intSyncMapping.findFirst({
      where: { connectorId, entity, externalId },
      select: { internalId: true },
    });
    return row?.internalId ?? null;
  }

  // ─── Relógio ───────────────────────────────────────────────────────────
  @Cron('* * * * *')
  async tick(): Promise<void> {
    try {
      await this.runDue();
      await this.scheduleConnectors();
    } catch (e) {
      this.logger.error(
        `Ciclo de sincronização falhou: ${e instanceof Error ? e.message : 'erro'}`,
      );
    }
  }

  async runDue(): Promise<number> {
    const due = await this.prisma.intSyncJob.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } },
      orderBy: { nextAttemptAt: 'asc' },
      take: 20,
      select: { id: true },
    });
    for (const j of due) await this.run(j.id);
    return due.length;
  }

  /** Conectores com frequência definida geram um job por janela (chave de idempotência = janela). */
  async scheduleConnectors(now = new Date()): Promise<number> {
    const rows = await this.prisma.intConnectorInstance.findMany({
      where: { status: 'ACTIVE', syncFrequencyMinutes: { not: null } },
      select: { id: true, tenantId: true, config: true, syncFrequencyMinutes: true },
    });
    let created = 0;
    for (const c of rows) {
      const cfg = (c.config ?? {}) as Record<string, unknown>;
      const entity = typeof cfg.syncEntity === 'string' ? cfg.syncEntity : null;
      const direction = cfg.syncDirection === 'PULL' ? 'PULL' : 'PUSH';
      if (!entity || !this.hasHandler(direction, entity) || !c.syncFrequencyMinutes) continue;
      const slot = Math.floor(now.getTime() / (c.syncFrequencyMinutes * 60_000));
      const key = `SCHED:${c.id}:${entity}:${slot}`;
      const r = await this.createJob(
        null,
        { connectorId: c.id, direction, entity },
        'SCHEDULED',
        key,
      ).catch((): null => null);
      if (r && !r.duplicate) {
        created++;
        await this.run(r.job.id);
      }
    }
    return created;
  }
}
