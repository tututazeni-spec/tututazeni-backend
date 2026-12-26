// ─── src/leave-management/leave-absence-calendar.service.ts ───────────────────
// Aba Calendário de Ausências (docs/Modulo_Leave.md §6): férias, licenças e
// ausências validadas, em vista diária/semanal/mensal/anual, com cobertura por
// departamento e sobreposições. Só leitura; privacidade aplicada no backend —
// quem não é o titular nem ADMIN/RH vê apenas "Férias" ou "Indisponível" e o
// período, nunca o tipo clínico/pessoal nem o motivo.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserData } from '../common/types/current-user';
import { isPrivileged } from '../common/authz/ownership';
import {
  AbsenceCalendarFilterDto,
  AbsenceJustificationStatus,
  CalendarView,
  LeaveStatus,
} from './leave-management.dto';
import { getWorkWeekDays, holidaysInRange } from './leave-calendar.helper';
import { LeaveSettingsService } from './leave-settings.service';
import { VACATION_CODE } from './leave-overview.service';
import {
  canSeeSensitive,
  leaveScopeOf,
  leaveUserFilter,
  ORG_WIDE_ROLES,
  TEAM_ROLES,
} from './leave-scope.helper';
import { csvCell } from '../common/utils/csv-safe.util';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';

const DAY_MS = 24 * 3600 * 1000;
const MAX_LISTED = 200;

/**
 * Categorias do calendário (e só estas). Cada entrada pertence a exactamente uma.
 * `absence` = conta como ausente na cobertura/sobreposições; as restantes
 * (formação, eventos, folga, turno) são informação de agenda, não ausência.
 */
export const CALENDAR_CATEGORIES = {
  LEAVE: { name: 'Férias / licenças', color: '#2563EB', absence: true },
  VALIDATED_ABSENCE: { name: 'Faltas validadas', color: '#DC2626', absence: true },
  JUSTIFIED_ABSENCE: { name: 'Faltas justificadas', color: '#F59E0B', absence: true },
  COMPENSATION: { name: 'Compensação de horas', color: '#7C3AED', absence: true },
  TRAINING: { name: 'Formação', color: '#0891B2', absence: false },
  EVENT: { name: 'Eventos', color: '#DB2777', absence: false },
  RESERVED: { name: 'Ausente (motivo reservado)', color: '#94A3B8', absence: true },
  DAY_OFF: { name: 'Folga', color: '#84CC16', absence: false },
  SHIFT: { name: 'Turno', color: '#0F1F3D', absence: false },
} as const;
export type CalendarCategory = keyof typeof CALENDAR_CATEGORIES;
export const CALENDAR_CATEGORY_CODES = Object.keys(CALENDAR_CATEGORIES) as CalendarCategory[];

/** Teto de linhas de turno/folga por pedido (vista anual de toda a organização). */
const MAX_SHIFT_ROWS = 5000;
const ABSENT_STATUSES = [
  AbsenceJustificationStatus.VALIDATED,
  AbsenceJustificationStatus.SUBMITTED,
];

const dayKey = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
// Semana de trabalho configurável (§10) — dias fora dela contam como fim de semana.
const isWeekend = (d: Date) => !getWorkWeekDays().includes(d.getUTCDay());

function dayUtc(d: Date | string): Date {
  const iso = typeof d === 'string' ? d.slice(0, 10) : d.toISOString().slice(0, 10);
  return new Date(`${iso}T00:00:00.000Z`);
}

export function calendarRange(view: CalendarView, anchor: Date): { from: Date; to: Date } {
  const y = anchor.getUTCFullYear();
  const m = anchor.getUTCMonth();
  switch (view) {
    case CalendarView.DAY:
      return { from: anchor, to: anchor };
    case CalendarView.WEEK: {
      const monday = addDays(anchor, -((anchor.getUTCDay() + 6) % 7));
      return { from: monday, to: addDays(monday, 6) };
    }
    case CalendarView.YEAR:
      return { from: new Date(Date.UTC(y, 0, 1)), to: new Date(Date.UTC(y, 11, 31)) };
    default:
      return { from: new Date(Date.UTC(y, m, 1)), to: new Date(Date.UTC(y, m + 1, 0)) };
  }
}

