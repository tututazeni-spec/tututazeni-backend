// src/workforce-planning/wfp-data.service.ts
// Camada de LEITURA dos dados reais (Users, Organization, Competências, Payroll, Recrutamento,
// Assiduidade). O módulo nunca escreve nestas tabelas (documento 1.3: dados reais intocáveis).
import { Injectable } from '@nestjs/common';
import { HrStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { BaselineCost } from './wfp-engine';

export const activeUsersWhere = (now = new Date()): Prisma.UserWhereInput => ({
  hrStatus: { not: HrStatus.TERMINATED },
  OR: [{ exitDate: null }, { exitDate: { gt: now } }],
});

export interface HeadcountCell {
  key: string;
  label: string;
  count: number;
  fte: number;
}

export interface PayrollBaseline {
  period: string | null;
  baselines: BaselineCost[];
  /** Encargos patronais efetivos (%) deduzidos do Payroll real. */
  derivedChargesPct: number;
  totalMonthly: Prisma.Decimal;
  headcount: number;
  avgMonthlyBase: Prisma.Decimal;
}

const D = (v: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(v);

@Injectable()
export class WfpDataService {
  constructor(private readonly prisma: PrismaService) {}

  async departmentNames(): Promise<Map<number, string>> {
    const rows = await this.prisma.department.findMany({ select: { id: true, name: true } });
    return new Map(rows.map(r => [r.id, r.name]));
  }

  /** FTE a partir da contagem por tipo de contrato (tempo parcial pesa `partTimeFtePct`). */
  fteOf(full: number, partTime: number, partTimeFtePct: number): number {
    return Math.round((full + (partTime * partTimeFtePct) / 100) * 100) / 100;
  }

  /** Total e FTE por departamento (agregado em BD). */
  async headcountByDepartment(
    partTimeFtePct: number,
    departmentIds?: number[],
  ): Promise<Map<number | null, { count: number; fte: number }>> {
    const rows = await this.prisma.user.groupBy({
      by: ['departmentId', 'contractType'],
      where: {
        ...activeUsersWhere(),
        ...(departmentIds
          ? { departmentId: { in: departmentIds.length ? departmentIds : [-1] } }
          : {}),
      },
      _count: { _all: true },
    });
    const out = new Map<number | null, { count: number; fte: number }>();
    for (const r of rows) {
      const cur = out.get(r.departmentId) ?? { count: 0, fte: 0 };
      cur.count += r._count._all;
      cur.fte +=
        r.contractType === 'PART_TIME' ? (r._count._all * partTimeFtePct) / 100 : r._count._all;
      out.set(r.departmentId, cur);
    }
    for (const v of out.values()) v.fte = Math.round(v.fte * 100) / 100;
    return out;
  }

  async headcountTotals(
    partTimeFtePct: number,
    departmentIds?: number[],
  ): Promise<{ count: number; fte: number }> {
    const byDept = await this.headcountByDepartment(partTimeFtePct, departmentIds);
    let count = 0;
    let fte = 0;
    for (const v of byDept.values()) {
      count += v.count;
      fte += v.fte;
    }
    return { count, fte: Math.round(fte * 100) / 100 };
  }

  /** Aprovado = Σ Position.headcountPlanned (cargos ativos); sem cargos, Department.maxEmployees. */
  async approvedByDepartment(): Promise<Map<number | null, number>> {
    const [positions, departments] = await Promise.all([
      this.prisma.position.groupBy({
        by: ['departmentId'],
        where: { active: true },
        _sum: { headcountPlanned: true },
      }),
      this.prisma.department.findMany({ select: { id: true, maxEmployees: true } }),
    ]);
    const out = new Map<number | null, number>();
    for (const p of positions) out.set(p.departmentId, p._sum.headcountPlanned ?? 0);
    for (const d of departments) {
      if (!out.get(d.id) && d.maxEmployees) out.set(d.id, d.maxEmployees);
    }
    return out;
  }

  /** Pessoas em curso: requisições em aprovação/aprovadas ainda não preenchidas. */
  async pipelineByDepartment(): Promise<Map<number | null, number>> {
    const reqs = await this.prisma.jobRequisition.findMany({
      where: { status: { in: ['IN_APPROVAL', 'APPROVED'] } },
      select: {
        departmentId: true,
        headcount: true,
        vacancies: { select: { status: true, headcount: true } },
      },
    });
    const out = new Map<number | null, number>();
    for (const r of reqs) {
      const filled = r.vacancies
        .filter(v => v.status === 'FILLED')
        .reduce((s, v) => s + v.headcount, 0);
      const open = Math.max(0, r.headcount - filled);
      out.set(r.departmentId, (out.get(r.departmentId) ?? 0) + open);
    }
    return out;
  }

  async openVacanciesByDepartment(): Promise<Map<number | null, number>> {
    const rows = await this.prisma.vacancy.findMany({
      where: { status: { in: ['PUBLISHED', 'PAUSED'] } },
      select: { headcount: true, requisition: { select: { departmentId: true } } },
    });
    const out = new Map<number | null, number>();
    for (const v of rows) {
      const k = v.requisition?.departmentId ?? null;
      out.set(k, (out.get(k) ?? 0) + v.headcount);
    }
    return out;
  }

  async movements(
    from: Date,
    to: Date,
    departmentIds?: number[],
  ): Promise<{
    hires: number;
    exits: number;
    transfers: number;
    promotions: number;
    avgTenureYears: number;
  }> {
    const dept = departmentIds
      ? { departmentId: { in: departmentIds.length ? departmentIds : [-1] } }
      : {};
    const [hires, exits, changes, tenureRows] = await Promise.all([
      this.prisma.user.count({ where: { hireDate: { gte: from, lte: to }, ...dept } }),
      this.prisma.user.count({ where: { exitDate: { gte: from, lte: to }, ...dept } }),
      this.prisma.orgChangeLog.groupBy({
        by: ['changeType'],
        where: {
          effectiveDate: { gte: from, lte: to },
          changeType: { in: ['PROMOTION', 'TRANSFER'] },
          ...(departmentIds
            ? {
                OR: [
                  { toDepartmentId: { in: departmentIds } },
                  { fromDepartmentId: { in: departmentIds } },
                ],
              }
            : {}),
        },
        _count: { _all: true },
      }),
      this.prisma.user.findMany({
        where: { ...activeUsersWhere(), hireDate: { not: null }, ...dept },
        select: { hireDate: true },
      }),
    ]);
    const now = Date.now();
    const years = tenureRows.map(r => (now - r.hireDate.getTime()) / (365.25 * 86_400_000));
    const avg = years.length ? years.reduce((a, b) => a + b, 0) / years.length : 0;
    const count = (t: string) => changes.find(c => c.changeType === t)?._count._all ?? 0;
    return {
      hires,
      exits,
      transfers: count('TRANSFER'),
      promotions: count('PROMOTION'),
      avgTenureYears: Math.round(avg * 10) / 10,
    };
  }

  /** Tempo médio real até preencher uma vaga (dias, últimos 12 meses); null com menos de 3 amostras. */
  async avgTimeToFillDays(): Promise<number | null> {
    const rows = await this.prisma.vacancy.findMany({
      where: { status: 'FILLED', closedAt: { gte: new Date(Date.now() - 365 * 86_400_000) } },
      select: { openingDate: true, publishedAt: true, createdAt: true, closedAt: true },
      take: 2000,
    });
    const days = rows.flatMap(v => {
      const start = v.openingDate ?? v.publishedAt ?? v.createdAt;
      return v.closedAt ? [(v.closedAt.getTime() - start.getTime()) / 86_400_000] : [];
    });
    return days.length >= 3 ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null;
  }

  /** Custo real de partida lido do Payroll (último período emitido). */
  async payrollBaseline(period?: string, departmentIds?: number[]): Promise<PayrollBaseline> {
    const periodRow = period
      ? { period }
      : await this.prisma.payslip.findFirst({
          where: { status: { in: ['ISSUED', 'ACKNOWLEDGED'] } },
          orderBy: { period: 'desc' },
          select: { period: true },
        });
    if (!periodRow) {
      return {
        period: null,
        baselines: [],
        derivedChargesPct: 0,
        totalMonthly: D(0),
        headcount: 0,
        avgMonthlyBase: D(0),
      };
    }
    const slips = await this.prisma.payslip.findMany({
      where: {
        period: periodRow.period,
        status: { in: ['ISSUED', 'ACKNOWLEDGED'] },
        ...(departmentIds
          ? { user: { departmentId: { in: departmentIds.length ? departmentIds : [-1] } } }
          : {}),
      },
      select: {
        baseSalary: true,
        mealAllowance: true,
        vacationAllowance: true,
        christmasAllowance: true,
        otherAllowances: true,
        overtime: true,
        bonuses: true,
        grossSalary: true,
        totalEmployerCost: true,
        employerInss: true,
        user: { select: { departmentId: true } },
      },
    });
    const byDept = new Map<
      number | null,
      BaselineCost & { monthlyD: Record<string, Prisma.Decimal> }
    >();
    let gross = D(0);
    let charges = D(0);
    let base = D(0);
    for (const s of slips) {
      const k = s.user.departmentId;
      const cur = byDept.get(k) ?? { departmentId: k, monthly: {}, headcount: 0, monthlyD: {} };
      const add = (cat: string, v: number) => {
        cur.monthlyD[cat] = (cur.monthlyD[cat] ?? D(0)).plus(D(v));
      };
      const employerCharges =
        s.totalEmployerCost > s.grossSalary ? s.totalEmployerCost - s.grossSalary : s.employerInss;
      add('BASE_SALARY', s.baseSalary);
      add(
        'ALLOWANCES',
        s.mealAllowance + s.vacationAllowance + s.christmasAllowance + s.otherAllowances,
      );
      add('OVERTIME', s.overtime);
      add('BONUS', s.bonuses);
      add('SOCIAL_CHARGES', employerCharges);
      cur.headcount += 1;
      gross = gross.plus(D(s.grossSalary));
      charges = charges.plus(D(employerCharges));
      base = base.plus(D(s.baseSalary));
      byDept.set(k, cur);
    }
    const baselines: BaselineCost[] = [];
    let total = D(0);
    for (const v of byDept.values()) {
      const monthly: Record<string, string> = {};
      for (const [cat, val] of Object.entries(v.monthlyD)) {
        monthly[cat] = val.toFixed(2);
        total = total.plus(val);
      }
      baselines.push({ departmentId: v.departmentId, monthly, headcount: v.headcount });
    }
    return {
      period: periodRow.period,
      baselines,
      derivedChargesPct: gross.isZero()
        ? 0
        : charges.div(gross).mul(100).toDecimalPlaces(2).toNumber(),
      totalMonthly: total.toDecimalPlaces(2),
      headcount: slips.length,
      avgMonthlyBase: slips.length ? base.div(slips.length).toDecimalPlaces(2) : D(0),
    };
  }

  /** Quantos colaboradores ativos atingem o nível exigido numa competência (agregado). */
  async competencySupply(
    competencyId: number,
    minLevel: number,
    opts: { departmentId?: number | null; positionId?: number | null } = {},
  ): Promise<number> {
    return this.prisma.userCompetency.count({
      where: {
        competencyId,
        currentLevel: { gte: minLevel },
        user: {
          ...activeUsersWhere(),
          ...(opts.departmentId != null ? { departmentId: opts.departmentId } : {}),
          ...(opts.positionId != null ? { positionId: opts.positionId } : {}),
        },
      },
    });
  }

  /** Horas trabalhadas, extra e dias de ausência num intervalo (agregado por departamento). */
  async attendanceAggregates(
    from: Date,
    to: Date,
    departmentId?: number,
  ): Promise<{ workedHours: number; overtimeHours: number; absentDays: number; records: number }> {
    const where: Prisma.AttendanceRecordWhereInput = {
      date: { gte: from, lte: to },
      ...(departmentId != null ? { user: { departmentId } } : {}),
    };
    const [sum, absent] = await Promise.all([
      this.prisma.attendanceRecord.aggregate({
        where,
        _sum: { workMinutes: true, overtimeMinutes: true },
        _count: { _all: true },
      }),
      this.prisma.attendanceRecord.count({ where: { ...where, status: 'ABSENT' } }),
    ]);
    return {
      workedHours: Math.round(((sum._sum.workMinutes ?? 0) / 60) * 10) / 10,
      overtimeHours: Math.round(((sum._sum.overtimeMinutes ?? 0) / 60) * 10) / 10,
      absentDays: absent,
      records: sum._count._all,
    };
  }
}
