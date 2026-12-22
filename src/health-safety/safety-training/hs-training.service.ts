// src/health-safety/safety-training/hs-training.service.ts
// Aba 10.7 — Formação em segurança: camada de REQUISITOS e CONFORMIDADE sobre Cursos, Trainings e
// Matrículas existentes (sem motor de formação próprio). O estado vem de Enrollment (COMPLETED),
// TrainingParticipant (COMPLETED/ATTENDED) e de formações externas registadas aqui.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  HrStatus,
  HsExternalTraining,
  HsRiskCategory,
  HsTrainingRequirement,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadsService } from '../../uploads/uploads.service';
import { EnrollmentsService } from '../../enrollments/enrollments.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT, HS_UPLOAD } from '../hs.constants';
import { addMonths } from '../medical-exams/hs-exams.service';
import { HsRisksService } from '../risk-management/hs-risks.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CreateExternalTrainingDto,
  CreateRequirementDto,
  EnrollRequirementDto,
  MatrixQueryDto,
  TrainingStatus,
  UpdateRequirementDto,
} from './hs-training.dto';

const DAY = 86_400_000;
export const EXTERNAL_TRAINING_OWNER = 'HS_EXTERNAL_TRAINING';

/** O requisito aplica-se a este colaborador? Sem nenhum âmbito = aplica-se a todos. (puro) */
export function requirementApplies(
  r: Pick<HsTrainingRequirement, 'positionIds' | 'departmentIds' | 'riskCategories'>,
  u: { positionId: number | null; departmentId: number | null },
  cats: ReadonlySet<HsRiskCategory>,
): boolean {
  const unscoped =
    r.positionIds.length === 0 && r.departmentIds.length === 0 && r.riskCategories.length === 0;
  if (unscoped) return true;
  if (u.positionId !== null && r.positionIds.includes(u.positionId)) return true;
  if (u.departmentId !== null && r.departmentIds.includes(u.departmentId)) return true;
  return r.riskCategories.some(c => cats.has(c));
}

/** Estado de conformidade a partir da última realização e da validade. (puro) */
export function trainingStatus(
  last: Date | null,
  validUntil: Date | null,
  now: Date,
  alertDays: number,
): TrainingStatus {
  if (!last) return 'NEVER';
  if (!validUntil) return 'VALID';
  if (validUntil.getTime() < now.getTime()) return 'EXPIRED';
  if (validUntil.getTime() - now.getTime() <= alertDays * DAY) return 'EXPIRING';
  return 'VALID';
}

export interface TrainingCell {
  requirementId: string;
  name: string;
  status: TrainingStatus;
  lastAt: Date | null;
  validUntil: Date | null;
  blocks: boolean;
}

export interface TrainingRow {
  userId: number;
  fullName: string;
  departmentId: number | null;
  cells: TrainingCell[];
  compliant: boolean;
}

interface Snapshot {
  requirements: HsTrainingRequirement[];
  users: { id: number; fullName: string; positionId: number | null; departmentId: number | null }[];
  catsByPos: Map<number, Set<HsRiskCategory>>;
  /** requirementId|userId → última realização e validade. */
  completion: Map<string, { last: Date; validUntil: Date | null }>;
  alertDays: number;
}

@Injectable()
export class HsTrainingService {
  private readonly logger = new Logger(HsTrainingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly risks: HsRisksService,
    private readonly enrollments: EnrollmentsService,
    private readonly uploads: UploadsService,
  ) {}

  private assertCanSee(p: HsProfile): void {
    if (!(p.isAdmin || p.isReader || p.isTechnician || p.isManager)) {
      throw new ForbiddenException('Sem acesso à conformidade de formação.');
    }
  }

  // ─── Requisitos ────────────────────────────────────────────────────────────

