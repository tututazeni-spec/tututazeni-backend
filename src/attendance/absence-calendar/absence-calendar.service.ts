// src/attendance/absence-calendar/absence-calendar.service.ts
// Aba 8.9 — Calendário de ausências: individual, equipa/departamento e empresa. LÊ férias/licenças
// e faltas validadas do módulo Leave (AbsenceProvider) e junta feriados, folgas, turnos, justificações,
// compensações do banco de horas e formações/eventos. Privacidade: o colaborador comum só vê
// «Ausente» nos colegas; o motivo é visível ao próprio, ao RH e à chefia directa.
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { ABSENCE_PROVIDER, AbsenceProvider } from '../core/absence-provider';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaUserLite } from '../core/ta-context.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, roleNameOf, taScopeOf } from '../core/ta-access';
import {
  Ymd,
  addDays,
  dateToYmd,
  diffDays,
  eachDay,
  isYmd,
  ymdToDate,
  zonedParts,
} from '../core/ta-time.util';
import { AttendanceRecordsService } from '../attendance-records/attendance-records.service';
import { SchedulesService } from '../schedules/schedules.service';
import { CalendarQueryDto, MarkAbsenceDto } from './absence-calendar.dto';

export type CalendarKind =
  | 'LEAVE'
  | 'ABSENCE'
  | 'JUSTIFIED'
  | 'COMPENSATION'
  | 'TRAINING'
  | 'EVENT'
  | 'ABSENT'
  | 'DAY_OFF'
  | 'SHIFT';

export interface CalendarEntry {
  id: string;
  userId: number;
  userName: string;
  departmentId: number | null;
  kind: CalendarKind;
  label: string;
  color: string;
  startDate: Ymd;
  endDate: Ymd;
  partial: boolean;
  /** true = o motivo foi ocultado (o utilizador só vê «Ausente»). */
  masked: boolean;
  detail?: string | null;
}

const COLORS: Record<CalendarKind, string> = {
  LEAVE: '#2563EB',
  ABSENCE: '#DC2626',
  JUSTIFIED: '#D97706',
  COMPENSATION: '#0D9488',
  TRAINING: '#0F1F3D',
  EVENT: '#7C3AED',
  ABSENT: '#64748B',
  DAY_OFF: '#94A3B8',
  SHIFT: '#0F1F3D',
};

const MAX_DAYS = 93;

