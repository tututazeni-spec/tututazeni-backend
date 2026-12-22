// src/health-safety/medical-exams/hs-exams.service.ts
// Aba 10.2 — Exames médicos: catálogo, regras de obrigatoriedade (por cargo/risco/admissão),
// agendamento, resultado administrativo (aptidão) e resultado clínico restrito ao médico.
// Tudo o que sai para RH/chefias/colaborador é administrativo; o motivo clínico nunca aparece.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HrStatus, HsExamKind, HsExamStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadsService } from '../../uploads/uploads.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { encryptPii } from '../../common/security/pii-crypto';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HsConsentService } from '../hs-consent.service';
import { HS_AUDIT, HS_UPLOAD } from '../hs.constants';
import { HsOccupationalService } from '../occupational-health/hs-occupational.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  BulkRescheduleDto,
  CompleteExamDto,
  CreateExamTypeDto,
  CreateScheduleDto,
  ListSchedulesQueryDto,
  RescheduleDto,
  UpdateExamTypeDto,
} from './hs-exams.dto';

export const EXAM_RESULT_OWNER = 'HS_EXAM_RESULT';
const DAY = 86_400_000;

export function addMonths(d: Date, months: number): Date {
  const r = new Date(d.getTime());
  r.setUTCMonth(r.getUTCMonth() + months);
  return r;
}

