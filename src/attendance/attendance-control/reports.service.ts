// src/attendance/attendance-control/reports.service.ts
// Aba 8.12 — Relatórios e gráficos (dados para SVG no tema do dashboard) + exportação CSV.
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AttDayStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { TaContextService } from '../core/ta-context.service';
import { EXPECTED_WORK_STATUSES } from '../core/ta.constants';
import { isTaAdmin } from '../core/ta-access';
import {
  Ymd,
  addDays,
  dateToYmd,
  diffDays,
  isYmd,
  weekdayOf,
  ymdToDate,
} from '../core/ta-time.util';
import { RostersService } from '../rosters/rosters.service';
import { ReportQueryDto, ReportTableQueryDto } from './attendance-control.dto';

const MAX_DAYS = 366;
const ABSENCE: AttDayStatus[] = ['JUSTIFIED_ABSENCE', 'UNJUSTIFIED_ABSENCE'];
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

export interface ReportTable {
  title: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, string | number | null>>;
}

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly rosters: RostersService,
  ) {}

  async overview(user: CurrentUserData, q: ReportQueryDto) {
    const { tenantId, from, to, ids } = await this.scope(user, q);
    const where: Prisma.AttDayWhereInput = {
      tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      date: { gte: ymdToDate(from), lte: ymdToDate(to) },
    };
    const [byDay, byUser, userRows] = await Promise.all([
      this.prisma.attDay.groupBy({ by: ['date', 'status'], where, _count: { _all: true } }),
      this.prisma.attDay.groupBy({
        by: ['userId', 'status'],
        where,
        _count: { _all: true },
        _sum: {
          workedMinutes: true,
          expectedMinutes: true,
          lateMinutes: true,
          overtimeMinutes: true,
        },
      }),
      this.ctx.activeUsersInScope(user, { departmentId: q.departmentId }),
    ]);
    const users = new Map(userRows.map(u => [u.id, u]));
    const depIds = [...new Set(userRows.map(u => u.departmentId).filter((v): v is number => !!v))];
    const deps = await this.prisma.department.findMany({
      where: { id: { in: depIds } },
      select: { id: true, name: true },
    });
    const depName = new Map(deps.map(d => [d.id, d.name]));
    const nameOf = (userId: number) =>
      depName.get(users.get(userId)?.departmentId ?? -1) ?? 'Sem departamento';

    // Tendência diária de presença.
    const days = new Map<string, { expected: number; absent: number }>();
    for (const r of byDay) {
      if (!EXPECTED_WORK_STATUSES.includes(r.status as (typeof EXPECTED_WORK_STATUSES)[number]))
        continue;
      const k = dateToYmd(r.date);
      const d = days.get(k) ?? { expected: 0, absent: 0 };
      d.expected += r._count._all;
      if (ABSENCE.includes(r.status)) d.absent += r._count._all;
      days.set(k, d);
    }
    const presenceTrend = [...days.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => ({
        date,
        presenceRate: d.expected
          ? Math.round(((d.expected - d.absent) / d.expected) * 1000) / 10
          : 0,
        expected: d.expected,
        absent: d.absent,
      }));

    // Atrasos por dia da semana.
    const lateWd = new Array<number>(7).fill(0);
    for (const r of byDay)
      if (r.status === 'LATE') lateWd[weekdayOf(dateToYmd(r.date))] += r._count._all;
    const latenessByWeekday = lateWd.map((count, wd) => ({
      weekday: wd,
      label: WEEKDAYS[wd],
      count,
    }));

    // Absentismo e ranking por departamento + mapa de calor (dia da semana × departamento).
    const perDep = new Map<string, { expected: number; absent: number; late: number }>();
    for (const r of byUser) {
      const dn = nameOf(r.userId);
      const d = perDep.get(dn) ?? { expected: 0, absent: 0, late: 0 };
      if (EXPECTED_WORK_STATUSES.includes(r.status as (typeof EXPECTED_WORK_STATUSES)[number]))
        d.expected += r._count._all;
      if (ABSENCE.includes(r.status)) d.absent += r._count._all;
      if (r.status === 'LATE') d.late += r._count._all;
      perDep.set(dn, d);
    }
    const byDepartment = [...perDep.entries()].map(([name, d]) => ({
      name,
      expected: d.expected,
      absent: d.absent,
      late: d.late,
      absenteeismRate: d.expected ? Math.round((d.absent / d.expected) * 1000) / 10 : 0,
      presenceRate: d.expected ? Math.round(((d.expected - d.absent) / d.expected) * 1000) / 10 : 0,
    }));
    // Todos os departamentos do âmbito; os sem registos no período ficam no fim.
    const ranking = [
      ...byDepartment,
      ...[...depName.values()]
        .filter(name => !perDep.has(name))
        .map(name => ({
          name,
          expected: 0,
          absent: 0,
          late: 0,
          absenteeismRate: 0,
          presenceRate: 0,
        })),
    ].sort(
      (a, b) =>
        Number(b.expected > 0) - Number(a.expected > 0) ||
        b.presenceRate - a.presenceRate ||
        a.name.localeCompare(b.name),
    );

    const heat = await this.prisma.attDay.findMany({
      where: { ...where, status: { in: ABSENCE } },
      select: { userId: true, date: true },
      take: 50_000,
    });
    const heatmap = new Map<string, number[]>();
    for (const h of heat) {
      const dn = nameOf(h.userId);
      const row = heatmap.get(dn) ?? new Array<number>(7).fill(0);
      row[weekdayOf(dateToYmd(h.date))]++;
      heatmap.set(dn, row);
    }

    // Motivos de ausência (justificações aprovadas por tipo + faltas sem justificação).
    const justs = await this.prisma.attJustification.groupBy({
      by: ['typeId'],
      where: {
        tenantId,
        status: 'APPROVED',
        kind: 'ABSENCE',
        ...(ids ? { userId: { in: ids } } : {}),
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
      _count: { _all: true },
    });
    const types = await this.prisma.attJustificationType.findMany({ where: { tenantId } });
    const typeName = new Map(types.map(t => [t.id, t.name]));
    const unjustified = byUser
      .filter(r => r.status === 'UNJUSTIFIED_ABSENCE')
      .reduce((a, r) => a + r._count._all, 0);
    const reasons = [
      ...justs.map(j => ({
        reason: (j.typeId ? typeName.get(j.typeId) : null) ?? 'Justificada',
        count: j._count._all,
      })),
      { reason: 'Sem justificação', count: unjustified },
    ].filter(r => r.count > 0);

    const [overtimeByMonth, timeBankEvolution, compliance, coverage] = await Promise.all([
      this.overtimeByMonth(tenantId, ids, from, to),
      this.timeBankEvolution(tenantId, ids, from, to),
      Promise.resolve(this.compliance(byUser)),
      this.coverageRate(user, from, to),
    ]);

    const expectedTotal = byDepartment.reduce((a, d) => a + d.expected, 0);
    const absentTotal = byDepartment.reduce((a, d) => a + d.absent, 0);
    return {
      from,
      to,
      kpis: {
        presenceRate: expectedTotal
          ? Math.round(((expectedTotal - absentTotal) / expectedTotal) * 1000) / 10
          : 0,
        absenteeismRate: expectedTotal ? Math.round((absentTotal / expectedTotal) * 1000) / 10 : 0,
        lateCount: byDepartment.reduce((a, d) => a + d.late, 0),
        unjustifiedAbsences: unjustified,
        scheduleCompliance: compliance,
        coverageRate: coverage,
      },
      presenceTrend,
      // Todos os departamentos do âmbito, mesmo os sem registos no período (0%).
      absenteeismByDepartment: [
        ...byDepartment,
        ...[...depName.values()]
          .filter(name => !perDep.has(name))
          .map(name => ({
            name,
            expected: 0,
            absent: 0,
            late: 0,
            absenteeismRate: 0,
            presenceRate: 0,
          })),
      ].sort((a, b) => b.absenteeismRate - a.absenteeismRate || a.name.localeCompare(b.name)),
      latenessByWeekday,
      overtimeByMonth,
      timeBankEvolution,
      ranking,
      absenceReasons: reasons,
      heatmap: {
        weekdays: WEEKDAYS,
        rows: [...heatmap.entries()]
          .map(([department, counts]) => ({ department, counts }))
          .slice(0, 12),
      },
    };
  }

  /** Relatório tabular — as colunas e linhas servem a tabela do ecrã e o CSV. */
  async table(user: CurrentUserData, q: ReportTableQueryDto): Promise<ReportTable> {
    const { tenantId, from, to, ids } = await this.scope(user, q);
    const userRows = await this.ctx.activeUsersInScope(user, {
      departmentId: q.departmentId,
      userId: q.userId,
    });
    const nameBy = new Map(userRows.map(u => [u.id, u.fullName]));
    const dayWhere: Prisma.AttDayWhereInput = {
      tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      date: { gte: ymdToDate(from), lte: ymdToDate(to) },
    };
    const name = (id: number) => nameBy.get(id) ?? `#${id}`;
    const h = (m: number | null | undefined) => Math.round(((m ?? 0) / 60) * 100) / 100;

    switch (q.type) {
      case 'ABSENTEEISM': {
        const rows = await this.prisma.attDay.groupBy({
          by: ['userId', 'status'],
          where: dayWhere,
          _count: { _all: true },
        });
        const per = new Map<number, { expected: number; just: number; unjust: number }>();
        for (const r of rows) {
          const p = per.get(r.userId) ?? { expected: 0, just: 0, unjust: 0 };
          if (EXPECTED_WORK_STATUSES.includes(r.status as (typeof EXPECTED_WORK_STATUSES)[number]))
            p.expected += r._count._all;
          if (r.status === 'JUSTIFIED_ABSENCE') p.just += r._count._all;
          if (r.status === 'UNJUSTIFIED_ABSENCE') p.unjust += r._count._all;
          per.set(r.userId, p);
        }
        return {
          title: 'Absentismo',
          columns: [
            { key: 'name', label: 'Colaborador' },
            { key: 'expected', label: 'Dias previstos' },
            { key: 'justified', label: 'Faltas justificadas' },
            { key: 'unjustified', label: 'Faltas injustificadas' },
            { key: 'rate', label: 'Absentismo (%)' },
          ],
          rows: [...per.entries()]
            .map(([id, p]) => ({
              name: name(id),
              expected: p.expected,
              justified: p.just,
              unjustified: p.unjust,
              rate: p.expected ? Math.round(((p.just + p.unjust) / p.expected) * 1000) / 10 : 0,
            }))
            .sort((a, b) => b.rate - a.rate),
        };
      }
      case 'LATENESS': {
        const rows = await this.prisma.attDay.groupBy({
          by: ['userId'],
          where: {
            ...dayWhere,
            OR: [{ lateMinutes: { gt: 0 } }, { earlyLeaveMinutes: { gt: 0 } }],
          },
          _count: { _all: true },
          _sum: { lateMinutes: true, earlyLeaveMinutes: true },
        });
        return {
          title: 'Atrasos e saídas antecipadas',
          columns: [
            { key: 'name', label: 'Colaborador' },
            { key: 'days', label: 'Dias com ocorrência' },
            { key: 'late', label: 'Atraso (min)' },
            { key: 'early', label: 'Saída antecipada (min)' },
          ],
          rows: rows
            .map(r => ({
              name: name(r.userId),
              days: r._count._all,
              late: r._sum.lateMinutes ?? 0,
              early: r._sum.earlyLeaveMinutes ?? 0,
            }))
            .sort((a, b) => b.late - a.late),
        };
      }
      case 'OVERTIME': {
        const rows = await this.prisma.attOvertimeRequest.groupBy({
          by: ['userId', 'status'],
          where: {
            tenantId,
            ...(ids ? { userId: { in: ids } } : {}),
            ...(q.userId ? { userId: q.userId } : {}),
            date: { gte: ymdToDate(from), lte: ymdToDate(to) },
          },
          _sum: { minutes: true, estimatedCost: true },
        });
        const per = new Map<number, { approved: number; pending: number; cost: number }>();
        for (const r of rows) {
          const p = per.get(r.userId) ?? { approved: 0, pending: 0, cost: 0 };
          if (r.status === 'APPROVED') {
            p.approved += r._sum.minutes ?? 0;
            p.cost += Number(r._sum.estimatedCost ?? 0);
          }
          if (r.status === 'PENDING' || r.status === 'PENDING_HR') p.pending += r._sum.minutes ?? 0;
          per.set(r.userId, p);
        }
        const withCost = isTaAdmin(user);
        return {
          title: 'Horas extra',
          columns: [
            { key: 'name', label: 'Colaborador' },
            { key: 'approved', label: 'Aprovadas (h)' },
            { key: 'pending', label: 'Pendentes (h)' },
            ...(withCost ? [{ key: 'cost', label: 'Custo estimado' }] : []),
          ],
          rows: [...per.entries()]
            .map(([id, p]) => ({
              name: name(id),
              approved: h(p.approved),
              pending: h(p.pending),
              ...(withCost ? { cost: Math.round(p.cost * 100) / 100 } : {}),
            }))
            .sort((a, b) => b.approved - a.approved),
        };
      }
      case 'TIMEBANK': {
        const rows = await this.prisma.attTimeBankLedger.groupBy({
          by: ['userId', 'type'],
          where: {
            tenantId,
            ...(ids ? { userId: { in: ids } } : {}),
            ...(q.userId ? { userId: q.userId } : {}),
            date: { lte: ymdToDate(to) },
          },
          _sum: { minutes: true },
        });
        const per = new Map<number, { balance: number; credit: number; debit: number }>();
        for (const r of rows) {
          const p = per.get(r.userId) ?? { balance: 0, credit: 0, debit: 0 };
          p.balance += r._sum.minutes ?? 0;
          if (r.type === 'CREDIT') p.credit += r._sum.minutes ?? 0;
          if (r.type === 'DEBIT' || r.type === 'EXPIRATION') p.debit += r._sum.minutes ?? 0;
          per.set(r.userId, p);
        }
        return {
          title: 'Banco de horas',
          columns: [
            { key: 'name', label: 'Colaborador' },
            { key: 'balance', label: 'Saldo (h)' },
            { key: 'credit', label: 'Créditos (h)' },
            { key: 'debit', label: 'Débitos e expirações (h)' },
          ],
          rows: [...per.entries()]
            .map(([id, p]) => ({
              name: name(id),
              balance: h(p.balance),
              credit: h(p.credit),
              debit: h(p.debit),
            }))
            .sort((a, b) => b.balance - a.balance),
        };
      }
      case 'PAYROLL_CLOSE': {
        if (!isTaAdmin(user))
          throw new ForbiddenException('O relatório de fecho da folha é reservado ao RH.');
        if (!q.closeId) throw new BadRequestException('Indique o fecho de período.');
        const close = await this.prisma.attPeriodClose.findFirst({
          where: { id: q.closeId, tenantId },
        });
        if (!close) throw new BadRequestException('Fecho não encontrado.');
        const summary = (close.summary ?? {}) as { users?: Array<Record<string, number | string>> };
        return {
          title: `Fecho da folha ${dateToYmd(close.startDate)} a ${dateToYmd(close.endDate)}`,
          columns: [
            { key: 'fullName', label: 'Colaborador' },
            { key: 'unpaidAbsenceDays', label: 'Faltas a descontar (dias)' },
            { key: 'lateMinutes', label: 'Atrasos (min)' },
            { key: 'earlyLeaveMinutes', label: 'Saídas antecipadas (min)' },
            { key: 'overtimeMinutes', label: 'Horas extra detectadas (min)' },
            { key: 'workedMinutes', label: 'Trabalhadas (min)' },
          ],
          rows: (summary.users ?? []).map(u => ({
            fullName: String(u.fullName),
            unpaidAbsenceDays: Number(u.unpaidAbsenceDays ?? 0),
            lateMinutes: Number(u.lateMinutes ?? 0),
            earlyLeaveMinutes: Number(u.earlyLeaveMinutes ?? 0),
            overtimeMinutes: Number(u.overtimeMinutes ?? 0),
            workedMinutes: Number(u.workedMinutes ?? 0),
          })),
        };
      }
      default:
        throw new BadRequestException('Tipo de relatório desconhecido.');
    }
  }

  async exportCsv(user: CurrentUserData, q: ReportTableQueryDto) {
    const t = await this.table(user, q);
    const esc = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [
      t.columns.map(c => esc(c.label)).join(','),
      ...t.rows.map(r => t.columns.map(c => esc(r[c.key] ?? '')).join(',')),
    ].join('\n');
    return {
      filename: `${q.type.toLowerCase()}-${(q.from ?? '').slice(0, 10) || 'periodo'}.csv`,
      csv,
    };
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  private async scope(user: CurrentUserData, q: ReportQueryDto) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const to = (q.to ?? today).slice(0, 10);
    const from = (q.from ?? `${to.slice(0, 8)}01`).slice(0, 10);
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo de datas inválido.');
    if (diffDays(from, to) + 1 > MAX_DAYS)
      throw new BadRequestException(`O intervalo não pode exceder ${MAX_DAYS} dias.`);
    if (q.userId) await this.ctx.assertCanAccessUser(user, q.userId);
    const visible = await this.ctx.visibleUserIds(user);
    let ids = visible;
    if (q.departmentId) {
      const dep = await this.prisma.user.findMany({
        where: { departmentId: q.departmentId, ...(visible ? { id: { in: visible } } : {}) },
        select: { id: true },
      });
      ids = dep.map(d => d.id);
    }
    return { tenantId: settings.tenantId, from, to, ids };
  }

  private compliance(
    rows: Array<{ _sum: { workedMinutes: number | null; expectedMinutes: number | null } }>,
  ): number {
    const worked = rows.reduce((a, r) => a + (r._sum.workedMinutes ?? 0), 0);
    const expected = rows.reduce((a, r) => a + (r._sum.expectedMinutes ?? 0), 0);
    return expected ? Math.round((Math.min(worked, expected) / expected) * 1000) / 10 : 0;
  }

  private async overtimeByMonth(tenantId: string, ids: number[] | null, from: Ymd, to: Ymd) {
    const start = addDays(to, -365) > from ? addDays(to, -365) : from;
    const rows = await this.prisma.attOvertimeRequest.findMany({
      where: {
        tenantId,
        status: 'APPROVED',
        ...(ids ? { userId: { in: ids } } : {}),
        date: { gte: ymdToDate(start), lte: ymdToDate(to) },
      },
      select: { date: true, minutes: true },
    });
    const by = new Map<string, number>();
    for (const r of rows)
      by.set(
        dateToYmd(r.date).slice(0, 7),
        (by.get(dateToYmd(r.date).slice(0, 7)) ?? 0) + r.minutes,
      );
    return [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, minutes]) => ({ month, hours: Math.round((minutes / 60) * 10) / 10 }));
  }

  private async timeBankEvolution(tenantId: string, ids: number[] | null, from: Ymd, to: Ymd) {
    const rows = await this.prisma.attTimeBankLedger.findMany({
      where: { tenantId, ...(ids ? { userId: { in: ids } } : {}), date: { lte: ymdToDate(to) } },
      select: { date: true, minutes: true },
    });
    const by = new Map<string, number>();
    let opening = 0;
    for (const r of rows) {
      const d = dateToYmd(r.date);
      if (d < from) opening += r.minutes;
      else by.set(d.slice(0, 7), (by.get(d.slice(0, 7)) ?? 0) + r.minutes);
    }
    let running = opening;
    return [...by.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, minutes]) => {
        running += minutes;
        return { month, balanceHours: Math.round((running / 60) * 10) / 10 };
      });
  }

  /** Taxa média de cobertura das escalas publicadas que tocam o período. */
  private async coverageRate(user: CurrentUserData, from: Ymd, to: Ymd): Promise<number | null> {
    const tenantId = await this.ctx.tenantId();
    const published = await this.prisma.attRoster.findMany({
      where: {
        tenantId,
        status: 'PUBLISHED',
        startDate: { lte: ymdToDate(to) },
        endDate: { gte: ymdToDate(from) },
      },
      select: { id: true },
      take: 20,
    });
    if (published.length === 0) return null;
    const rates: number[] = [];
    for (const r of published)
      rates.push((await this.rosters.coverage(user, r.id)).summary.coverageRate);
    return Math.round((rates.reduce((a, b) => a + b, 0) / rates.length) * 10) / 10;
  }
}