@Injectable()
export class AbsenceCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly schedules: SchedulesService,
    private readonly records: AttendanceRecordsService,
    @Inject(ABSENCE_PROVIDER) private readonly absences: AbsenceProvider,
  ) {}

  async getCalendar(user: CurrentUserData, q: CalendarQueryDto) {
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    const today = this.ctx.today(settings);
    const from = (q.from ?? `${today.slice(0, 8)}01`).slice(0, 10);
    const to = (q.to ?? addDays(from, 30)).slice(0, 10);
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo de datas inválido.');
    if (diffDays(from, to) + 1 > MAX_DAYS)
      throw new BadRequestException(`O intervalo não pode exceder ${MAX_DAYS} dias.`);

    const view = q.view ?? 'MY';
    const users = await this.usersFor(user, view, q);
    const ids = users.map(u => u.id);
    const userBy = new Map(users.map(u => [u.id, u]));
    const managerOf = await this.directManagers(ids);
    const canSee = (ownerId: number): boolean =>
      ownerId === user.id || isTaAdmin(user) || managerOf.get(ownerId) === user.id;
    const canSeeSensitive = (ownerId: number): boolean => ownerId === user.id || isTaAdmin(user);

    const range = { gte: ymdToDate(from), lte: ymdToDate(to) };
    const fromUtc = ymdToDate(from);
    const toUtc = new Date(`${to}T23:59:59.999Z`);
    const [provided, justs, comps, events, trainings, holidays, jTypes] = await Promise.all([
      this.absences.absencesFor(ids, from, to),
      this.prisma.attJustification.findMany({
        where: { tenantId, userId: { in: ids }, status: 'APPROVED', kind: 'ABSENCE', date: range },
      }),
      this.prisma.attTimeBankCompensation.findMany({
        where: { tenantId, userId: { in: ids }, status: 'APPROVED', date: range },
      }),
      this.prisma.eventParticipant.findMany({
        where: {
          userId: { in: ids },
          status: { in: ['CONFIRMED', 'PRESENT'] },
          event: { startAt: { lte: toUtc }, endAt: { gte: fromUtc }, status: { not: 'CANCELLED' } },
        },
        select: {
          userId: true,
          event: { select: { id: true, title: true, startAt: true, endAt: true } },
        },
      }),
      this.prisma.trainingParticipant.findMany({
        where: {
          userId: { in: ids },
          status: { in: ['REGISTERED', 'ATTENDED'] },
          session: { sessionDate: { gte: fromUtc, lte: toUtc }, published: true },
        },
        select: {
          id: true,
          userId: true,
          session: {
            select: {
              id: true,
              title: true,
              sessionDate: true,
              sessionEndDate: true,
              training: { select: { title: true } },
            },
          },
        },
      }),
      this.ctx.holidayMap(tenantId, from, to),
      this.prisma.attJustificationType.findMany({ where: { tenantId } }),
    ]);
    const typeName = new Map(jTypes.map(t => [t.id, t.name]));

    const entries: CalendarEntry[] = [];
    const push = (
      e: Omit<CalendarEntry, 'userName' | 'departmentId' | 'color'> & { color?: string },
    ) => {
      const u = userBy.get(e.userId);
      entries.push({
        ...e,
        color: e.color ?? COLORS[e.kind],
        userName: u?.fullName ?? `#${e.userId}`,
        departmentId: u?.departmentId ?? null,
      });
    };
    const absent = (userId: number, id: string, d1: Ymd, d2: Ymd, partial: boolean) =>
      push({
        id,
        userId,
        kind: 'ABSENT',
        label: 'Ausente',
        startDate: d1,
        endDate: d2,
        partial,
        masked: true,
      });

    // Férias, licenças e faltas validadas — vindas do módulo Leave (não duplicadas).
    for (const a of provided) {
      const visible = a.sensitive ? canSeeSensitive(a.userId) : canSee(a.userId);
      if (visible) {
        push({
          id: `P-${a.userId}-${a.date}-${a.code}`,
          userId: a.userId,
          kind: a.kind === 'LEAVE' ? 'LEAVE' : 'ABSENCE',
          label: a.label,
          startDate: a.date,
          endDate: a.date,
          partial: a.factor < 1,
          masked: false,
        });
      } else {
        absent(a.userId, `P-${a.userId}-${a.date}-${a.code}`, a.date, a.date, a.factor < 1);
      }
    }
    for (const j of justs) {
      const d = dateToYmd(j.date);
      if (canSee(j.userId)) {
        push({
          id: `J-${j.id}`,
          userId: j.userId,
          kind: 'JUSTIFIED',
          label: (j.typeId ? typeName.get(j.typeId) : null) ?? 'Falta justificada',
          startDate: d,
          endDate: d,
          partial: false,
          masked: false,
          detail: j.reason,
        });
      } else {
        absent(j.userId, `J-${j.id}`, d, d, false);
      }
    }
    for (const c of comps) {
      const d = dateToYmd(c.date);
      if (canSee(c.userId)) {
        push({
          id: `C-${c.id}`,
          userId: c.userId,
          kind: 'COMPENSATION',
          label: 'Compensação de banco de horas',
          startDate: d,
          endDate: d,
          partial: !!c.startTime,
          masked: false,
        });
      } else {
        absent(c.userId, `C-${c.id}`, d, d, !!c.startTime);
      }
    }
    for (const p of events) {
      const s = zonedParts(p.event.startAt, settings.timezone).ymd;
      const e = zonedParts(p.event.endAt, settings.timezone).ymd;
      if (canSee(p.userId)) {
        push({
          id: `E-${p.event.id}-${p.userId}`,
          userId: p.userId,
          kind: 'EVENT',
          label: p.event.title,
          startDate: s,
          endDate: e,
          partial: false,
          masked: false,
        });
      } else {
        absent(p.userId, `E-${p.event.id}-${p.userId}`, s, e, false);
      }
    }
    for (const t of trainings) {
      const s = zonedParts(t.session.sessionDate, settings.timezone).ymd;
      const e = t.session.sessionEndDate
        ? zonedParts(t.session.sessionEndDate, settings.timezone).ymd
        : s;
      if (canSee(t.userId)) {
        push({
          id: `T-${t.id}`,
          userId: t.userId,
          kind: 'TRAINING',
          label: t.session.title ?? t.session.training.title,
          startDate: s,
          endDate: e,
          partial: false,
          masked: false,
        });
      } else {
        absent(t.userId, `T-${t.id}`, s, e, false);
      }
    }

    // O meu calendário inclui folgas e turnos (informação própria).
    if (view === 'MY') {
      await this.addOwnSchedule(user, users[0], from, to, entries, holidays);
    }

    const filtered = this.applyFilters(entries, q);
    return {
      view,
      from,
      to,
      holidays: [...holidays.entries()].map(([date, h]) => ({ date, name: h.name, kind: h.kind })),
      entries: filtered,
      legend: this.legend(),
      coverage: view === 'MY' ? [] : await this.coverage(users, entries, from, to),
    };
  }

  /** Exporta o calendário em ICS (importável em Outlook/Google). Respeita a privacidade. */
  async exportIcs(user: CurrentUserData, q: CalendarQueryDto) {
    const cal = await this.getCalendar(user, q);
    const esc = (s: string) => s.replace(/[\\;,]/g, m => `\\${m}`).replace(/\n/g, '\\n');
    const stamp = new Date()
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
    const day = (d: Ymd) => d.replace(/-/g, '');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//INNOVA//Calendario de ausencias//PT',
      'CALSCALE:GREGORIAN',
    ];
    for (const e of cal.entries) {
      lines.push(
        'BEGIN:VEVENT',
        `UID:${e.id}@innova`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${day(e.startDate)}`,
        `DTEND;VALUE=DATE:${day(addDays(e.endDate, 1))}`,
        `SUMMARY:${esc(cal.view === 'MY' ? e.label : `${e.userName} — ${e.label}`)}`,
        'END:VEVENT',
      );
    }
    for (const h of cal.holidays) {
      lines.push(
        'BEGIN:VEVENT',
        `UID:H-${h.date}-${esc(h.name)}@innova`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${day(h.date)}`,
        `DTEND;VALUE=DATE:${day(addDays(h.date, 1))}`,
        `SUMMARY:${esc(h.name)}`,
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR');
    return { filename: `calendario-${cal.from}_${cal.to}.ics`, ics: lines.join('\r\n') };
  }

  /** RH/gestor marca uma ausência (justificação já aprovada, por dia útil do intervalo, com motivo). */
  async markAbsence(user: CurrentUserData, dto: MarkAbsenceDto) {
    assertCanWrite(user);
    await this.ctx.assertCanManageUser(user, dto.userId);
    const from = dto.date.slice(0, 10);
    const to = (dto.dateTo ?? dto.date).slice(0, 10);
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo de datas inválido.');
    if (diffDays(from, to) + 1 > 31)
      throw new BadRequestException('Marque no máximo 31 dias de cada vez.');
    if (!dto.reason.trim()) throw new BadRequestException('O motivo é obrigatório.');
    let ok = 0;
    const errors: string[] = [];
    for (const date of eachDay(from, to)) {
      const r = await this.records.massJustify(user, {
        userIds: [dto.userId],
        date,
        typeCode: dto.typeCode,
        reason: dto.reason,
      });
      ok += r.ok;
      errors.push(...r.errors.map(e => `${date}: ${e.error}`));
    }
    await this.audit.log(user.id, 'MARK_ABSENCE', TA_AUDIT.justification, `${dto.userId}_${from}`, {
      userId: dto.userId,
      from,
      to,
      type: dto.typeCode,
    });
    return { days: ok, errors };
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  /** Utilizadores visíveis na vista: o próprio; equipa/departamento; empresa (RH/direcção/auditoria). */
  private async usersFor(
    user: CurrentUserData,
    view: 'MY' | 'TEAM' | 'COMPANY',
    q: CalendarQueryDto,
  ): Promise<TaUserLite[]> {
    const lite = {
      id: true,
      fullName: true,
      departmentId: true,
      managerId: true,
      positionId: true,
      unitId: true,
      active: true,
    } as const;
    if (view === 'MY') {
      const targetId = q.userId ?? user.id;
      await this.ctx.assertCanAccessUser(user, targetId);
      return [await this.ctx.userOrThrow(targetId)];
    }
    const role = roleNameOf(user);
    const orgWide = isTaAdmin(user) || role === 'AUDITOR' || role === 'DIRECTOR';
    if (view === 'COMPANY' && !orgWide) {
      throw new ForbiddenException('A vista da empresa é reservada ao RH, direcção e auditoria.');
    }
    const search = q.search
      ? { fullName: { contains: q.search, mode: 'insensitive' as const } }
      : {};
    if (view === 'COMPANY') {
      return this.prisma.user.findMany({
        where: {
          active: true,
          ...(q.departmentId ? { departmentId: q.departmentId } : {}),
          ...search,
        },
        select: lite,
        orderBy: { fullName: 'asc' },
        take: 3000,
      });
    }
    // TEAM: chefia → a sua equipa; colaborador → colegas do mesmo departamento (só «Ausente»).
    const visible = await this.ctx.visibleUserIds(user);
    let departmentId = q.departmentId;
    if (taScopeOf(user) === 'SELF') {
      const me = await this.ctx.userOrThrow(user.id);
      departmentId = me.departmentId ?? undefined;
      if (!departmentId) return [me];
    }
    return this.prisma.user.findMany({
      where: {
        active: true,
        ...(taScopeOf(user) === 'SELF' || !visible ? {} : { id: { in: visible } }),
        ...(departmentId ? { departmentId } : {}),
        ...search,
      },
      select: lite,
      orderBy: { fullName: 'asc' },
      take: 1000,
    });
  }

  /** Gestor directo de cada colaborador (managerId ou chefe do departamento). */
  private async directManagers(ids: number[]): Promise<Map<number, number | null>> {
    const rows = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        managerId: true,
        department: { select: { headId: true, directManagerId: true } },
      },
    });
    return new Map(
      rows.map(r => [
        r.id,
        r.managerId ?? r.department?.directManagerId ?? r.department?.headId ?? null,
      ]),
    );
  }

  private async addOwnSchedule(
    viewer: CurrentUserData,
    target: TaUserLite,
    from: Ymd,
    to: Ymd,
    entries: CalendarEntry[],
    holidays: Map<Ymd, unknown>,
  ): Promise<void> {
    const tenantId = await this.ctx.tenantId();
    const [book, shifts] = await Promise.all([
      this.schedules.loadBook(from, to),
      this.prisma.attShiftAssignment.findMany({
        where: {
          tenantId,
          userId: target.id,
          status: 'PUBLISHED',
          date: { gte: ymdToDate(from), lte: ymdToDate(to) },
        },
      }),
    ]);
    const templates = await this.prisma.attShiftTemplate.findMany({ where: { tenantId } });
    const tplBy = new Map(templates.map(t => [t.id, t]));
    const shiftBy = new Map(shifts.map(s => [dateToYmd(s.date), s]));
    for (const date of eachDay(from, to)) {
      const s = shiftBy.get(date);
      if (s) {
        const t = s.templateId ? tplBy.get(s.templateId) : undefined;
        entries.push({
          id: `S-${s.id}`,
          userId: target.id,
          userName: target.fullName,
          departmentId: target.departmentId,
          kind: t ? 'SHIFT' : 'DAY_OFF',
          label: t ? `${t.name} (${t.startTime}–${t.endTime})` : 'Folga',
          color: t?.color ?? COLORS.DAY_OFF,
          startDate: date,
          endDate: date,
          partial: false,
          masked: false,
        });
        continue;
      }
      const sched = book.dayFor(target, date);
      if (sched && !sched.isWorkday && !holidays.has(date)) {
        entries.push({
          id: `D-${date}`,
          userId: target.id,
          userName: target.fullName,
          departmentId: target.departmentId,
          kind: 'DAY_OFF',
          label: 'Folga',
          color: COLORS.DAY_OFF,
          startDate: date,
          endDate: date,
          partial: false,
          masked: false,
        });
      }
    }
    void viewer;
  }

  private applyFilters(entries: CalendarEntry[], q: CalendarQueryDto): CalendarEntry[] {
    const kinds = q.kinds?.length ? new Set(q.kinds) : null;
    return entries
      .filter(e => (kinds ? kinds.has(e.kind) || (e.masked && kinds.has('ABSENT')) : true))
      .sort(
        (a, b) => a.startDate.localeCompare(b.startDate) || a.userName.localeCompare(b.userName),
      );
  }

  private legend() {
    return [
      { kind: 'LEAVE', label: 'Férias / licenças', color: COLORS.LEAVE },
      { kind: 'ABSENCE', label: 'Faltas validadas', color: COLORS.ABSENCE },
      { kind: 'JUSTIFIED', label: 'Faltas justificadas', color: COLORS.JUSTIFIED },
      { kind: 'COMPENSATION', label: 'Compensação de horas', color: COLORS.COMPENSATION },
      { kind: 'TRAINING', label: 'Formação', color: COLORS.TRAINING },
      { kind: 'EVENT', label: 'Eventos', color: COLORS.EVENT },
      { kind: 'ABSENT', label: 'Ausente (motivo reservado)', color: COLORS.ABSENT },
      { kind: 'DAY_OFF', label: 'Folga', color: COLORS.DAY_OFF },
      { kind: 'SHIFT', label: 'Turno', color: COLORS.SHIFT },
    ];
  }

  /**
   * Cobertura mínima: por departamento e dia, % de colaboradores ausentes face ao limite
   * da política de ausências activa (LeavePolicy.maxAbsencePercent do departamento, ou global).
   */
  private async coverage(users: TaUserLite[], entries: CalendarEntry[], from: Ymd, to: Ymd) {
    const deptIds = [...new Set(users.map(u => u.departmentId).filter((v): v is number => !!v))];
    if (deptIds.length === 0) return [];
    const [deps, policies, headcounts] = await Promise.all([
      this.prisma.department.findMany({
        where: { id: { in: deptIds } },
        select: { id: true, name: true },
      }),
      this.prisma.leavePolicy.findMany({
        where: { active: true },
        select: { department: true, maxAbsencePercent: true },
      }),
      this.prisma.user.groupBy({
        by: ['departmentId'],
        where: { active: true, departmentId: { in: deptIds } },
        _count: { _all: true },
      }),
    ]);
    const depName = new Map(deps.map(d => [d.id, d.name]));
    const head = new Map(headcounts.map(h => [h.departmentId, h._count._all]));
    const globalLimit = policies.find(p => !p.department)?.maxAbsencePercent ?? null;
    const limitOf = (name: string) =>
      policies.find(p => p.department === name)?.maxAbsencePercent ?? globalLimit;
    const absentByDay = new Map<string, Set<number>>();
    for (const e of entries) {
      if (e.kind === 'DAY_OFF' || e.kind === 'SHIFT' || e.partial || !e.departmentId) continue;
      for (const d of eachDay(
        e.startDate < from ? from : e.startDate,
        e.endDate > to ? to : e.endDate,
      )) {
        const k = `${e.departmentId}|${d}`;
        absentByDay.set(k, (absentByDay.get(k) ?? new Set()).add(e.userId));
      }
    }
    const out: Array<{
      date: Ymd;
      departmentId: number;
      department: string;
      absent: number;
      headcount: number;
      percent: number;
      limit: number;
    }> = [];
    for (const [k, set] of absentByDay) {
      const [depStr, date] = k.split('|');
      const departmentId = Number(depStr);
      const name = depName.get(departmentId) ?? `#${departmentId}`;
      const limit = limitOf(name);
      const headcount = head.get(departmentId) ?? 0;
      if (limit === null || headcount === 0) continue;
      const percent = Math.round((set.size / headcount) * 100);
      if (percent > limit)
        out.push({
          date,
          departmentId,
          department: name,
          absent: set.size,
          headcount,
          percent,
          limit,
        });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }
}
