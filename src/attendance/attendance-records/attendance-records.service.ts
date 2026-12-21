// src/attendance/attendance-records/attendance-records.service.ts
// Aba 8.2 — Gestão de assiduidade: apuramento diário (AttDay), justificações, folha de ponto,
// KPIs e fecho de período (bloqueia alterações e envia os dados à folha de salários).
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AttDay, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { ABSENCE_PROVIDER, AbsenceProvider, ProvidedAbsence } from '../core/absence-provider';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings, TaUserLite } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import {
  DAY_STATUS_LABEL,
  EXPECTED_WORK_STATUSES,
  PAYROLL_BRIDGE_PREFIX,
  TA_AUDIT,
} from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, pageParams, roleNameOf } from '../core/ta-access';
import { Ymd, addDays, dateToYmd, diffDays, eachDay, isYmd, ymdToDate } from '../core/ta-time.util';
import { SchedulesService } from '../schedules/schedules.service';
import { OvertimeService } from '../overtime/overtime.service';
import { DayCalcResult, ShiftInfo, calculateDay } from './ta-day.calculator';
import {
  ClosePeriodDto,
  ClosePreviewQueryDto,
  CreateJustificationDto,
  DaysQueryDto,
  DecideReopenDto,
  JustificationQueryDto,
  MassJustifyDto,
  RecalculateDto,
  ReopenPeriodDto,
  ReviewJustificationDto,
} from './attendance-records.dto';

const MAX_RANGE_DAYS = 62;
const INLINE_LIMIT = 20_000;
const CHUNK = 100;
/** Pares (colaborador, dia) por consulta ao enviar faltas para a folha (2 parâmetros cada). */
const BRIDGE_CHUNK = 1000;

function assertRange(from: string, to: string): void {
  if (!isYmd(from) || !isYmd(to) || to < from)
    throw new BadRequestException('Intervalo de datas inválido.');
  if (diffDays(from, to) + 1 > MAX_RANGE_DAYS) {
    throw new BadRequestException(`O intervalo não pode exceder ${MAX_RANGE_DAYS} dias.`);
  }
}

@Injectable()
export class AttendanceRecordsService {
  private readonly logger = new Logger(AttendanceRecordsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
    private readonly schedules: SchedulesService,
    private readonly overtime: OvertimeService,
    @Inject(ABSENCE_PROVIDER) private readonly absences: AbsenceProvider,
  ) {}

  // ─── Apuramento ─────────────────────────────────────────────────────────────