/** Evita injeção de fórmulas em folhas de cálculo (CSV). */
export function csvCell(v: string | number | null | undefined): string {
  const s = v == null ? '' : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export interface DueExam {
  userId: number;
  fullName: string;
  departmentId: number | null;
  examTypeId: string;
  examName: string;
  kind: HsExamKind;
  dueAt: Date;
  overdue: boolean;
}

@Injectable()
export class HsExamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly consent: HsConsentService,
    private readonly occupational: HsOccupationalService,
    private readonly uploads: UploadsService,
  ) {}

  private assertCanSchedule(p: HsProfile): void {
    if (!p.isDoctor) this.access.assertManage(p);
    else this.access.assertCanWrite(p);
  }

  // ─── Catálogo ──────────────────────────────────────────────────────────────

  async listTypes(includeInactive = false) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsExamType.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
  }

  async createType(user: CurrentUserData, dto: CreateExamTypeDto) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const tenantId = await this.settings.resolveTenantId();
    const dup = await this.prisma.hsExamType.findUnique({
      where: { tenantId_code: { tenantId, code: dto.code } },
    });
    if (dup) throw new ConflictException('Já existe um tipo de exame com este código.');
    const row = await this.prisma.hsExamType.create({
      data: {
        tenantId,
        ...dto,
        positionIds: dto.positionIds ?? [],
        riskCategories: dto.riskCategories ?? [],
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.EXAM_TYPE, row.id, { code: row.code });
    return row;
  }

  async updateType(user: CurrentUserData, id: string, dto: UpdateExamTypeDto) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsExamType.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Tipo de exame não encontrado.');
    const row = await this.prisma.hsExamType.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.EXAM_TYPE, id, { changed: Object.keys(dto) });
    return row;
  }

  // ─── Listagens ─────────────────────────────────────────────────────────────

  private async whereFor(
    p: HsProfile,
    q: ListSchedulesQueryDto,
  ): Promise<Prisma.HsExamScheduleWhereInput> {
    const tenantId = await this.settings.resolveTenantId();
    const visible = await this.access.visibleUserIds(p);
    const now = new Date();
    let userFilter: Prisma.IntFilter | undefined = visible ? { in: visible } : undefined;
    if (q.departmentId) {
      const ids = (
        await this.prisma.user.findMany({
          where: { departmentId: q.departmentId },
          select: { id: true },
        })
      ).map(u => u.id);
      const allowed = visible ? ids.filter(i => visible.includes(i)) : ids;
      userFilter = { in: allowed };
    }
    if (q.userId) {
      if (visible && !visible.includes(q.userId)) userFilter = { in: [] };
      else if (!userFilter || (userFilter.in ?? []).includes(q.userId))
        userFilter = { in: [q.userId] };
      else userFilter = { in: [] };
    }
    return {
      tenantId,
      ...(userFilter ? { userId: userFilter } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.from || q.to
        ? { scheduledAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
      ...(q.overdue === 'true'
        ? {
            OR: [
              { status: HsExamStatus.SCHEDULED, scheduledAt: { lt: now } },
              { status: HsExamStatus.MISSED },
            ],
          }
        : {}),
    };
  }

  async list(user: CurrentUserData, q: ListSchedulesQueryDto) {
    const p = await this.access.profile(user);
    const where = await this.whereFor(p, q);
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const [rows, total] = await Promise.all([
      this.prisma.hsExamSchedule.findMany({
        where,
        include: { examType: { select: { name: true, kind: true } } },
        orderBy: { scheduledAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.hsExamSchedule.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.userId) } },
      select: { id: true, fullName: true, department: { select: { name: true } } },
    });
    const uBy = new Map(users.map(u => [u.id, u]));
    const data = rows.map(r => ({
      id: r.id,
      userId: r.userId,
      fullName: uBy.get(r.userId)?.fullName ?? '—',
      department: uBy.get(r.userId)?.department?.name ?? null,
      examName: r.examType.name,
      kind: r.examType.kind,
      scheduledAt: r.scheduledAt,
      location: r.location,
      status: r.status,
      fitness: r.fitness,
      validUntil: r.validUntil,
      completedAt: r.completedAt,
      hasClinicalResult: p.isDoctor ? Boolean(r.fitness) : undefined,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async mine(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsExamSchedule.findMany({
      where: { tenantId, userId: user.id },
      include: { examType: { select: { name: true, kind: true } } },
      orderBy: { scheduledAt: 'desc' },
      take: 50,
    });
    return rows.map(r => ({
      id: r.id,
      examName: r.examType.name,
      kind: r.examType.kind,
      scheduledAt: r.scheduledAt,
      location: r.location,
      status: r.status,
      fitness: r.fitness,
      validUntil: r.validUntil,
    }));
  }

  /** Calendário de exames (individual e por equipa). O motivo é sempre genérico. */
  async calendar(user: CurrentUserData, from: Date, to: Date) {
    const p = await this.access.profile(user);
    const rows = await this.list(user, { from, to, limit: 100, status: HsExamStatus.SCHEDULED });
    return rows.data.map(r => ({
      id: r.id,
      userId: r.userId,
      fullName: r.fullName,
      date: r.scheduledAt,
      label: 'Exame ocupacional',
      location: r.location,
      justifiedAbsence: true,
      scope: p.isManager ? 'TEAM' : 'ALL',
    }));
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const visible = await this.access.visibleUserIds(p);
    const idFilter = visible ? { userId: { in: visible } } : {};
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const horizon = new Date(now.getTime() + Math.max(...cfg.expiryAlertDays, 30) * DAY);
    const [scheduledMonth, overdue, doneYear, missedYear, expiring] = await Promise.all([
      this.prisma.hsExamSchedule.count({
        where: {
          tenantId,
          ...idFilter,
          status: HsExamStatus.SCHEDULED,
          scheduledAt: { gte: monthStart, lt: monthEnd },
        },
      }),
      this.prisma.hsExamSchedule.count({
        where: { tenantId, ...idFilter, status: HsExamStatus.SCHEDULED, scheduledAt: { lt: now } },
      }),
      this.prisma.hsExamSchedule.count({
        where: {
          tenantId,
          ...idFilter,
          status: HsExamStatus.DONE,
          completedAt: { gte: addMonths(now, -12) },
        },
      }),
      this.prisma.hsExamSchedule.count({
        where: {
          tenantId,
          ...idFilter,
          status: HsExamStatus.MISSED,
          scheduledAt: { gte: addMonths(now, -12) },
        },
      }),
      this.prisma.hsOccupationalRecord.count({
        where: {
          tenantId,
          ...idFilter,
          OR: [
            { nextDueAt: { gte: now, lte: horizon } },
            { validUntil: { gte: now, lte: horizon } },
          ],
        },
      }),
    ]);
    const denom = doneYear + missedYear + overdue;
    return {
      scheduledMonth,
      overdue,
      complianceRatePct: denom === 0 ? null : Math.round((doneYear / denom) * 100),
      expiringNext: expiring,
    };
  }

  // ─── Obrigatoriedade ───────────────────────────────────────────────────────

  /** Exames devidos: regras por cargo/risco/admissão/retorno + última realização + periodicidade. */
  async due(user: CurrentUserData, horizonDays = 30): Promise<{ data: DueExam[]; total: number }> {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isDoctor || p.isReader)) {
      this.access.assertManage(p);
    }
    const tenantId = await this.settings.resolveTenantId();
    const now = new Date();
    const horizon = new Date(now.getTime() + horizonDays * DAY);
    const [types, users, assessments, done, open, rtw] = await Promise.all([
      this.prisma.hsExamType.findMany({ where: { tenantId, isActive: true } }),
      this.prisma.user.findMany({
        where: { hrStatus: HrStatus.ACTIVE },
        select: { id: true, fullName: true, positionId: true, departmentId: true, hireDate: true },
      }),
      this.prisma.hsRiskAssessment.findMany({
        where: { tenantId, isActive: true },
        select: { positionIds: true, hazards: { select: { category: true } } },
      }),
      this.prisma.hsExamSchedule.findMany({
        where: { tenantId, status: HsExamStatus.DONE },
        select: { userId: true, examTypeId: true, completedAt: true },
      }),
      this.prisma.hsExamSchedule.findMany({
        where: { tenantId, status: HsExamStatus.SCHEDULED },
        select: { userId: true, examTypeId: true },
      }),
      this.prisma.hsOccupationalRecord.findMany({
        where: { tenantId, returnToWorkPending: true },
        select: { userId: true },
      }),
    ]);
    const catsByPos = new Map<number, Set<string>>();
    for (const a of assessments) {
      for (const pos of a.positionIds) {
        const set = catsByPos.get(pos) ?? new Set<string>();
        a.hazards.forEach(h => set.add(h.category));
        catsByPos.set(pos, set);
      }
    }
    const lastDone = new Map<string, Date>();
    for (const d of done) {
      if (!d.completedAt) continue;
      const k = `${d.userId}|${d.examTypeId}`;
      const cur = lastDone.get(k);
      if (!cur || d.completedAt > cur) lastDone.set(k, d.completedAt);
    }
    const openKeys = new Set(open.map(o => `${o.userId}|${o.examTypeId}`));
    const rtwUsers = new Set(rtw.map(r => r.userId));
    const out: DueExam[] = [];
    for (const t of types) {
      for (const u of users) {
        const cats = u.positionId
          ? (catsByPos.get(u.positionId) ?? new Set<string>())
          : new Set<string>();
        const applies =
          (u.positionId !== null && t.positionIds.includes(u.positionId)) ||
          t.riskCategories.some(c => cats.has(c));
        const key = `${u.id}|${t.id}`;
        if (openKeys.has(key)) continue;
        const last = lastDone.get(key);
        let dueAt: Date | null = null;
        if (t.kind === HsExamKind.RETURN_TO_WORK) {
          if (rtwUsers.has(u.id)) dueAt = now;
        } else if (t.kind === HsExamKind.DISMISSAL || t.kind === HsExamKind.ROLE_CHANGE) {
          dueAt = null; // dependem de um evento (saída, mudança) — agendados manualmente
        } else if (!applies && t.kind !== HsExamKind.ADMISSION) {
          dueAt = null;
        } else if (t.kind === HsExamKind.ADMISSION) {
          if (!last && (applies || t.positionIds.length === 0) && u.hireDate) dueAt = u.hireDate;
        } else if (last) {
          dueAt = t.periodicityMonths ? addMonths(last, t.periodicityMonths) : null;
        } else {
          dueAt = u.hireDate ?? now;
        }
        if (dueAt && dueAt <= horizon) {
          out.push({
            userId: u.id,
            fullName: u.fullName,
            departmentId: u.departmentId,
            examTypeId: t.id,
            examName: t.name,
            kind: t.kind,
            dueAt,
            overdue: dueAt < now,
          });
        }
      }
    }
    out.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    return { data: out.slice(0, 300), total: out.length };
  }

  // ─── Agendamento ───────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateScheduleDto) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const tenantId = await this.settings.resolveTenantId();
    const [target, type] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } }),
      this.prisma.hsExamType.findFirst({ where: { id: dto.examTypeId, tenantId, isActive: true } }),
    ]);
    if (!target) throw new NotFoundException('Colaborador não encontrado.');
    if (!type) throw new NotFoundException('Tipo de exame não encontrado.');
    const open = await this.prisma.hsExamSchedule.findFirst({
      where: {
        tenantId,
        userId: dto.userId,
        examTypeId: dto.examTypeId,
        status: HsExamStatus.SCHEDULED,
      },
    });
    if (open)
      throw new ConflictException('Já existe um exame agendado deste tipo para o colaborador.');
    const row = await this.prisma.hsExamSchedule.create({
      data: {
        tenantId,
        userId: dto.userId,
        examTypeId: dto.examTypeId,
        scheduledAt: dto.scheduledAt,
        location: dto.location,
        providerId: dto.providerId,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.EXAM_SCHEDULE, row.id, { userId: dto.userId });
    return row;
  }

  private async mustSchedule(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsExamSchedule.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Exame não encontrado.');
    return row;
  }

  async reschedule(user: CurrentUserData, id: string, dto: RescheduleDto) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const cur = await this.mustSchedule(id);
    if (cur.status !== HsExamStatus.SCHEDULED && cur.status !== HsExamStatus.MISSED) {
      throw new BadRequestException('Só é possível reagendar exames agendados ou faltados.');
    }
    const [, row] = await this.prisma.$transaction([
      this.prisma.hsExamSchedule.update({
        where: { id },
        data: { status: HsExamStatus.CANCELLED },
      }),
      this.prisma.hsExamSchedule.create({
        data: {
          tenantId: cur.tenantId,
          userId: cur.userId,
          examTypeId: cur.examTypeId,
          scheduledAt: dto.scheduledAt,
          location: dto.location ?? cur.location,
          providerId: cur.providerId,
          rescheduledFromId: id,
          createdById: user.id,
        },
      }),
    ]);
    await this.audit.log(user.id, 'RESCHEDULE', HS_AUDIT.EXAM_SCHEDULE, row.id, { from: id });
    return row;
  }

  /** Remarcação em massa por departamento: move o dia, mantendo a hora de cada exame. */
  async bulkReschedule(user: CurrentUserData, dto: BulkRescheduleDto) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const tenantId = await this.settings.resolveTenantId();
    const ids = (
      await this.prisma.user.findMany({
        where: { departmentId: dto.departmentId },
        select: { id: true },
      })
    ).map(u => u.id);
    const rows = await this.prisma.hsExamSchedule.findMany({
      where: {
        tenantId,
        userId: { in: ids },
        status: HsExamStatus.SCHEDULED,
        scheduledAt: { gte: dto.from ?? new Date() },
      },
    });
    for (const r of rows) {
      const d = new Date(dto.newDate.getTime());
      d.setUTCHours(r.scheduledAt.getUTCHours(), r.scheduledAt.getUTCMinutes(), 0, 0);
      await this.prisma.hsExamSchedule.update({
        where: { id: r.id },
        data: { scheduledAt: d, reminderSentAt: null },
      });
    }
    await this.audit.log(
      user.id,
      'BULK_RESCHEDULE',
      HS_AUDIT.EXAM_SCHEDULE,
      `dept-${dto.departmentId}`,
      {
        count: rows.length,
      },
    );
    return { rescheduled: rows.length };
  }

  async cancel(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const cur = await this.mustSchedule(id);
    if (cur.status !== HsExamStatus.SCHEDULED) {
      throw new BadRequestException('Só é possível cancelar exames agendados.');
    }
    const row = await this.prisma.hsExamSchedule.update({
      where: { id },
      data: { status: HsExamStatus.CANCELLED },
    });
    await this.audit.log(user.id, 'CANCEL', HS_AUDIT.EXAM_SCHEDULE, id, {});
    return row;
  }

  async markMissed(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.assertCanSchedule(p);
    const cur = await this.mustSchedule(id);
    if (cur.status !== HsExamStatus.SCHEDULED) {
      throw new BadRequestException('Só é possível marcar falta em exames agendados.');
    }
    const row = await this.prisma.hsExamSchedule.update({
      where: { id },
      data: { status: HsExamStatus.MISSED },
    });
    await this.audit.log(user.id, 'MISSED', HS_AUDIT.EXAM_SCHEDULE, id, { userId: cur.userId });
    return row;
  }

  // ─── Resultado (médico) ────────────────────────────────────────────────────

  async complete(user: CurrentUserData, id: string, dto: CompleteExamDto) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const cur = await this.mustSchedule(id);
    if (cur.status !== HsExamStatus.SCHEDULED) {
      throw new BadRequestException('Este exame já não está agendado.');
    }
    if (dto.clinicalSummary || dto.fileId) await this.consent.assertForClinicalData(cur.userId);
    const type = await this.prisma.hsExamType.findUniqueOrThrow({ where: { id: cur.examTypeId } });
    const now = new Date();
    const validUntil =
      dto.validUntil ?? (type.periodicityMonths ? addMonths(now, type.periodicityMonths) : null);

    let claimed: string | null = null;
    if (dto.fileId) {
      await this.uploads.claim(dto.fileId, user.id, {
        type: EXAM_RESULT_OWNER,
        id,
        purpose: HS_UPLOAD.CLINICAL,
      });
      claimed = dto.fileId;
    }
    try {
      await this.prisma.$transaction([
        this.prisma.hsExamSchedule.update({
          where: { id },
          data: {
            status: HsExamStatus.DONE,
            completedAt: now,
            fitness: dto.fitness,
            validUntil,
          },
        }),
        ...(dto.clinicalSummary || dto.fileId
          ? [
              this.prisma.hsExamResult.create({
                data: {
                  tenantId: cur.tenantId,
                  scheduleId: id,
                  userId: cur.userId,
                  summaryEnc: encryptPii(dto.clinicalSummary),
                  fileId: dto.fileId,
                  recordedBy: user.id,
                },
              }),
            ]
          : []),
        this.prisma.hsFitnessCertificate.create({
          data: {
            tenantId: cur.tenantId,
            userId: cur.userId,
            kind: type.kind,
            result: dto.fitness,
            issuedAt: now,
            validUntil,
            genericRestrictions: dto.genericRestrictions,
            doctorId: user.id,
            providerId: cur.providerId,
            scheduleId: id,
          },
        }),
      ]);
    } catch (e) {
      if (claimed) await this.uploads.release(claimed);
      throw e;
    }
    await this.occupational.applyFitness(cur.tenantId, cur.userId, {
      fitness: dto.fitness,
      issuedAt: now,
      validUntil,
      genericRestrictions: dto.genericRestrictions,
      clearReturnToWork: type.kind === HsExamKind.RETURN_TO_WORK,
    });
    await this.audit.log(user.id, 'COMPLETE', HS_AUDIT.EXAM_SCHEDULE, id, {
      userId: cur.userId,
      fitness: dto.fitness,
      withClinical: Boolean(dto.clinicalSummary || dto.fileId),
    });
    return this.prisma.hsExamSchedule.findUniqueOrThrow({ where: { id } });
  }

  async downloadResultFile(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const res = await this.prisma.hsExamResult.findFirst({
      where: { scheduleId: id, tenantId },
      select: { fileId: true, userId: true },
    });
    if (!res?.fileId) throw new NotFoundException('Sem anexo.');
    const f = await this.uploads.readForOwner(res.fileId, { type: EXAM_RESULT_OWNER, id });
    await this.audit.log(user.id, 'READ', HS_AUDIT.EXAM_RESULT, id, {
      userId: res.userId,
      file: true,
    });
    return f;
  }

  /** Mapa de exames em CSV: administrativo apenas (nunca resumo ou anexo clínico). */
  async exportCsv(user: CurrentUserData): Promise<string> {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isReader || p.isTechnician || p.isDoctor)) {
      throw new ForbiddenException('Sem permissão para exportar o mapa de exames.');
    }
    const lines = [
      ['Colaborador', 'Departamento', 'Exame', 'Data', 'Estado', 'Aptidão', 'Validade'],
    ];
    const tenantId = await this.settings.resolveTenantId();
    const all = await this.prisma.hsExamSchedule.findMany({
      where: { tenantId },
      include: { examType: { select: { name: true } } },
      orderBy: { scheduledAt: 'desc' },
      take: 5000,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: all.map(a => a.userId) } },
      select: { id: true, fullName: true, department: { select: { name: true } } },
    });
    const uBy = new Map(users.map(u => [u.id, u]));
    for (const a of all) {
      lines.push([
        uBy.get(a.userId)?.fullName ?? '',
        uBy.get(a.userId)?.department?.name ?? '',
        a.examType.name,
        a.scheduledAt.toISOString().slice(0, 10),
        a.status,
        a.fitness ?? '',
        a.validUntil ? a.validUntil.toISOString().slice(0, 10) : '',
      ]);
    }
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.EXAM_SCHEDULE, 'map', { rows: all.length });
    return lines.map(l => l.map(csvCell).join(',')).join('\n');
  }
}
