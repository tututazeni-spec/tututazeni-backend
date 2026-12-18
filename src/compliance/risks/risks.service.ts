// src/compliance/risks/risks.service.ts
// Aba 17.8 — Gestão de riscos: matriz probabilidade × impacto (5×5), nível calculado no servidor.
// Constatações críticas de auditoria (17.6) e incidentes graves (17.10) geram risco aqui, sem
// alterar os módulos de origem: um job lê InternalAuditFinding/SecurityIncident e cria o risco
// (único por origem). Risco ALTO/CRÍTICO exige responsável e data de revisão.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ComplianceRiskLevel, ComplianceRiskStatus, Prisma, RiskLevel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { ComplianceAuditService, SYSTEM_ACTOR } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT, RISK_MATRIX_SIZE, RISK_SOURCE } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import {
  ChangeRiskStatusDto,
  CreateRiskDto,
  RiskFromSourceDto,
  RiskQueryDto,
  UpdateRiskDto,
} from './risks.dto';

const DAY_MS = 86_400_000;
const REVIEW_DAYS_DEFAULT = 30;

/** pontuação = probabilidade × impacto: 1–4 BAIXO, 5–9 MÉDIO, 10–16 ALTO, 17–25 CRÍTICO. */
export function riskLevelOf(score: number): ComplianceRiskLevel {
  if (score >= 17) return 'CRITICAL';
  if (score >= 10) return 'HIGH';
  if (score >= 5) return 'MEDIUM';
  return 'LOW';
}

export function requiresOwnerAndReview(level: ComplianceRiskLevel): boolean {
  return level === 'HIGH' || level === 'CRITICAL';
}

/** Probabilidade/impacto por omissão de um risco derivado de uma origem com esta gravidade. */
const DERIVED_SCORING: Partial<Record<RiskLevel, { probability: number; impact: number }>> = {
  CRITICAL: { probability: 5, impact: 4 }, // 20 → CRÍTICO
  HIGH: { probability: 4, impact: 3 }, // 12 → ALTO
};

