// src/compliance/obligations/obligations.service.ts
// Aba 17.1 — Gestão de conformidade: obrigações legais, prazos, responsáveis e evidências.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  ComplianceFrequency,
  ComplianceObligation,
  ComplianceObligationStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { ComplianceAuditService, SYSTEM_ACTOR } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import {
  AddEvidenceDto,
  ChangeObligationStatusDto,
  CreateObligationDto,
  ObligationQueryDto,
  UpdateObligationDto,
} from './obligations.dto';

const DAY_MS = 86_400_000;
const OPEN: ComplianceObligationStatus[] = ['PENDING', 'IN_PROGRESS', 'OVERDUE'];

/** Avança uma data pela periodicidade (fim do mês respeitado: 31 Jan + 1 mês = 28/29 Fev). */
export function nextDueDate(from: Date, frequency: ComplianceFrequency): Date | null {
  const months = { ONCE: 0, MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 }[frequency];
  if (!months) return null;
  const d = new Date(from.getTime());
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d;
}

@Injectable()
export class ObligationsService {
  private readonly logger = new Logger(ObligationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── Leitura ─────────────────────────────────────────────────────────────

  async list(query: ObligationQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.ComplianceObligationWhereInput = { tenantId };
    if (query.category) where.category = query.category;
    if (query.status) where.status = query.status;
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.dueFrom || query.dueTo) {
      where.dueDate = {
        ...(query.dueFrom ? { gte: new Date(query.dueFrom) } : {}),
        ...(query.dueTo ? { lte: new Date(query.dueTo) } : {}),
      };
    }
    if (query.q) where.title = { contains: query.q, mode: 'insensitive' };

    const [rows, total] = await Promise.all([
      this.prisma.complianceObligation.findMany({
        where,
        orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip,
        take,
        include: { _count: { select: { evidences: true } } },
      }),
      this.prisma.complianceObligation.count({ where }),
    ]);
    return buildPaginatedResponse(await this.withOwners(rows), total, page, limit);
  }

  async findOne(id: string) {
    const row = await this.get(id);
    const full = await this.prisma.complianceObligation.findUniqueOrThrow({
      where: { id: row.id },
      include: {
        evidences: { orderBy: { createdAt: 'desc' } },
        lawItem: { select: { id: true, title: true, reference: true } },
      },
    });
    const [withOwner] = await this.withOwners([full]);
    return withOwner;
  }

  async stats() {
    const tenantId = await this.settings.resolveTenantId();
    const now = new Date();
    const soon = new Date(now.getTime() + 30 * DAY_MS);
    const [byStatus, dueSoon] = await Promise.all([
      this.prisma.complianceObligation.groupBy({
        by: ['status'],
        where: { tenantId },
        _count: { _all: true },
      }),
      this.prisma.complianceObligation.count({
        where: {
          tenantId,
          status: { in: ['PENDING', 'IN_PROGRESS'] },
          dueDate: { gte: now, lte: soon },
        },
      }),
    ]);
    const count = (s: ComplianceObligationStatus) =>
      byStatus.find(r => r.status === s)?._count._all ?? 0;
    return {
      pending: count('PENDING'),
      inProgress: count('IN_PROGRESS'),
      fulfilled: count('FULFILLED'),
      overdue: count('OVERDUE'),
      dueNext30Days: dueSoon,
      total: byStatus.reduce((n, r) => n + r._count._all, 0),
    };
  }