  /** Recalcula os dias de [from, to] dos utilizadores; ignora dias bloqueados por fecho de período. */
  async recompute(
    settings: TaSettings,
    users: TaUserLite[],
    from: Ymd,
    to: Ymd,
  ): Promise<{ written: number; locked: number }> {
    const tenantId = settings.tenantId;
    const today = this.ctx.today(settings);
    const now = new Date();
    const last = to > today ? today : to;
    if (last < from || users.length === 0) return { written: 0, locked: 0 };
    let written = 0;
    let locked = 0;

    const [book, holidays] = await Promise.all([
      this.schedules.loadBook(from, last),
      this.ctx.holidayMap(tenantId, from, last),
    ]);
    const paidByType = new Map(
      (await this.prisma.attJustificationType.findMany({ where: { tenantId } })).map(t => [
        t.id,
        t.paid,
      ]),
    );
    for (let i = 0; i < users.length; i += CHUNK) {
      const chunk = users.slice(i, i + CHUNK);
      const ids = chunk.map(u => u.id);
      const [entries, shifts, absences, justifications, existing] = await Promise.all([
        this.prisma.attTimeEntry.findMany({
          where: {
            tenantId,
            userId: { in: ids },
            localDate: { gte: ymdToDate(from), lte: ymdToDate(last) },
          },
        }),
        this.prisma.attShiftAssignment.findMany({
          where: {
            tenantId,
            userId: { in: ids },
            status: 'PUBLISHED',
            date: { gte: ymdToDate(from), lte: ymdToDate(last) },
          },
        }),
        this.absences.absencesFor(ids, from, last),
        this.prisma.attJustification.findMany({
          where: {
            tenantId,
            userId: { in: ids },
            status: 'APPROVED',
            date: { gte: ymdToDate(from), lte: ymdToDate(last) },
          },
        }),
        this.prisma.attDay.findMany({
          where: {
            tenantId,
            userId: { in: ids },
            date: { gte: ymdToDate(from), lte: ymdToDate(last) },
          },
          select: { userId: true, date: true, locked: true },
        }),
      ]);
      const templateIds = [
        ...new Set(shifts.map(s => s.templateId).filter((v): v is string => !!v)),
      ];
      const templates = templateIds.length
        ? await this.prisma.attShiftTemplate.findMany({ where: { id: { in: templateIds } } })
        : [];
      const tplBy = new Map(templates.map(t => [t.id, t]));
      const key = (u: number, d: string) => `${u}|${d}`;
      const entriesBy = new Map<string, typeof entries>();
      for (const e of entries) {
        const k = key(e.userId, dateToYmd(e.localDate));
        entriesBy.set(k, [...(entriesBy.get(k) ?? []), e]);
      }
      const shiftBy = new Map(shifts.map(s => [key(s.userId, dateToYmd(s.date)), s]));
      const absBy = new Map<string, ProvidedAbsence[]>();
      for (const a of absences) {
        const k = key(a.userId, a.date);
        absBy.set(k, [...(absBy.get(k) ?? []), a]);
      }
      const justBy = new Map(justifications.map(j => [key(j.userId, dateToYmd(j.date)), j]));
      const lockedKeys = new Set(
        existing.filter(x => x.locked).map(x => key(x.userId, dateToYmd(x.date))),
      );

      const ops: Prisma.PrismaPromise<unknown>[] = [];
      for (const u of chunk) {
        for (const date of eachDay(from, last)) {
          const k = key(u.id, date);
          if (lockedKeys.has(k)) {
            locked++;
            continue;
          }
          const shiftRow = shiftBy.get(k);
          const tpl = shiftRow?.templateId ? tplBy.get(shiftRow.templateId) : undefined;
          const shift: ShiftInfo | null = shiftRow
            ? tpl
              ? {
                  kind: tpl.kind,
                  startTime: tpl.startTime,
                  endTime: tpl.endTime,
                  breakMinutes: tpl.breakMinutes,
                }
              : { kind: 'OFF', startTime: '00:00', endTime: '00:00', breakMinutes: 0 }
            : null;
          const provided = absBy.get(k) ?? [];
          const leave = provided.find(a => a.kind === 'LEAVE');
          const just = justBy.get(k);
          const result = calculateDay({
            date,
            today,
            now,
            settings,
            schedule: book.dayFor(u, date),
            shift,
            isHoliday: holidays.has(date),
            leave: leave ? { factor: leave.factor } : null,
            validatedAbsence: provided.some(a => a.kind === 'VALIDATED_ABSENCE'),
            entries: entriesBy.get(k) ?? [],
            justification: just
              ? {
                  id: just.id,
                  kind: just.kind,
                  paid: just.typeId ? (paidByType.get(just.typeId) ?? true) : true,
                }
              : null,
          });
          if (!result) continue;
          const data = this.toData(result, book.dayFor(u, date)?.scheduleId ?? null);
          ops.push(
            this.prisma.attDay.upsert({
              where: { tenantId_userId_date: { tenantId, userId: u.id, date: ymdToDate(date) } },
              update: { ...data, computedAt: now },
              create: { tenantId, userId: u.id, date: ymdToDate(date), ...data },
            }),
          );
        }
      }
      for (let o = 0; o < ops.length; o += 200) {
        await this.prisma.$transaction(ops.slice(o, o + 200));
      }
      written += ops.length;
    }
    return { written, locked };
  }

  /** Recálculo rápido de um colaborador/dia (chamado após cada marcação ou decisão). */
  async recomputeUserDay(userId: number, date: Ymd): Promise<void> {
    try {
      const settings = await this.ctx.settings();
      const user = await this.ctx.userOrThrow(userId);
      await this.recompute(settings, [user], date, date);
    } catch (e) {
      this.logger.warn(`Recálculo de ${userId}/${date} falhou: ${(e as Error).message}`);
    }
  }

  async recalculate(user: CurrentUserData, dto: RecalculateDto) {
    assertCanWrite(user);
    const from = dto.from.slice(0, 10);
    const to = dto.to.slice(0, 10);
    assertRange(from, to);
    if (dto.userId) await this.ctx.assertCanAccessUser(user, dto.userId);
    const settings = await this.ctx.settings();
    const users = await this.ctx.activeUsersInScope(user, {
      departmentId: dto.departmentId,
      userId: dto.userId,
    });
    const days = diffDays(from, to) + 1;
    await this.audit.log(user.id, 'RECALCULATE', TA_AUDIT.day, `${from}_${to}`, {
      from,
      to,
      users: users.length,
      departmentId: dto.departmentId ?? null,
    });
    if (users.length * days > INLINE_LIMIT) {
      // Lotes grandes correm em segundo plano (job); a resposta devolve logo.
      void this.recompute(settings, users, from, to).catch(e =>
        this.logger.error(`Apuramento em lote falhou: ${(e as Error).message}`),
      );
      return { queued: true, users: users.length, days };
    }
    const r = await this.recompute(settings, users, from, to);
    return { queued: false, users: users.length, days, ...r };
  }

  /** Reapura ontem e anteontem de toda a empresa (fecha as faltas do dia que terminou). */
  @Cron('15 2 * * *')
  async nightlyRecompute(): Promise<void> {
    try {
      const settings = await this.ctx.settings();
      const today = this.ctx.today(settings);
      const users = await this.ctx.activeUsersInScope(null);
      const r = await this.recompute(settings, users, addDays(today, -2), today);
      const ot = await this.overtime.detect({ from: addDays(today, -2), to: today });
      this.logger.log(
        `Apuramento nocturno: ${r.written} dias, ${ot.created} horas extra detectadas`,
      );
    } catch (e) {
      this.logger.error(`Apuramento nocturno falhou: ${(e as Error).message}`);
    }
  }