export interface CalendarEntry {
  id: string;
  category: CalendarCategory;
  userId: number;
  userName: string;
  departmentId: number | null;
  department: string | null;
  typeCode: string;
  typeName: string;
  color: string | null;
  startDate: string;
  endDate: string;
  partial: boolean;
  startTime: string | null;
  endTime: string | null;
}

@Injectable()
export class LeaveAbsenceCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LeaveSettingsService,
  ) {}

  async getCalendar(filters: AbsenceCalendarFilterDto, viewer: CurrentUserData) {
    const view = filters.view ?? CalendarView.MONTH;
    const now = new Date();
    const anchor = filters.date
      ? dayUtc(filters.date)
      : new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const { from, to } = calendarRange(view, anchor);
    const userWhere = leaveUserFilter(viewer, filters);
    const org = isPrivileged(viewer, ORG_WIDE_ROLES);

    const leaveWhere: Prisma.LeaveRequestWhereInput = {
      user: userWhere,
      status: LeaveStatus.APPROVED,
      startDate: { lte: to },
      endDate: { gte: from },
      ...(filters.leaveTypeCode ? { leaveTypeCode: filters.leaveTypeCode } : {}),
    };
    const userSelect = {
      id: true,
      fullName: true,
      departmentId: true,
      department: { select: { name: true } },
    } as const;

    // Tabelas de assiduidade (compensações, turnos) não têm relação com User:
    // filtram-se por tenant + lista de ids dentro do âmbito do visualizador.
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const wanted = (cat: CalendarCategory) => !filters.category || filters.category === cat;
    const needAgenda = !filters.leaveTypeCode;
    const scopedIds =
      needAgenda &&
      (wanted('COMPENSATION') || wanted('RESERVED') || wanted('SHIFT') || wanted('DAY_OFF'))
        ? (await this.prisma.read.user.findMany({ where: userWhere, select: { id: true } })).map(
            u => u.id,
          )
        : [];
    const dayAfterTo = addDays(to, 1);

    const [
      leaves,
      absences,
      types,
      headcounts,
      departments,
      policies,
      compensations,
      trainings,
      events,
      shifts,
      templates,
    ] = await Promise.all([
      this.prisma.read.leaveRequest.findMany({
        where: leaveWhere,
        select: {
          id: true,
          userId: true,
          leaveTypeCode: true,
          startDate: true,
          endDate: true,
          startTime: true,
          endTime: true,
          durationMode: true,
          user: { select: userSelect },
        },
        orderBy: { startDate: 'asc' },
      }),
      // Só ocorrências com justificação validada contam como ausência confirmada.
      filters.leaveTypeCode
        ? Promise.resolve([])
        : this.prisma.read.absenceRecord.findMany({
            where: {
              user: userWhere,
              justificationStatus: { in: ABSENT_STATUSES },
              date: { gte: from, lte: to },
            },
            select: {
              id: true,
              justificationStatus: true,
              userId: true,
              date: true,
              startTime: true,
              endTime: true,
              occurrenceType: true,
              customCategory: true,
              user: { select: userSelect },
            },
            orderBy: { date: 'asc' },
          }),
      this.prisma.read.leaveTypeConfig.findMany({
        select: { code: true, name: true, color: true },
      }),
      this.prisma.read.user.groupBy({
        by: ['departmentId'],
        where: { AND: [userWhere, { hrStatus: { not: 'TERMINATED' } }] },
        _count: { _all: true },
      }),
      this.prisma.read.department.findMany({ select: { id: true, name: true } }),
      this.prisma.read.leavePolicy.findMany({
        where: { active: true },
        select: { department: true, maxAbsencePercent: true },
      }),
      // Compensação de horas aprovada (banco de horas).
      needAgenda && scopedIds.length && (wanted('COMPENSATION') || wanted('RESERVED'))
        ? this.prisma.read.attTimeBankCompensation.findMany({
            where: {
              tenantId,
              userId: { in: scopedIds },
              status: 'APPROVED',
              date: { gte: from, lte: to },
            },
            select: { id: true, userId: true, date: true, startTime: true, endTime: true },
            orderBy: { date: 'asc' },
          })
        : Promise.resolve([]),
      // Formação: sessões publicadas em que o colaborador está inscrito/presente.
      needAgenda && wanted('TRAINING')
        ? this.prisma.read.trainingParticipant.findMany({
            where: {
              user: userWhere,
              status: { in: ['REGISTERED', 'ATTENDED', 'COMPLETED'] },
              session: {
                published: true,
                sessionDate: { lt: dayAfterTo },
                OR: [
                  { sessionEndDate: { gte: from } },
                  { sessionEndDate: null, sessionDate: { gte: from } },
                ],
              },
            },
            select: {
              id: true,
              userId: true,
              user: { select: userSelect },
              session: {
                select: {
                  title: true,
                  sessionDate: true,
                  sessionEndDate: true,
                  training: { select: { title: true } },
                },
              },
            },
            take: MAX_SHIFT_ROWS,
          })
        : Promise.resolve([]),
      // Eventos: participação confirmada ou com presença registada.
      needAgenda && wanted('EVENT')
        ? this.prisma.read.eventParticipant.findMany({
            where: {
              user: userWhere,
              status: { in: ['CONFIRMED', 'PRESENT'] },
              event: {
                status: { in: ['PUBLISHED', 'LIVE', 'ENDED'] },
                startAt: { lt: dayAfterTo },
                endAt: { gte: from },
              },
            },
            select: {
              id: true,
              userId: true,
              user: { select: userSelect },
              event: { select: { title: true, startAt: true, endAt: true } },
            },
            take: MAX_SHIFT_ROWS,
          })
        : Promise.resolve([]),
      // Turnos e folgas publicados (folga = atribuição sem modelo de turno).
      needAgenda && scopedIds.length && (wanted('SHIFT') || wanted('DAY_OFF'))
        ? this.prisma.read.attShiftAssignment.findMany({
            where: {
              tenantId,
              userId: { in: scopedIds },
              status: 'PUBLISHED',
              date: { gte: from, lte: to },
            },
            select: { id: true, userId: true, date: true, templateId: true },
            orderBy: { date: 'asc' },
            take: MAX_SHIFT_ROWS,
          })
        : Promise.resolve([]),
      this.prisma.read.attShiftTemplate.findMany({
        where: { tenantId },
        select: { id: true, name: true, startTime: true, endTime: true },
      }),
    ]);

    // Dados do colaborador para linhas sem relação com User (compensações, turnos).
    const loose = new Set<number>([
      ...compensations.map(c => c.userId),
      ...shifts.map(x => x.userId),
    ]);
    const looseUsers = loose.size
      ? await this.prisma.read.user.findMany({
          where: { id: { in: [...loose] } },
          select: userSelect,
        })
      : [];
    const userById = new Map(looseUsers.map(u => [u.id, u]));
    const templateById = new Map(templates.map(t => [t.id, t]));
    const lite = (u: {
      fullName: string;
      departmentId: number | null;
      department: { name: string } | null;
    }) => ({
      userName: u.fullName,
      departmentId: u.departmentId,
      department: u.department?.name ?? null,
    });
    const cat = (c: CalendarCategory) => CALENDAR_CATEGORIES[c];

    const typeByCode = new Map(types.map(t => [t.code, t]));
    const entries: CalendarEntry[] = [];

    for (const l of leaves) {
      const t = typeByCode.get(l.leaveTypeCode);
      const visible = org || l.userId === viewer.id || l.leaveTypeCode === VACATION_CODE;
      const category: CalendarCategory = visible ? 'LEAVE' : 'RESERVED';
      entries.push({
        id: `L-${l.id}`,
        category,
        userId: l.userId,
        ...lite(l.user),
        typeCode: visible ? l.leaveTypeCode : 'RESERVED',
        typeName: visible ? (t?.name ?? l.leaveTypeCode) : cat('RESERVED').name,
        color: cat(category).color,
        startDate: dayKey(l.startDate),
        endDate: dayKey(l.endDate),
        partial: l.durationMode !== 'FULL_DAY',
        startTime: l.startTime,
        endTime: l.endTime,
      });
    }
    for (const a of absences) {
      const visible = canSeeSensitive(viewer, a.userId);
      // Validada → «Faltas validadas»; justificação entregue → «Faltas justificadas».
      const category: CalendarCategory = !visible
        ? 'RESERVED'
        : a.justificationStatus === AbsenceJustificationStatus.VALIDATED
          ? 'VALIDATED_ABSENCE'
          : 'JUSTIFIED_ABSENCE';
      entries.push({
        id: `A-${a.id}`,
        category,
        userId: a.userId,
        ...lite(a.user),
        typeCode: visible ? a.occurrenceType : 'RESERVED',
        typeName: cat(category).name,
        color: cat(category).color,
        startDate: dayKey(a.date),
        endDate: dayKey(a.date),
        partial: !!a.startTime,
        startTime: a.startTime,
        endTime: a.endTime,
      });
    }
    for (const c of compensations) {
      const u = userById.get(c.userId);
      if (!u) continue;
      const visible = canSeeSensitive(viewer, c.userId) || isPrivileged(viewer, TEAM_ROLES);
      const category: CalendarCategory = visible ? 'COMPENSATION' : 'RESERVED';
      entries.push({
        id: `C-${c.id}`,
        category,
        userId: c.userId,
        ...lite(u),
        typeCode: category,
        typeName: cat(category).name,
        color: cat(category).color,
        startDate: dayKey(c.date),
        endDate: dayKey(c.date),
        partial: !!c.startTime,
        startTime: c.startTime,
        endTime: c.endTime,
      });
    }
    for (const t of trainings) {
      const start = dayUtc(t.session.sessionDate);
      const end = t.session.sessionEndDate ? dayUtc(t.session.sessionEndDate) : start;
      entries.push({
        id: `T-${t.id}`,
        category: 'TRAINING',
        userId: t.userId,
        ...lite(t.user),
        typeCode: 'TRAINING',
        typeName: t.session.title ?? t.session.training.title,
        color: cat('TRAINING').color,
        startDate: dayKey(start),
        endDate: dayKey(end < start ? start : end),
        partial: false,
        startTime: null,
        endTime: null,
      });
    }
    for (const ev of events) {
      entries.push({
        id: `E-${ev.id}`,
        category: 'EVENT',
        userId: ev.userId,
        ...lite(ev.user),
        typeCode: 'EVENT',
        typeName: ev.event.title,
        color: cat('EVENT').color,
        startDate: dayKey(ev.event.startAt),
        endDate: dayKey(ev.event.endAt),
        partial: false,
        startTime: null,
        endTime: null,
      });
    }
    for (const sh of shifts) {
      const u = userById.get(sh.userId);
      if (!u) continue;
      const tpl = sh.templateId ? templateById.get(sh.templateId) : undefined;
      const category: CalendarCategory = tpl ? 'SHIFT' : 'DAY_OFF';
      entries.push({
        id: `S-${sh.id}`,
        category,
        userId: sh.userId,
        ...lite(u),
        typeCode: category,
        typeName: tpl ? tpl.name : cat('DAY_OFF').name,
        color: cat(category).color,
        startDate: dayKey(sh.date),
        endDate: dayKey(sh.date),
        partial: !!tpl,
        startTime: tpl?.startTime ?? null,
        endTime: tpl?.endTime ?? null,
      });
    }
    // Só as categorias pedidas (filtro «Categoria»); sem filtro, todas as nove.
    if (filters.category) {
      for (let i = entries.length - 1; i >= 0; i--)
        if (entries[i].category !== filters.category) entries.splice(i, 1);
    }

    // ── Cobertura e sobreposições (só dias úteis, descontados os feriados)
    const holidays = holidaysInRange(from, to);
    const holidayKeys = new Set(holidays.map(h => h.date));
    const deptName = new Map(departments.map(d => [d.id, d.name]));
    const defaultMax =
      policies.find(p => !p.department)?.maxAbsencePercent ??
      (await this.settings.current()).defaultMaxAbsencePercent;
    const maxFor = (departmentId: number | null) => {
      const name = departmentId ? deptName.get(departmentId) : undefined;
      return (
        policies.find(p => p.department && p.department === name)?.maxAbsencePercent ?? defaultMax
      );
    };
    const headcountOf = new Map(headcounts.map(h => [h.departmentId, h._count._all]));

    const absentByDay = new Map<string, Map<number | null, Set<number>>>();
    for (const e of entries) {
      // Formação, eventos, folga e turno não são ausência: não contam na cobertura.
      if (!CALENDAR_CATEGORIES[e.category].absence) continue;
      let cur = dayUtc(e.startDate) < from ? from : dayUtc(e.startDate);
      const last = dayUtc(e.endDate) > to ? to : dayUtc(e.endDate);
      for (; cur <= last; cur = addDays(cur, 1)) {
        const k = dayKey(cur);
        if (isWeekend(cur) || holidayKeys.has(k)) continue;
        const byDept = absentByDay.get(k) ?? new Map<number | null, Set<number>>();
        const set = byDept.get(e.departmentId) ?? new Set<number>();
        set.add(e.userId);
        byDept.set(e.departmentId, set);
        absentByDay.set(k, byDept);
      }
    }

    const days: Record<string, { absent: number; overlap: boolean; lowCoverage: boolean }> = {};
    const alerts: Array<{
      date: string;
      departmentId: number | null;
      department: string | null;
      absent: number;
      headcount: number;
      availabilityPercent: number;
      minAvailabilityPercent: number;
    }> = [];
    const overlaps: Array<{
      date: string;
      departmentId: number | null;
      department: string | null;
      userIds: number[];
    }> = [];

    for (const [date, byDept] of [...absentByDay.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      let absent = 0;
      let overlap = false;
      let lowCoverage = false;
      for (const [departmentId, users] of byDept) {
        absent += users.size;
        const headcount = headcountOf.get(departmentId) ?? 0;
        const department = departmentId ? (deptName.get(departmentId) ?? null) : null;
        if (users.size >= 2) {
          overlap = true;
          if (overlaps.length < MAX_LISTED)
            overlaps.push({ date, departmentId, department, userIds: [...users] });
        }
        const maxAbsent = maxFor(departmentId);
        if (headcount > 0 && (users.size / headcount) * 100 > maxAbsent) {
          lowCoverage = true;
          if (alerts.length < MAX_LISTED)
            alerts.push({
              date,
              departmentId,
              department,
              absent: users.size,
              headcount,
              availabilityPercent: Math.round(((headcount - users.size) / headcount) * 100),
              minAvailabilityPercent: 100 - maxAbsent,
            });
        }
      }
      days[date] = { absent, overlap, lowCoverage };
    }

    return {
      view,
      range: { from: dayKey(from), to: dayKey(to) },
      scope: leaveScopeOf(viewer),
      entries,
      holidays,
      days,
      alerts,
      overlaps,
      canExport: isPrivileged(viewer, [...ORG_WIDE_ROLES, ...TEAM_ROLES]),
    };
  }

  /** CSV das entradas visíveis do período (só gestor/líder/director/RH/ADMIN). */
  async exportCsv(filters: AbsenceCalendarFilterDto, viewer: CurrentUserData) {
    if (!isPrivileged(viewer, [...ORG_WIDE_ROLES, ...TEAM_ROLES]))
      throw new ForbiddenException('Sem permissão para exportar');
    const cal = await this.getCalendar(filters, viewer);
    const header = [
      'Colaborador',
      'Departamento',
      'Tipo',
      'Início',
      'Fim',
      'Hora início',
      'Hora fim',
    ];
    const lines = cal.entries.map(e =>
      [e.userName, e.department, e.typeName, e.startDate, e.endDate, e.startTime, e.endTime]
        .map(csvCell)
        .join(';'),
    );
    return {
      filename: `calendario-ausencias-${cal.range.from}_${cal.range.to}.csv`,
      mimeType: 'text/csv',
      content: [header.join(';'), ...lines].join('\n'),
      total: cal.entries.length,
    };
  }
}