  // ─── Escrita ─────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateObligationDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    if (dto.lawItemId) await this.assertLawItem(tenantId, dto.lawItemId);
    const { dueDate, ...rest } = dto;
    const row = await this.prisma.complianceObligation.create({
      data: {
        ...rest,
        tenantId,
        dueDate: dueDate ? new Date(dueDate) : null,
        status: dueDate && new Date(dueDate) < new Date() ? 'OVERDUE' : 'PENDING',
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.OBLIGATION, row.id, {
      title: row.title,
      category: row.category,
      dueDate: row.dueDate,
    });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateObligationDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    if (current.status === 'FULFILLED') {
      throw new ConflictException('Reabra a obrigação antes de a editar.');
    }
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    if (dto.lawItemId) await this.assertLawItem(current.tenantId, dto.lawItemId);
    const { dueDate, ...rest } = dto;
    const data: Prisma.ComplianceObligationUpdateInput = { ...rest };
    if (dueDate !== undefined) {
      data.dueDate = new Date(dueDate);
      // Um novo prazo no futuro tira a obrigação de «atrasada»; no passado põe-na.
      data.status =
        new Date(dueDate) < new Date()
          ? 'OVERDUE'
          : current.status === 'OVERDUE'
            ? 'PENDING'
            : current.status;
      data.lastReminderAt = null;
    }
    const row = await this.prisma.complianceObligation.update({ where: { id }, data });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.OBLIGATION, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async changeStatus(user: CurrentUserData, id: string, dto: ChangeObligationStatusDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    if (dto.status === 'OVERDUE') {
      throw new BadRequestException('«Atrasada» é calculada pelo prazo; não se define à mão.');
    }
    if (dto.status === current.status) return current;

    if (dto.status === 'FULFILLED') {
      const cfg = await this.settings.get(current.tenantId);
      if (cfg.requireEvidenceToFulfill) {
        const evidences = await this.prisma.complianceObligationEvidence.count({
          where: { obligationId: id },
        });
        if (evidences === 0) {
          throw new BadRequestException(
            'Junte pelo menos uma evidência antes de dar a obrigação por cumprida.',
          );
        }
      }
    }

    const reopened = current.status === 'FULFILLED';
    const row = await this.prisma.complianceObligation.update({
      where: { id },
      data: {
        status: dto.status,
        fulfilledAt: dto.status === 'FULFILLED' ? new Date() : null,
        // Reaberta com o prazo já passado volta a ficar «atrasada» no próximo job.
        ...(reopened ? { lastReminderAt: null } : {}),
      },
    });
    await this.audit.log(user.id, 'STATUS_CHANGE', COMPLIANCE_AUDIT.OBLIGATION, id, {
      from: current.status,
      to: dto.status,
    });
    if (dto.status === 'FULFILLED') await this.spawnNextOccurrence(user.id, row);
    return row;
  }

  async remove(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const current = await this.get(id);
    await this.prisma.complianceObligation.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.OBLIGATION, id, {
      title: current.title,
      status: current.status,
    });
    return { deleted: true };
  }

  async addEvidence(user: CurrentUserData, id: string, dto: AddEvidenceDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    if (!dto.url && !dto.note) {
      throw new BadRequestException('Indique uma ligação, um ficheiro ou uma nota.');
    }
    const row = await this.prisma.complianceObligationEvidence.create({
      data: {
        tenantId: current.tenantId,
        obligationId: id,
        title: dto.title,
        url: dto.url ?? null,
        note: dto.note ?? null,
        addedById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.OBLIGATION_EVIDENCE, row.id, {
      obligationId: id,
      title: dto.title,
      hasFile: !!dto.url,
    });
    return row;
  }

  async removeEvidence(user: CurrentUserData, id: string, evidenceId: string) {
    assertCanWrite(user);
    const current = await this.get(id);
    const ev = await this.prisma.complianceObligationEvidence.findFirst({
      where: { id: evidenceId, obligationId: id },
    });
    if (!ev) throw new NotFoundException('Evidência não encontrada.');
    if (current.status === 'FULFILLED') {
      throw new ConflictException('Reabra a obrigação antes de remover evidências.');
    }
    await this.prisma.complianceObligationEvidence.delete({ where: { id: evidenceId } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.OBLIGATION_EVIDENCE, evidenceId, {
      obligationId: id,
    });
    return { deleted: true };
  }

  // ─── Job diário: atrasadas + alertas de prazo ────────────────────────────

  @Cron('10 7 * * *')
  async dailyJob(): Promise<void> {
    try {
      const r = await this.runDailyJob();
      this.logger.log(`Obrigações: ${r.markedOverdue} marcadas atrasadas, ${r.reminded} alertas`);
    } catch (e) {
      this.logger.error(`Falha no job de obrigações: ${e instanceof Error ? e.message : e}`);
    }
  }

  async runDailyJob(now = new Date()): Promise<{ markedOverdue: number; reminded: number }> {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);

    const overdue = await this.prisma.complianceObligation.findMany({
      where: { tenantId, status: { in: ['PENDING', 'IN_PROGRESS'] }, dueDate: { lt: now } },
      select: { id: true, title: true, ownerId: true },
    });
    if (overdue.length > 0) {
      await this.prisma.complianceObligation.updateMany({
        where: { id: { in: overdue.map(o => o.id) } },
        data: { status: 'OVERDUE' },
      });
      for (const o of overdue) {
        await this.audit.log(SYSTEM_ACTOR, 'STATUS_CHANGE', COMPLIANCE_AUDIT.OBLIGATION, o.id, {
          to: 'OVERDUE',
          automatic: true,
        });
        await this.notifyOwner(
          o.ownerId,
          'Obrigação em atraso',
          `«${o.title}» ultrapassou o prazo.`,
          o.id,
        );
      }
    }

    // Alerta uma vez por dia no máximo, enquanto faltarem ≤ reminderDaysBeforeDue dias.
    const horizon = new Date(now.getTime() + cfg.reminderDaysBeforeDue * DAY_MS);
    const yesterday = new Date(now.getTime() - DAY_MS);
    const dueSoon = await this.prisma.complianceObligation.findMany({
      where: {
        tenantId,
        status: { in: ['PENDING', 'IN_PROGRESS'] },
        ownerId: { not: null },
        dueDate: { gte: now, lte: horizon },
        OR: [{ lastReminderAt: null }, { lastReminderAt: { lt: yesterday } }],
      },
      select: { id: true, title: true, ownerId: true, dueDate: true },
    });
    for (const o of dueSoon) {
      const days = Math.max(0, Math.ceil(((o.dueDate as Date).getTime() - now.getTime()) / DAY_MS));
      await this.notifyOwner(
        o.ownerId,
        'Prazo de conformidade a aproximar-se',
        `«${o.title}» vence em ${days} ${days === 1 ? 'dia' : 'dias'}.`,
        o.id,
      );
      await this.prisma.complianceObligation.update({
        where: { id: o.id },
        data: { lastReminderAt: now },
      });
    }
    return { markedOverdue: overdue.length, reminded: dueSoon.length };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** Obrigação periódica cumprida → cria já a ocorrência seguinte (uma só vez). */
  private async spawnNextOccurrence(actorId: number, done: ComplianceObligation) {
    if (done.frequency === 'ONCE' || !done.dueDate) return;
    const next = nextDueDate(done.dueDate, done.frequency);
    if (!next) return;
    const exists = await this.prisma.complianceObligation.findFirst({
      where: { tenantId: done.tenantId, title: done.title, dueDate: next },
      select: { id: true },
    });
    if (exists) return;
    const created = await this.prisma.complianceObligation.create({
      data: {
        tenantId: done.tenantId,
        title: done.title,
        description: done.description,
        category: done.category,
        legalSource: done.legalSource,
        jurisdiction: done.jurisdiction,
        frequency: done.frequency,
        dueDate: next,
        ownerId: done.ownerId,
        lawItemId: done.lawItemId,
        createdById: actorId,
      },
    });
    await this.audit.log(actorId, 'CREATE', COMPLIANCE_AUDIT.OBLIGATION, created.id, {
      recurrenceOf: done.id,
      dueDate: next,
    });
  }

  private async notifyOwner(ownerId: number | null, title: string, message: string, id: string) {
    if (!ownerId) return;
    try {
      await this.notifications.send({
        userId: ownerId,
        type: 'COMPLIANCE_OBLIGATION',
        title,
        message,
        actionUrl: '/compliance',
        metadata: { obligationId: id },
      });
    } catch (e) {
      this.logger.warn(`Notificação de obrigação falhou: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async get(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.complianceObligation.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Obrigação não encontrada.');
    return row;
  }

  private async assertActiveUser(userId: number) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { active: true },
    });
    if (!u?.active)
      throw new BadRequestException('O responsável indicado não existe ou está inactivo.');
  }

  private async assertLawItem(tenantId: string, lawItemId: string) {
    const item = await this.prisma.complianceLawItem.findFirst({
      where: { id: lawItemId, OR: [{ tenantId }, { tenantId: null }] },
      select: { id: true },
    });
    if (!item) throw new BadRequestException('A norma indicada não existe no catálogo.');
  }

  private async withOwners<T extends { ownerId: number | null }>(rows: T[]) {
    const ids = [...new Set(rows.map(r => r.ownerId).filter((v): v is number => v != null))];
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    const byId = new Map(users.map(u => [u.id, u.fullName]));
    return rows.map(r => ({ ...r, ownerName: r.ownerId ? (byId.get(r.ownerId) ?? null) : null }));
  }
}