  async listRequirements(includeInactive = false) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsTrainingRequirement.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
  }

  async createRequirement(user: CurrentUserData, dto: CreateRequirementDto) {
    this.access.assertManage(await this.access.profile(user));
    if (!dto.courseId && !dto.trainingId) {
      // Permitido: requisito satisfeito só por formações externas. Fica registado como tal.
      this.logger.debug('Requisito sem curso/formação: só formações externas contam.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsTrainingRequirement.create({
      data: {
        tenantId,
        ...dto,
        positionIds: dto.positionIds ?? [],
        departmentIds: dto.departmentIds ?? [],
        riskCategories: dto.riskCategories ?? [],
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.TRAINING_REQUIREMENT, row.id, {
      name: row.name,
    });
    return row;
  }

  async updateRequirement(user: CurrentUserData, id: string, dto: UpdateRequirementDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsTrainingRequirement.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Requisito não encontrado.');
    const row = await this.prisma.hsTrainingRequirement.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.TRAINING_REQUIREMENT, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  // ─── Cálculo de conformidade ───────────────────────────────────────────────

  private async snapshot(
    tenantId: string,
    visible: number[] | null,
    requirementId?: string,
  ): Promise<Snapshot> {
    const cfg = await this.settings.get(tenantId);
    const requirements = await this.prisma.hsTrainingRequirement.findMany({
      where: { tenantId, isActive: true, ...(requirementId ? { id: requirementId } : {}) },
    });
    const userScope = visible ? { id: { in: visible } } : {};
    const [users, catsByPos] = await Promise.all([
      this.prisma.user.findMany({
        where: { hrStatus: HrStatus.ACTIVE, ...userScope },
        select: { id: true, fullName: true, positionId: true, departmentId: true },
        orderBy: { fullName: 'asc' },
      }),
      this.risks.categoriesByPosition(tenantId),
    ]);
    const courseIds = requirements.flatMap(r => (r.courseId ? [r.courseId] : []));
    const trainingIds = requirements.flatMap(r => (r.trainingId ? [r.trainingId] : []));
    const [enrolls, parts, externals] = await Promise.all([
      courseIds.length
        ? this.prisma.enrollment.findMany({
            where: {
              courseId: { in: courseIds },
              status: 'COMPLETED',
              ...(visible ? { userId: { in: visible } } : {}),
            },
            select: { courseId: true, userId: true, completedAt: true },
          })
        : Promise.resolve([]),
      trainingIds.length
        ? this.prisma.trainingParticipant.findMany({
            where: {
              trainingId: { in: trainingIds },
              status: { in: ['COMPLETED', 'ATTENDED'] },
              ...(visible ? { userId: { in: visible } } : {}),
            },
            select: {
              trainingId: true,
              userId: true,
              completedAt: true,
              session: { select: { sessionDate: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.hsExternalTraining.findMany({
        where: { tenantId, requirementId: { in: requirements.map(r => r.id) } },
      }),
    ]);

    const completion = new Map<string, { last: Date; validUntil: Date | null }>();
    const put = (
      reqId: string,
      userId: number,
      at: Date | null,
      explicitUntil: Date | null,
      months: number | null,
    ) => {
      if (!at) return;
      const key = `${reqId}|${userId}`;
      const until = explicitUntil ?? (months ? addMonths(at, months) : null);
      const cur = completion.get(key);
      if (!cur || at > cur.last) completion.set(key, { last: at, validUntil: until });
    };
    for (const r of requirements) {
      for (const e of enrolls)
        if (e.courseId === r.courseId) put(r.id, e.userId, e.completedAt, null, r.validityMonths);
      for (const t of parts) {
        if (t.trainingId === r.trainingId) {
          put(r.id, t.userId, t.completedAt ?? t.session.sessionDate, null, r.validityMonths);
        }
      }
    }
    for (const x of externals as HsExternalTraining[]) {
      const r = requirements.find(q => q.id === x.requirementId);
      put(x.requirementId, x.userId, x.completedAt, x.validUntil, r?.validityMonths ?? null);
    }
    return {
      requirements,
      users,
      catsByPos,
      completion,
      alertDays: Math.max(...cfg.expiryAlertDays, 30),
    };
  }

  private buildRows(s: Snapshot, now: Date): TrainingRow[] {
    const rows: TrainingRow[] = [];
    for (const u of s.users) {
      const cats = u.positionId
        ? (s.catsByPos.get(u.positionId) ?? new Set<HsRiskCategory>())
        : new Set<HsRiskCategory>();
      const cells: TrainingCell[] = [];
      for (const r of s.requirements) {
        if (!requirementApplies(r, u, cats)) continue;
        const c = s.completion.get(`${r.id}|${u.id}`) ?? null;
        cells.push({
          requirementId: r.id,
          name: r.name,
          status: trainingStatus(c?.last ?? null, c?.validUntil ?? null, now, s.alertDays),
          lastAt: c?.last ?? null,
          validUntil: c?.validUntil ?? null,
          blocks: r.blocksAssignment,
        });
      }
      if (cells.length === 0) continue;
      rows.push({
        userId: u.id,
        fullName: u.fullName,
        departmentId: u.departmentId,
        cells,
        compliant: cells.every(c => c.status === 'VALID' || c.status === 'EXPIRING'),
      });
    }
    return rows;
  }

  async complianceForTenant(tenantId: string, visible: number[] | null): Promise<TrainingRow[]> {
    return this.buildRows(await this.snapshot(tenantId, visible), new Date());
  }

  async matrix(user: CurrentUserData, q: MatrixQueryDto) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const tenantId = await this.settings.resolveTenantId();
    const snap = await this.snapshot(
      tenantId,
      await this.access.visibleUserIds(p),
      q.requirementId,
    );
    let rows = this.buildRows(snap, new Date());
    if (q.departmentId) rows = rows.filter(r => r.departmentId === q.departmentId);
    if (q.status) rows = rows.filter(r => r.cells.some(c => c.status === q.status));
    const { page, limit, skip } = pageParams(q.page, q.limit);
    return {
      ...buildPaginatedResponse(rows.slice(skip, skip + limit), rows.length, page, limit),
      requirements: snap.requirements.map(r => ({ id: r.id, name: r.name })),
    };
  }

  async mine(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = this.buildRows(await this.snapshot(tenantId, [user.id]), new Date());
    return rows[0]?.cells ?? [];
  }

  /** Calendário de caducidades (a vencer/vencidas), por data de validade. */
  async expirations(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = this.buildRows(
      await this.snapshot(tenantId, await this.access.visibleUserIds(p)),
      new Date(),
    );
    return rows
      .flatMap(r =>
        r.cells
          .filter(c => c.status === 'EXPIRING' || c.status === 'EXPIRED')
          .map(c => ({ userId: r.userId, fullName: r.fullName, ...c })),
      )
      .sort((a, b) => (a.validUntil?.getTime() ?? 0) - (b.validUntil?.getTime() ?? 0))
      .slice(0, 300);
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    return this.kpisForTenant(
      await this.settings.resolveTenantId(),
      await this.access.visibleUserIds(p),
    );
  }

  async kpisForTenant(tenantId: string, visible: number[] | null) {
    const rows = await this.complianceForTenant(tenantId, visible);
    const compliant = rows.filter(r => r.compliant).length;
    const expiring30 = rows.reduce(
      (n, r) => n + r.cells.filter(c => c.status === 'EXPIRING').length,
      0,
    );
    const without = rows.filter(r =>
      r.cells.some(c => c.status === 'NEVER' || c.status === 'EXPIRED'),
    ).length;
    // Horas de formação em segurança por colaborador (últimos 12 meses): cursos + externas.
    const since = addMonths(new Date(), -12);
    const reqs = await this.prisma.hsTrainingRequirement.findMany({
      where: { tenantId, isActive: true, courseId: { not: null } },
      select: { courseId: true },
    });
    const [enr, ext, active] = await Promise.all([
      this.prisma.enrollment.findMany({
        where: {
          courseId: { in: reqs.flatMap(r => (r.courseId ? [r.courseId] : [])) },
          status: 'COMPLETED',
          completedAt: { gte: since },
          ...(visible ? { userId: { in: visible } } : {}),
        },
        select: { course: { select: { workloadHours: true } } },
      }),
      this.prisma.hsExternalTraining.findMany({
        where: {
          tenantId,
          completedAt: { gte: since },
          ...(visible ? { userId: { in: visible } } : {}),
        },
        select: { hours: true },
      }),
      this.prisma.user.count({
        where: { hrStatus: HrStatus.ACTIVE, ...(visible ? { id: { in: visible } } : {}) },
      }),
    ]);
    const hours =
      enr.reduce((s, e) => s + (e.course.workloadHours ?? 0), 0) +
      ext.reduce((s, e) => s + Number(e.hours ?? 0), 0);
    return {
      compliancePct: rows.length === 0 ? null : Math.round((compliant / rows.length) * 100),
      expiring30,
      withoutRequired: without,
      hoursPerWorker: active === 0 ? 0 : Math.round((hours / active) * 10) / 10,
    };
  }

  // ─── Inscrição automática/sugerida ─────────────────────────────────────────

  /** Inscreve nos cursos existentes quem precisa (nunca realizou, caducou ou vai caducar). */
  async enrollNeeded(user: CurrentUserData, dto: EnrollRequirementDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const req = await this.prisma.hsTrainingRequirement.findFirst({
      where: { id: dto.requirementId, tenantId },
    });
    if (!req) throw new NotFoundException('Requisito não encontrado.');
    if (!req.courseId) {
      throw new BadRequestException('Este requisito não tem um curso associado para inscrição.');
    }
    const rows = await this.complianceForTenant(tenantId, null);
    const needing = rows
      .filter(r => (dto.userIds ? dto.userIds.includes(r.userId) : true))
      .filter(r => r.cells.some(c => c.requirementId === req.id && c.status !== 'VALID'))
      .map(r => r.userId);
    let enrolled = 0;
    let skipped = 0;
    for (const userId of needing) {
      try {
        await this.enrollments.enroll({
          userId,
          courseId: req.courseId,
          mandatory: true,
          origin: 'RULE_ENGINE',
          deadline: dto.deadline?.toISOString(),
          assignedById: user.id,
        });
        enrolled++;
      } catch (e) {
        if (e instanceof ConflictException) skipped++;
        else {
          skipped++;
          this.logger.warn({
            action: 'HS_TRAINING_ENROLL',
            userId,
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Inscrição não criada',
          });
        }
      }
    }
    await this.audit.log(user.id, 'ENROLL', HS_AUDIT.TRAINING_REQUIREMENT, req.id, {
      enrolled,
      skipped,
    });
    return { enrolled, skipped };
  }

  /** Verifica se um colaborador pode ocupar postos de risco (alerta ou bloqueio conforme a configuração). */
  async checkAssignment(user: CurrentUserData, userId: number) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    await this.access.assertCanSeeUser(p, userId);
    return this.assignmentState(userId);
  }

  async assignmentState(userId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const rows = this.buildRows(await this.snapshot(tenantId, [userId]), new Date());
    const missing = (rows[0]?.cells ?? []).filter(
      c => c.blocks && (c.status === 'NEVER' || c.status === 'EXPIRED'),
    );
    return {
      ok: missing.length === 0,
      blocking: cfg.blockUntrainedAssignment && missing.length > 0,
      missing: missing.map(m => ({
        requirementId: m.requirementId,
        name: m.name,
        status: m.status,
      })),
    };
  }

  /** Para outros módulos atribuírem postos de risco: lança erro só se o tenant escolheu bloquear. */
  async assertTrainedForRiskPost(userId: number): Promise<void> {
    const s = await this.assignmentState(userId);
    if (s.blocking) {
      throw new ForbiddenException(
        `O colaborador não tem a formação obrigatória válida: ${s.missing.map(m => m.name).join(', ')}.`,
      );
    }
  }

  // ─── Formações externas ────────────────────────────────────────────────────

  async listExternal(user: CurrentUserData, userId?: number) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const visible = await this.access.visibleUserIds(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsExternalTraining.findMany({
      where: {
        tenantId,
        ...(userId ? { userId } : {}),
        ...(visible
          ? { userId: userId ? (visible.includes(userId) ? userId : -1) : { in: visible } }
          : {}),
      },
      include: { requirement: { select: { name: true } } },
      orderBy: { completedAt: 'desc' },
      take: 200,
    });
  }

  async addExternal(user: CurrentUserData, dto: CreateExternalTrainingDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const req = await this.prisma.hsTrainingRequirement.findFirst({
      where: { id: dto.requirementId, tenantId },
    });
    if (!req) throw new NotFoundException('Requisito não encontrado.');
    const id = randomUUID();
    if (dto.fileId) {
      await this.uploads.claim(dto.fileId, user.id, {
        type: EXTERNAL_TRAINING_OWNER,
        id,
        purpose: HS_UPLOAD.EVIDENCE,
      });
    }
    let row: HsExternalTraining;
    try {
      row = await this.prisma.hsExternalTraining.create({
        data: {
          id,
          tenantId,
          requirementId: dto.requirementId,
          userId: dto.userId,
          entityName: dto.entityName,
          completedAt: dto.completedAt,
          validUntil: dto.validUntil,
          hours: dto.hours !== undefined ? new Prisma.Decimal(dto.hours) : null,
          fileId: dto.fileId,
          createdById: user.id,
        },
      });
    } catch (e) {
      if (dto.fileId) await this.uploads.release(dto.fileId);
      throw e;
    }
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.EXTERNAL_TRAINING, row.id, {
      userId: dto.userId,
      requirementId: dto.requirementId,
    });
    return row;
  }

  /** Certificado de uma formação externa (só quem pode ver o colaborador). */
  async downloadExternalFile(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsExternalTraining.findFirst({ where: { id, tenantId } });
    if (!row?.fileId) throw new NotFoundException('Sem certificado.');
    await this.access.assertCanSeeUser(p, row.userId);
    await this.audit.log(user.id, 'READ', HS_AUDIT.EXTERNAL_TRAINING, id, { file: true });
    return this.uploads.readForOwner(row.fileId, { type: EXTERNAL_TRAINING_OWNER, id });
  }

  async removeExternal(user: CurrentUserData, id: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsExternalTraining.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Registo não encontrado.');
    await this.prisma.hsExternalTraining.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', HS_AUDIT.EXTERNAL_TRAINING, id, {
      userId: found.userId,
    });
    return { ok: true };
  }
}