  // ─── Consulta ───────────────────────────────────────────────────────────────

  /** Vista diária (todos), mensal por colaborador (folha de ponto) ou por departamento. */
  async days(user: CurrentUserData, q: DaysQueryDto) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const from = (q.date ?? q.from ?? today).slice(0, 10);
    const to = (q.date ?? q.to ?? from).slice(0, 10);
    assertRange(from, to);
    if (q.userId) await this.ctx.assertCanAccessUser(user, q.userId);
    const ids = await this.scopedIds(user, q.departmentId, q.userId, q.search);
    const where: Prisma.AttDayWhereInput = {
      tenantId: settings.tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      ...(q.status ? { status: q.status } : {}),
    };
    const { page, limit, skip, take } = pageParams(q.page, q.limit ?? 50);
    const [rows, total] = await Promise.all([
      this.prisma.attDay.findMany({
        where,
        orderBy: [{ date: 'asc' }, { userId: 'asc' }],
        skip,
        take,
      }),
      this.prisma.attDay.count({ where }),
    ]);
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    const data = rows.map(r => this.dayView(r, users.get(r.userId)));
    return { from, to, ...buildPaginatedResponse(data, total, page, limit) };
  }

  /** Folha de ponto de um colaborador num intervalo (dias + totais). */
  async sheet(user: CurrentUserData, userId: number, from: string, to: string) {
    const f = from.slice(0, 10);
    const t = to.slice(0, 10);
    assertRange(f, t);
    await this.ctx.assertCanAccessUser(user, userId);
    const settings = await this.ctx.settings();
    const target = await this.ctx.userOrThrow(userId);
    const rows = await this.prisma.attDay.findMany({
      where: {
        tenantId: settings.tenantId,
        userId,
        date: { gte: ymdToDate(f), lte: ymdToDate(t) },
      },
      orderBy: { date: 'asc' },
    });
    return {
      user: { id: target.id, fullName: target.fullName, departmentId: target.departmentId },
      from: f,
      to: t,
      days: rows.map(r => this.dayView(r, target)),
      totals: this.totals(rows),
    };
  }

  async kpis(user: CurrentUserData, from?: string, to?: string, departmentId?: number) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const t = (to ?? today).slice(0, 10);
    const f = (from ?? `${t.slice(0, 8)}01`).slice(0, 10);
    assertRange(f, t);
    const ids = await this.scopedIds(user, departmentId);
    const rows = await this.prisma.attDay.groupBy({
      by: ['status'],
      where: {
        tenantId: settings.tenantId,
        ...(ids ? { userId: { in: ids } } : {}),
        date: { gte: ymdToDate(f), lte: ymdToDate(t) },
      },
      _count: { _all: true },
      _sum: { lateMinutes: true, overtimeMinutes: true },
    });
    const count = (s: string) => rows.find(r => r.status === s)?._count._all ?? 0;
    const expectedDays = EXPECTED_WORK_STATUSES.reduce((a, s) => a + count(s), 0);
    const absences = count('JUSTIFIED_ABSENCE') + count('UNJUSTIFIED_ABSENCE');
    const pct = (n: number) => (expectedDays ? Math.round((n / expectedDays) * 1000) / 10 : 0);
    return {
      from: f,
      to: t,
      expectedDays,
      presenceRate: pct(expectedDays - absences),
      absenteeismRate: pct(absences),
      lateCount: count('LATE'),
      unjustifiedAbsences: count('UNJUSTIFIED_ABSENCE'),
      justifiedAbsences: count('JUSTIFIED_ABSENCE'),
      incompleteDays: count('INCOMPLETE'),
      lateMinutes: rows.reduce((a, r) => a + (r._sum.lateMinutes ?? 0), 0),
      overtimeMinutes: rows.reduce((a, r) => a + (r._sum.overtimeMinutes ?? 0), 0),
    };
  }

  /** Folha de ponto em CSV (individual ou de um departamento). */
  async exportSheet(user: CurrentUserData, q: DaysQueryDto) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const from = (q.from ?? `${today.slice(0, 8)}01`).slice(0, 10);
    const to = (q.to ?? today).slice(0, 10);
    assertRange(from, to);
    if (q.userId) await this.ctx.assertCanAccessUser(user, q.userId);
    const ids = await this.scopedIds(user, q.departmentId, q.userId);
    const rows = await this.prisma.attDay.findMany({
      where: {
        tenantId: settings.tenantId,
        ...(ids ? { userId: { in: ids } } : {}),
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
      orderBy: [{ userId: 'asc' }, { date: 'asc' }],
      take: 50_000,
    });
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const h = (m: number) => (m / 60).toFixed(2);
    const header = [
      'Colaborador',
      'Data',
      'Estado',
      'Previstas (h)',
      'Trabalhadas (h)',
      'Atraso (min)',
      'Saída antecipada (min)',
      'Extra (h)',
      'Saldo (h)',
    ];
    const lines = rows.map(r =>
      [
        users.get(r.userId)?.fullName ?? `#${r.userId}`,
        dateToYmd(r.date),
        DAY_STATUS_LABEL[r.status] ?? r.status,
        h(r.expectedMinutes),
        h(r.workedMinutes),
        r.lateMinutes,
        r.earlyLeaveMinutes,
        h(r.overtimeMinutes),
        h(r.balanceMinutes),
      ]
        .map(esc)
        .join(','),
    );
    return {
      filename: `folha-de-ponto-${from}_${to}.csv`,
      csv: [header.map(esc).join(','), ...lines].join('\n'),
    };
  }

  // ─── Justificações ──────────────────────────────────────────────────────────

  async createJustification(user: CurrentUserData, dto: CreateJustificationDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    if (date > this.ctx.today(settings))
      throw new BadRequestException('Só se justifica um dia que já passou.');
    const type = await this.typeOrThrow(settings.tenantId, dto.typeCode);
    if (type.requiresAttachment && !dto.attachments?.length) {
      throw new BadRequestException(`O tipo «${type.name}» exige um anexo (atestado/declaração).`);
    }
    await this.assertOpen(settings.tenantId, user.id, date);
    const dup = await this.prisma.attJustification.findFirst({
      where: {
        tenantId: settings.tenantId,
        userId: user.id,
        date: ymdToDate(date),
        kind: dto.kind,
        status: { in: ['PENDING', 'APPROVED'] },
      },
    });
    if (dup) throw new ConflictException('Já existe uma justificação activa para este dia.');
    const row = await this.prisma.attJustification.create({
      data: {
        tenantId: settings.tenantId,
        userId: user.id,
        date: ymdToDate(date),
        kind: dto.kind,
        typeId: type.id,
        reason: dto.reason,
        attachments: dto.attachments ?? [],
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'SUBMIT_JUSTIFICATION', TA_AUDIT.justification, row.id, {
      date,
      kind: dto.kind,
      type: type.code,
    });
    const managers = await this.notify.managersOf(user.id);
    await this.notify.notify(
      managers.length ? managers : await this.notify.hrUserIds(),
      'Justificação de falta/atraso',
      `Um colaborador submeteu uma justificação para ${date}.`,
      { justificationId: row.id },
    );
    return row;
  }

  async listJustifications(user: CurrentUserData, q: JustificationQueryDto) {
    const settings = await this.ctx.settings();
    const ids = await this.ctx.visibleUserIds(user);
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    if (q.userId) await this.ctx.assertCanAccessUser(user, q.userId);
    const where: Prisma.AttJustificationWhereInput = {
      tenantId: settings.tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attJustification.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.attJustification.count({ where }),
    ]);
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    const types = await this.prisma.attJustificationType.findMany({
      where: { tenantId: settings.tenantId },
    });
    const typeBy = new Map(types.map(t => [t.id, t]));
    const avatars = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: [...new Set(rows.map(r => r.userId))] } },
          select: { id: true, avatarUrl: true },
        })
      ).map(a => [a.id, a.avatarUrl]),
    );
    const data = rows.map(r => ({
      ...r,
      date: dateToYmd(r.date),
      userName: users.get(r.userId)?.fullName ?? `#${r.userId}`,
      userAvatarUrl: avatars.get(r.userId) ?? null,
      typeName: r.typeId ? (typeBy.get(r.typeId)?.name ?? null) : null,
      paid: r.typeId ? (typeBy.get(r.typeId)?.paid ?? null) : null,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async reviewJustification(user: CurrentUserData, id: string, dto: ReviewJustificationDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const j = await this.prisma.attJustification.findFirst({
      where: { id, tenantId: settings.tenantId },
    });
    if (!j) throw new NotFoundException('Justificação não encontrada.');
    if (j.status !== 'PENDING') throw new ConflictException('Esta justificação já foi decidida.');
    if (j.userId === user.id && !isTaAdmin(user)) {
      throw new ForbiddenException('Não pode decidir a sua própria justificação.');
    }
    await this.ctx.assertCanManageUser(user, j.userId);
    await this.assertOpen(settings.tenantId, j.userId, dateToYmd(j.date));
    const row = await this.prisma.attJustification.update({
      where: { id },
      data: {
        status: dto.approve ? 'APPROVED' : 'REJECTED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNote: dto.note,
      },
    });
    await this.audit.log(
      user.id,
      dto.approve ? 'APPROVE_JUSTIFICATION' : 'REJECT_JUSTIFICATION',
      TA_AUDIT.justification,
      id,
      {
        userId: j.userId,
        date: dateToYmd(j.date),
        note: dto.note ?? null,
      },
    );
    await this.recomputeUserDay(j.userId, dateToYmd(j.date));
    await this.notify.notify(
      [j.userId],
      dto.approve ? 'Justificação aprovada' : 'Justificação rejeitada',
      dto.note ? `Nota: ${dto.note}` : `A sua justificação de ${dateToYmd(j.date)} foi decidida.`,
      { justificationId: id },
    );
    return row;
  }

  /** Justificar em massa (RH/gestor): cria justificações já aprovadas. */
  async massJustify(user: CurrentUserData, dto: MassJustifyDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    const type = await this.typeOrThrow(settings.tenantId, dto.typeCode);
    let ok = 0;
    const errors: Array<{ userId: number; error: string }> = [];
    for (const userId of dto.userIds) {
      try {
        await this.ctx.assertCanManageUser(user, userId);
        await this.assertOpen(settings.tenantId, userId, date);
        const existing = await this.prisma.attJustification.findFirst({
          where: {
            tenantId: settings.tenantId,
            userId,
            date: ymdToDate(date),
            kind: 'ABSENCE',
            status: { in: ['PENDING', 'APPROVED'] },
          },
        });
        const data = {
          typeId: type.id,
          reason: dto.reason,
          status: 'APPROVED' as const,
          reviewedById: user.id,
          reviewedAt: new Date(),
          reviewNote: 'Justificação em massa',
        };
        const row = existing
          ? await this.prisma.attJustification.update({ where: { id: existing.id }, data })
          : await this.prisma.attJustification.create({
              data: {
                tenantId: settings.tenantId,
                userId,
                date: ymdToDate(date),
                kind: 'ABSENCE',
                createdById: user.id,
                ...data,
              },
            });
        await this.audit.log(user.id, 'MASS_JUSTIFY', TA_AUDIT.justification, row.id, {
          userId,
          date,
          type: type.code,
        });
        await this.recomputeUserDay(userId, date);
        ok++;
      } catch (e) {
        errors.push({ userId, error: (e as Error).message });
      }
    }
    return { total: dto.userIds.length, ok, errors };
  }

  // ─── Fecho de período ───────────────────────────────────────────────────────

  async closePreview(user: CurrentUserData, q: ClosePreviewQueryDto) {
    const settings = await this.ctx.settings();
    const from = q.from.slice(0, 10);
    const to = q.to.slice(0, 10);
    assertRange(from, to);
    const users = await this.ctx.activeUsersInScope(user, { departmentId: q.departmentId });
    const ids = users.map(u => u.id);
    const range = { gte: ymdToDate(from), lte: ymdToDate(to) };
    const [
      pendingJustifications,
      pendingCorrections,
      incomplete,
      unjustified,
      existing,
      unapprovedOvertime,
    ] = await Promise.all([
      this.prisma.attJustification.count({
        where: { tenantId: settings.tenantId, userId: { in: ids }, status: 'PENDING', date: range },
      }),
      this.prisma.attCorrectionRequest.count({
        where: { tenantId: settings.tenantId, userId: { in: ids }, status: 'PENDING', date: range },
      }),
      this.prisma.attDay.count({
        where: {
          tenantId: settings.tenantId,
          userId: { in: ids },
          status: 'INCOMPLETE',
          date: range,
        },
      }),
      this.prisma.attDay.count({
        where: {
          tenantId: settings.tenantId,
          userId: { in: ids },
          status: 'UNJUSTIFIED_ABSENCE',
          date: range,
        },
      }),
      this.findOverlappingClose(settings.tenantId, from, to, q.departmentId),
      this.prisma.attOvertimeRequest.count({
        where: {
          tenantId: settings.tenantId,
          userId: { in: ids },
          status: { in: ['PENDING', 'PENDING_HR'] },
          date: range,
        },
      }),
    ]);
    const blockers: string[] = [];
    if (pendingJustifications)
      blockers.push(`${pendingJustifications} justificação(ões) por decidir`);
    if (pendingCorrections)
      blockers.push(`${pendingCorrections} correcção(ões) de ponto por decidir`);
    if (unapprovedOvertime)
      blockers.push(`${unapprovedOvertime} pedido(s) de horas extra por decidir`);
    if (existing) blockers.push('Já existe um fecho que cobre este período');
    return {
      from,
      to,
      users: users.length,
      pendingJustifications,
      pendingCorrections,
      unapprovedOvertime,
      incompleteDays: incomplete,
      unjustifiedAbsences: unjustified,
      blockers,
      canClose: blockers.length === 0,
    };
  }

  async closePeriod(user: CurrentUserData, dto: ClosePeriodDto) {
    if (!isTaAdmin(user)) throw new ForbiddenException('Só o RH pode fechar um período.');
    const settings = await this.ctx.settings();
    const from = dto.from.slice(0, 10);
    const to = dto.to.slice(0, 10);
    assertRange(from, to);
    if (to >= this.ctx.today(settings)) {
      throw new BadRequestException('Só é possível fechar períodos que já terminaram.');
    }
    const preview = await this.closePreview(user, { from, to, departmentId: dto.departmentId });
    if (!preview.canClose) {
      throw new ConflictException(`Não é possível fechar: ${preview.blockers.join('; ')}.`);
    }
    if (preview.incompleteDays > 0 && !dto.acceptIncomplete) {
      throw new ConflictException(
        `Existem ${preview.incompleteDays} dia(s) «Incompleto». Corrija-os ou confirme o fecho assim mesmo.`,
      );
    }
    const users = await this.ctx.activeUsersInScope(user, { departmentId: dto.departmentId });
    await this.recompute(settings, users, from, to);
    const ids = users.map(u => u.id);
    const range = { gte: ymdToDate(from), lte: ymdToDate(to) };
    const days = await this.prisma.attDay.findMany({
      where: { tenantId: settings.tenantId, userId: { in: ids }, date: range },
    });
    const summary = this.closeSummary(days, users);

    const close = await this.prisma.$transaction(async tx => {
      const row = await tx.attPeriodClose.create({
        data: {
          tenantId: settings.tenantId,
          startDate: ymdToDate(from),
          endDate: ymdToDate(to),
          departmentId: dto.departmentId ?? null,
          closedById: user.id,
          summary: summary,
        },
      });
      await tx.attDay.updateMany({
        where: { tenantId: settings.tenantId, userId: { in: ids }, date: range },
        data: { locked: true },
      });
      return row;
    });

    // O fecho e o envio para a folha não cabem numa só transação (o envio de horas extra abre as
    // suas). Se o envio falhar, desfaz-se o fecho: um período fechado sem folha não se podia voltar
    // a fechar («já existe um fecho») nem reabrir sem pedido e aprovação.
    let bridged = 0;
    let overtimeSent = 0;
    try {
      bridged = await this.bridgeToPayroll(close.id, days);
      overtimeSent = await this.overtime.syncToPayroll(close.id, ids, from, to, user.id);
      await this.prisma.attPeriodClose.update({
        where: { id: close.id },
        data: { payrollSynced: true },
      });
    } catch (e) {
      await this.undoClose(close.id, settings.tenantId, ids, range);
      throw e;
    }
    await this.audit.log(user.id, 'CLOSE_PERIOD', TA_AUDIT.periodClose, close.id, {
      from,
      to,
      departmentId: dto.departmentId ?? null,
      users: users.length,
      incompleteAccepted: preview.incompleteDays,
      payrollAbsenceDays: bridged,
      payrollOvertimeRequests: overtimeSent,
    });
    return {
      ...close,
      payrollSynced: true,
      payrollAbsenceDays: bridged,
      payrollOvertimeRequests: overtimeSent,
      summary,
    };
  }

  async listCloses() {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.attPeriodClose.findMany({
      where: { tenantId },
      orderBy: { closedAt: 'desc' },
      take: 100,
    });
    const users = await this.ctx.usersByIds(
      rows.flatMap(r => [r.closedById, r.reopenedById ?? 0].filter(Boolean)),
    );
    return rows.map(r => ({
      ...r,
      startDate: dateToYmd(r.startDate),
      endDate: dateToYmd(r.endDate),
      closedByName: users.get(r.closedById)?.fullName ?? null,
      reopenRequestedByName: r.reopenedById ? (users.get(r.reopenedById)?.fullName ?? null) : null,
    }));
  }

  /** Pede a reabertura (RH, com motivo); só produz efeito quando um ADMIN a aprovar. */
  async requestReopen(user: CurrentUserData, id: string, dto: ReopenPeriodDto) {
    if (!isTaAdmin(user))
      throw new ForbiddenException('Só o RH pode pedir a reabertura de um período.');
    const settings = await this.ctx.settings();
    const close = await this.prisma.attPeriodClose.findFirst({
      where: { id, tenantId: settings.tenantId },
    });
    if (!close) throw new NotFoundException('Fecho não encontrado.');
    if (close.status !== 'CLOSED') throw new ConflictException('O período já está reaberto.');
    if (!dto.reason.trim()) throw new BadRequestException('O motivo é obrigatório.');
    const row = await this.prisma.attPeriodClose.update({
      where: { id },
      data: { reopenReason: dto.reason, reopenedById: user.id, reopenApprovedById: null },
    });
    await this.audit.log(user.id, 'REQUEST_REOPEN', TA_AUDIT.periodClose, id, {
      reason: dto.reason,
    });
    await this.notify.notify(
      await this.notify.hrUserIds(),
      'Pedido de reabertura de período',
      `Foi pedida a reabertura do período ${dateToYmd(close.startDate)} a ${dateToYmd(close.endDate)}.`,
      { closeId: id },
    );
    return row;
  }

  /** Aprovação reforçada: só ADMIN e nunca o próprio requerente. */
  async decideReopen(user: CurrentUserData, id: string, dto: DecideReopenDto) {
    if (roleNameOf(user) !== 'ADMIN') {
      throw new ForbiddenException(
        'A reabertura de um período exige aprovação de um administrador.',
      );
    }
    const settings = await this.ctx.settings();
    const close = await this.prisma.attPeriodClose.findFirst({
      where: { id, tenantId: settings.tenantId },
    });
    if (!close) throw new NotFoundException('Fecho não encontrado.');
    if (close.status !== 'CLOSED' || !close.reopenReason) {
      throw new ConflictException('Não há um pedido de reabertura pendente.');
    }
    if (close.reopenedById === user.id) {
      throw new ForbiddenException('O pedido de reabertura tem de ser aprovado por outra pessoa.');
    }
    if (!dto.approve) {
      const row = await this.prisma.attPeriodClose.update({
        where: { id },
        data: { reopenReason: null, reopenedById: null },
      });
      await this.audit.log(user.id, 'REJECT_REOPEN', TA_AUDIT.periodClose, id, {
        note: dto.note ?? null,
      });
      return row;
    }
    const ids = (
      await this.ctx.activeUsersInScope(null, { departmentId: close.departmentId ?? undefined })
    ).map(u => u.id);
    const row = await this.prisma.$transaction(async tx => {
      await tx.attDay.updateMany({
        where: {
          tenantId: settings.tenantId,
          userId: { in: ids },
          date: { gte: close.startDate, lte: close.endDate },
        },
        data: { locked: false },
      });
      await tx.userAttendance.deleteMany({ where: { notes: `${PAYROLL_BRIDGE_PREFIX}${id}` } });
      return tx.attPeriodClose.update({
        where: { id },
        data: {
          status: 'REOPENED',
          reopenApprovedById: user.id,
          reopenedAt: new Date(),
          payrollSynced: false,
        },
      });
    });
    await this.overtime.unsyncFromPayroll(id);
    await this.audit.log(user.id, 'REOPEN_PERIOD', TA_AUDIT.periodClose, id, {
      requestedBy: close.reopenedById,
      reason: close.reopenReason,
      note: dto.note ?? null,
    });
    return row;
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  /** Desfaz um fecho cujo envio para a folha falhou: tira da folha o que entrou, desbloqueia os dias e apaga o fecho. */
  private async undoClose(
    closeId: string,
    tenantId: string,
    userIds: number[],
    range: { gte: Date; lte: Date },
  ): Promise<void> {
    await this.prisma.userAttendance.deleteMany({
      where: { notes: `${PAYROLL_BRIDGE_PREFIX}${closeId}` },
    });
    await this.overtime.unsyncFromPayroll(closeId);
    await this.prisma.attDay.updateMany({
      where: { tenantId, userId: { in: userIds }, date: range },
      data: { locked: false },
    });
    await this.prisma.attPeriodClose.delete({ where: { id: closeId } });
    await this.audit.log(0, 'CLOSE_PERIOD_ROLLBACK', TA_AUDIT.periodClose, closeId, {});
  }

  /** `null` = sem restrição de utilizadores; lista = âmbito ∩ filtros. */
  private async scopedIds(
    user: CurrentUserData,
    departmentId?: number,
    userId?: number,
    search?: string,
  ): Promise<number[] | null> {
    const visible = await this.ctx.visibleUserIds(user);
    if (!departmentId && !userId && !search) return visible;
    const rows = await this.prisma.user.findMany({
      where: {
        ...(visible ? { id: { in: visible } } : {}),
        ...(userId ? { id: userId } : {}),
        ...(departmentId ? { departmentId } : {}),
        ...(search ? { fullName: { contains: search, mode: 'insensitive' } } : {}),
      },
      select: { id: true },
      take: 10_000,
    });
    return rows.map(r => r.id);
  }

  private async typeOrThrow(tenantId: string, code: string) {
    const t = await this.prisma.attJustificationType.findFirst({
      where: { tenantId, code, active: true },
    });
    if (!t) {
      // Garante o semeado dos tipos por omissão na primeira utilização.
      await this.ctx.settings(tenantId);
      throw new NotFoundException('Tipo de justificação inexistente ou inactivo.');
    }
    return t;
  }

  private async assertOpen(tenantId: string, userId: number, ymd: Ymd): Promise<void> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true },
    });
    const closed = await this.prisma.attPeriodClose.findFirst({
      where: {
        tenantId,
        status: 'CLOSED',
        startDate: { lte: ymdToDate(ymd) },
        endDate: { gte: ymdToDate(ymd) },
        OR: [{ departmentId: null }, { departmentId: u?.departmentId ?? -1 }],
      },
    });
    if (closed) {
      throw new ConflictException(
        'Este dia pertence a um período fechado; peça a reabertura ao RH.',
      );
    }
  }

  private findOverlappingClose(tenantId: string, from: Ymd, to: Ymd, departmentId?: number) {
    return this.prisma.attPeriodClose.findFirst({
      where: {
        tenantId,
        status: 'CLOSED',
        startDate: { lte: ymdToDate(to) },
        endDate: { gte: ymdToDate(from) },
        OR: departmentId ? [{ departmentId: null }, { departmentId }] : [{ departmentId: null }],
      },
    });
  }

  private toData(r: DayCalcResult, scheduleId: string | null) {
    return {
      status: r.status,
      scheduleId,
      expectedMinutes: r.expectedMinutes,
      workedMinutes: r.workedMinutes,
      breakMinutes: r.breakMinutes,
      lateMinutes: r.lateMinutes,
      earlyLeaveMinutes: r.earlyLeaveMinutes,
      overtimeMinutes: r.overtimeMinutes,
      balanceMinutes: r.balanceMinutes,
      firstIn: r.firstIn,
      lastOut: r.lastOut,
      hasPending: r.hasPending,
      justificationId: r.justificationId,
      unpaidAbsence: r.unpaidAbsence,
    };
  }

  private dayView(r: AttDay, u?: Pick<TaUserLite, 'id' | 'fullName' | 'departmentId'>) {
    return {
      ...r,
      date: dateToYmd(r.date),
      statusLabel: DAY_STATUS_LABEL[r.status] ?? r.status,
      userName: u?.fullName ?? `#${r.userId}`,
      departmentId: u?.departmentId ?? null,
    };
  }

  totals(rows: AttDay[]) {
    const sum = (f: (r: AttDay) => number) => rows.reduce((a, r) => a + f(r), 0);
    return {
      days: rows.length,
      presentDays: rows.filter(r =>
        ['PRESENT', 'LATE', 'EARLY_LEAVE', 'INCOMPLETE'].includes(r.status),
      ).length,
      lateDays: rows.filter(r => r.status === 'LATE').length,
      unjustifiedAbsences: rows.filter(r => r.status === 'UNJUSTIFIED_ABSENCE').length,
      justifiedAbsences: rows.filter(r => r.status === 'JUSTIFIED_ABSENCE').length,
      expectedMinutes: sum(r => r.expectedMinutes),
      workedMinutes: sum(r => r.workedMinutes),
      lateMinutes: sum(r => r.lateMinutes),
      earlyLeaveMinutes: sum(r => r.earlyLeaveMinutes),
      overtimeMinutes: sum(r => r.overtimeMinutes),
      balanceMinutes: sum(r => r.balanceMinutes),
    };
  }

  /** Resumo por colaborador entregue à folha: faltas a descontar, atrasos e horas extra. */
  private closeSummary(days: AttDay[], users: TaUserLite[]) {
    const nameBy = new Map(users.map(u => [u.id, u.fullName]));
    const per = new Map<number, ReturnType<AttendanceRecordsService['totals']>>();
    const byUser = new Map<number, AttDay[]>();
    for (const d of days) byUser.set(d.userId, [...(byUser.get(d.userId) ?? []), d]);
    for (const [uid, list] of byUser) per.set(uid, this.totals(list));
    return {
      generatedAt: new Date().toISOString(),
      totals: this.totals(days),
      unpaidAbsenceDays: days.filter(d => d.unpaidAbsence).length,
      users: [...per.entries()].map(([userId, t]) => ({
        userId,
        fullName: nameBy.get(userId) ?? `#${userId}`,
        unpaidAbsenceDays: byUser.get(userId).filter(d => d.unpaidAbsence).length,
        ...t,
      })),
    };
  }

  /**
   * Entrega à folha as faltas com desconto: a folha (`payroll-calculation`) lê `UserAttendance`
   * com status ABSENT. As linhas criadas aqui levam a marca do fecho para poderem ser removidas
   * na reabertura; nunca se sobrepõe a uma linha que outro módulo já tenha criado.
   */
  private async bridgeToPayroll(closeId: string, days: AttDay[]): Promise<number> {
    const unpaid = days.filter(d => d.unpaidAbsence);
    if (unpaid.length === 0) return 0;
    // Em blocos: um OR com um par por falta passa o limite de parâmetros do Postgres numa empresa grande.
    const existing: Array<{ userId: number; date: Date }> = [];
    for (let i = 0; i < unpaid.length; i += BRIDGE_CHUNK) {
      existing.push(
        ...(await this.prisma.userAttendance.findMany({
          where: {
            OR: unpaid.slice(i, i + BRIDGE_CHUNK).map(d => ({ userId: d.userId, date: d.date })),
          },
          select: { userId: true, date: true },
        })),
      );
    }
    const taken = new Set(existing.map(e => `${e.userId}|${dateToYmd(e.date)}`));
    const data = unpaid
      .filter(d => !taken.has(`${d.userId}|${dateToYmd(d.date)}`))
      .map(d => ({
        userId: d.userId,
        date: d.date,
        status: 'ABSENT',
        notes: `${PAYROLL_BRIDGE_PREFIX}${closeId}`,
      }));
    if (data.length) await this.prisma.userAttendance.createMany({ data, skipDuplicates: true });
    return data.length;
  }
}