@Injectable()
export class RisksService {
  private readonly logger = new Logger(RisksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── Leitura ─────────────────────────────────────────────────────────────

  async list(query: RiskQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.ComplianceRiskWhereInput = { tenantId };
    if (query.level) where.level = query.level;
    if (query.status) where.status = query.status;
    if (query.category) where.category = query.category;
    if (query.probability) where.probability = query.probability;
    if (query.impact) where.impact = query.impact;
    if (query.q) where.title = { contains: query.q, mode: 'insensitive' };
    const [rows, total] = await Promise.all([
      this.prisma.complianceRisk.findMany({
        where,
        orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
        skip,
        take,
      }),
      this.prisma.complianceRisk.count({ where }),
    ]);
    return buildPaginatedResponse(await this.withOwners(rows), total, page, limit);
  }

  async findOne(id: string) {
    const [row] = await this.withOwners([await this.get(id)]);
    return row;
  }

  /** Matriz 5×5 (riscos não fechados) + totais por nível. */
  async matrix() {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.complianceRisk.groupBy({
      by: ['probability', 'impact'],
      where: { tenantId, status: { not: 'CLOSED' } },
      _count: { _all: true },
    });
    const size = RISK_MATRIX_SIZE;
    const cells = Array.from({ length: size }, (_, p) =>
      Array.from({ length: size }, (_, i) => {
        const probability = p + 1;
        const impact = i + 1;
        const count =
          rows.find(r => r.probability === probability && r.impact === impact)?._count._all ?? 0;
        return {
          probability,
          impact,
          score: probability * impact,
          level: riskLevelOf(probability * impact),
          count,
        };
      }),
    );
    const byLevel = await this.prisma.complianceRisk.groupBy({
      by: ['level'],
      where: { tenantId, status: { not: 'CLOSED' } },
      _count: { _all: true },
    });
    const count = (l: ComplianceRiskLevel) => byLevel.find(r => r.level === l)?._count._all ?? 0;
    const overdueReview = await this.prisma.complianceRisk.count({
      where: { tenantId, status: { not: 'CLOSED' }, reviewDueAt: { lt: new Date() } },
    });
    return {
      cells,
      totals: {
        low: count('LOW'),
        medium: count('MEDIUM'),
        high: count('HIGH'),
        critical: count('CRITICAL'),
        overdueReview,
      },
    };
  }

  /** Origens graves ainda sem risco (para registo manual quando o job automático não as cobre). */
  async suggestions() {
    const tenantId = await this.settings.resolveTenantId();
    const [findings, incidents, linked] = await Promise.all([
      this.prisma.internalAuditFinding.findMany({
        where: { risk: { in: ['HIGH', 'CRITICAL'] } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: {
          id: true,
          title: true,
          risk: true,
          createdAt: true,
          audit: { select: { code: true, title: true } },
        },
      }),
      this.prisma.securityIncident.findMany({
        where: { severity: { in: ['HIGH', 'CRITICAL'] }, status: { not: 'CLOSED' } },
        orderBy: { detectedAt: 'desc' },
        take: 100,
        select: { id: true, code: true, title: true, severity: true, detectedAt: true },
      }),
      this.prisma.complianceRisk.findMany({
        where: { tenantId, sourceType: { not: null } },
        select: { sourceType: true, sourceId: true },
      }),
    ]);
    const linkedSet = new Set(linked.map(l => `${l.sourceType}:${l.sourceId}`));
    return {
      findings: findings
        .filter(f => !linkedSet.has(`${RISK_SOURCE.FINDING}:${f.id}`))
        .map(f => ({
          sourceType: RISK_SOURCE.FINDING,
          sourceId: String(f.id),
          title: f.title,
          severity: f.risk,
          reference: f.audit.code,
          detectedAt: f.createdAt,
        })),
      incidents: incidents
        .filter(i => !linkedSet.has(`${RISK_SOURCE.INCIDENT}:${i.id}`))
        .map(i => ({
          sourceType: RISK_SOURCE.INCIDENT,
          sourceId: String(i.id),
          title: i.title,
          severity: i.severity,
          reference: i.code,
          detectedAt: i.detectedAt,
        })),
    };
  }

  // ─── Escrita ─────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateRiskDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const score = dto.probability * dto.impact;
    const level = riskLevelOf(score);
    this.assertOwnerAndReview(level, dto.ownerId, dto.reviewDueAt);
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const { reviewDueAt, ...rest } = dto;
    const row = await this.prisma.complianceRisk.create({
      data: {
        ...rest,
        tenantId,
        score,
        level,
        reviewDueAt: reviewDueAt ? new Date(reviewDueAt) : null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.RISK, row.id, {
      title: row.title,
      score,
      level,
    });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateRiskDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    const probability = dto.probability ?? current.probability;
    const impact = dto.impact ?? current.impact;
    const score = probability * impact;
    const level = riskLevelOf(score);
    const ownerId = dto.ownerId ?? current.ownerId;
    const reviewDueAt = dto.reviewDueAt ? new Date(dto.reviewDueAt) : current.reviewDueAt;
    if (current.status !== 'CLOSED') this.assertOwnerAndReview(level, ownerId, reviewDueAt);
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const { reviewDueAt: _r, ...rest } = dto;
    const row = await this.prisma.complianceRisk.update({
      where: { id },
      data: {
        ...rest,
        probability,
        impact,
        score,
        level,
        ...(dto.reviewDueAt ? { reviewDueAt } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.RISK, id, {
      changed: Object.keys(dto),
      from: { score: current.score, level: current.level },
      to: { score, level },
    });
    return row;
  }

  async changeStatus(user: CurrentUserData, id: string, dto: ChangeRiskStatusDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    if (dto.status === current.status) return current;
    if (dto.status !== 'CLOSED') {
      this.assertOwnerAndReview(current.level, current.ownerId, current.reviewDueAt);
    }
    const row = await this.prisma.complianceRisk.update({
      where: { id },
      data: { status: dto.status, closedAt: dto.status === 'CLOSED' ? new Date() : null },
    });
    await this.audit.log(user.id, 'STATUS_CHANGE', COMPLIANCE_AUDIT.RISK, id, {
      from: current.status,
      to: dto.status,
    });
    return row;
  }

  async remove(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const current = await this.get(id);
    await this.prisma.complianceRisk.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.RISK, id, { title: current.title });
    return { deleted: true };
  }

  /** Regista manualmente um risco a partir de uma constatação ou de um incidente. */
  async createFromSource(user: CurrentUserData, dto: RiskFromSourceDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const created = await this.deriveFromSource(tenantId, dto.sourceType, dto.sourceId, user.id);
    if (!created) {
      throw new BadRequestException('A origem não existe ou já tem um risco associado.');
    }
    return created;
  }

  // ─── Job: riscos derivados de constatações críticas e incidentes graves ──

  @Cron('5 * * * *')
  async hourlySync(): Promise<void> {
    try {
      const r = await this.syncDerivedRisks();
      if (r.created > 0) this.logger.log(`Riscos derivados criados: ${r.created}`);
    } catch (e) {
      this.logger.error(
        `Falha ao sincronizar riscos derivados: ${e instanceof Error ? e.message : e}`,
      );
    }
  }

  /** Constatações CRÍTICAS e incidentes ALTOS/CRÍTICOS abertos → risco (único por origem). */
  async syncDerivedRisks(): Promise<{ created: number }> {
    const tenantId = await this.settings.resolveTenantId();
    const [findings, incidents] = await Promise.all([
      this.prisma.internalAuditFinding.findMany({
        where: { risk: 'CRITICAL' },
        select: { id: true },
      }),
      this.prisma.securityIncident.findMany({
        where: { severity: { in: ['HIGH', 'CRITICAL'] }, status: { not: 'CLOSED' } },
        select: { id: true },
      }),
    ]);
    let created = 0;
    for (const f of findings) {
      if (await this.deriveFromSource(tenantId, RISK_SOURCE.FINDING, String(f.id), SYSTEM_ACTOR))
        created++;
    }
    for (const i of incidents) {
      if (await this.deriveFromSource(tenantId, RISK_SOURCE.INCIDENT, String(i.id), SYSTEM_ACTOR))
        created++;
    }
    return { created };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** Cria o risco de uma origem se ainda não existir. Devolve null se não há nada a criar. */
  private async deriveFromSource(
    tenantId: string,
    sourceType: string,
    sourceId: string,
    actorId: number,
  ) {
    const exists = await this.prisma.complianceRisk.findUnique({
      where: { tenantId_sourceType_sourceId: { tenantId, sourceType, sourceId } },
      select: { id: true },
    });
    if (exists) return null;

    let draft: {
      title: string;
      description: string;
      category: 'LEGAL' | 'SECURITY';
      severity: RiskLevel;
      ownerId: number | null;
    } | null = null;

    if (sourceType === RISK_SOURCE.FINDING) {
      const f = await this.prisma.internalAuditFinding.findUnique({
        where: { id: Number(sourceId) },
        select: {
          title: true,
          description: true,
          risk: true,
          recommendation: true,
          audit: { select: { code: true, title: true, leadAuditorId: true } },
        },
      });
      if (!f) return null;
      draft = {
        title: `Auditoria ${f.audit.code}: ${f.title}`,
        description: [f.description, f.recommendation && `Recomendação: ${f.recommendation}`]
          .filter(Boolean)
          .join('\n\n'),
        category: 'LEGAL',
        severity: f.risk,
        ownerId: f.audit.leadAuditorId,
      };
    } else if (sourceType === RISK_SOURCE.INCIDENT) {
      const i = await this.prisma.securityIncident.findUnique({
        where: { id: Number(sourceId) },
        select: {
          code: true,
          title: true,
          description: true,
          severity: true,
          assigneeId: true,
          createdById: true,
        },
      });
      if (!i) return null;
      draft = {
        title: `Incidente ${i.code}: ${i.title}`,
        description: i.description ?? '',
        category: 'SECURITY',
        severity: i.severity,
        ownerId: i.assigneeId ?? i.createdById,
      };
    }
    if (!draft) return null;

    const scoring = DERIVED_SCORING[draft.severity] ?? { probability: 3, impact: 3 };
    const score = scoring.probability * scoring.impact;
    const level = riskLevelOf(score);
    const ownerId = (await this.activeUserOrNull(draft.ownerId)) ?? (await this.firstAdminId());
    try {
      const row = await this.prisma.complianceRisk.create({
        data: {
          tenantId,
          title: draft.title.slice(0, 200),
          description: draft.description || null,
          category: draft.category,
          probability: scoring.probability,
          impact: scoring.impact,
          score,
          level,
          ownerId,
          reviewDueAt: requiresOwnerAndReview(level)
            ? new Date(Date.now() + REVIEW_DAYS_DEFAULT * DAY_MS)
            : null,
          sourceType,
          sourceId,
          createdById: actorId === SYSTEM_ACTOR ? null : actorId,
        },
      });
      await this.audit.log(actorId, 'CREATE', COMPLIANCE_AUDIT.RISK, row.id, {
        sourceType,
        sourceId,
        level,
        automatic: actorId === SYSTEM_ACTOR,
      });
      await this.alertDpo(row.title, level, row.id);
      return row;
    } catch (e) {
      // Duas execuções em simultâneo: a outra ganhou.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
  }

  /** Incidente grave / constatação crítica: avisa o DPO (administradores activos). */
  private async alertDpo(title: string, level: ComplianceRiskLevel, riskId: string) {
    try {
      const admins = await this.prisma.user.findMany({
        where: { active: true, role: { name: Role.ADMIN } },
        select: { id: true },
      });
      if (admins.length === 0) return;
      await this.notifications.sendBulk({
        userIds: admins.map(a => a.id),
        type: 'COMPLIANCE_RISK',
        title: level === 'CRITICAL' ? 'Risco crítico registado' : 'Risco alto registado',
        message: title,
        priority: level === 'CRITICAL' ? 'CRITICAL' : 'HIGH',
        actionUrl: '/compliance',
        metadata: { riskId },
      });
    } catch (e) {
      this.logger.warn(`Alerta ao DPO falhou: ${e instanceof Error ? e.message : e}`);
    }
  }

  private assertOwnerAndReview(
    level: ComplianceRiskLevel,
    ownerId?: number | null,
    reviewDueAt?: string | Date | null,
  ) {
    if (requiresOwnerAndReview(level) && (!ownerId || !reviewDueAt)) {
      throw new BadRequestException(
        'Um risco alto ou crítico exige responsável e data de revisão.',
      );
    }
  }

  private async get(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.complianceRisk.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Risco não encontrado.');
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

  private async activeUserOrNull(userId: number | null): Promise<number | null> {
    if (!userId) return null;
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { active: true },
    });
    return u?.active ? userId : null;
  }

  private async firstAdminId(): Promise<number | null> {
    const a = await this.prisma.user.findFirst({
      where: { active: true, role: { name: Role.ADMIN } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    return a?.id ?? null;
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
