// src/workforce-planning/productivity/wfp-productivity.service.ts
// 12.9 Análise de produtividade — SEMPRE ao nível de equipa/unidade, nunca vigilância individual.
// Funciona com métricas definidas manualmente (importação CSV, API ou lançamento); sem dados fica
// em modo «guiado». Correlações são indicativas: correlação não é causalidade.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WfpMetricSource } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService } from '../wfp-data.service';
import { pearson, safeRatio, utilization } from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import {
  CreateMetricDto,
  ImportPointsCsvDto,
  ProductivityQueryDto,
  UpdateMetricDto,
  UpsertPointsDto,
} from '../wfp.dto';

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DISCLAIMER =
  'Correlação não é causalidade: os valores são indicativos e não provam relação de causa.';

const monthsBetween = (from: string, to: string): string[] => {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number);
  const [ty, tm] = to.split('-').map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 36) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
};

const monthRange = (period: string): { from: Date; to: Date } => {
  const [y, m] = period.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0, 23, 59, 59)) };
};

@Injectable()
export class WfpProductivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly settings: WfpSettingsService,
  ) {}

  // ─── Métricas ──────────────────────────────────────────────────────────

  async listMetrics(scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.wfpProductivityMetric.findMany({
      where: {
        tenantId,
        ...(scope.all
          ? {}
          : {
              OR: [
                { departmentId: null },
                { departmentId: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } },
              ],
            }),
      },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { points: true } } },
    });
    return {
      rows: rows.map(r => ({
        ...r,
        target: r.target?.toString() ?? null,
        points: r._count.points,
      })),
    };
  }

  async createMetric(user: CurrentUserData, scope: WfpScope, dto: CreateMetricDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpProductivityMetric.create({
      data: { ...dto, tenantId, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.METRIC, row.id, { kind: dto.kind });
    return row;
  }

  async updateMetric(user: CurrentUserData, scope: WfpScope, id: string, dto: UpdateMetricDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    await this.findMetric(id);
    const row = await this.prisma.wfpProductivityMetric.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.METRIC, id, { changed: Object.keys(dto) });
    return row;
  }

  private async findMetric(id: string) {
    const m = await this.prisma.wfpProductivityMetric.findFirst({
      where: { id, tenantId: await this.settings.resolveTenantId() },
    });
    if (!m) throw new NotFoundException('Métrica não encontrada.');
    return m;
  }

  /** Lançamento manual/API: um valor por métrica+período+unidade (upsert). */
  async upsertPoints(user: CurrentUserData, scope: WfpScope, id: string, dto: UpsertPointsDto) {
    this.access.assertCanWrite(user);
    const m = await this.findMetric(id);
    for (const p of dto.points) {
      if (p.departmentId != null) this.access.assertDepartment(scope, p.departmentId);
      else if (!scope.isAdmin) this.access.assertDepartment(scope, null);
    }
    const source: WfpMetricSource = dto.source ?? 'MANUAL';
    await this.prisma.$transaction(
      dto.points.map(p => {
        const unitKey = p.departmentId != null ? `DEPT:${p.departmentId}` : 'ALL';
        return this.prisma.wfpProductivityPoint.upsert({
          where: { metricId_period_unitKey: { metricId: id, period: p.period, unitKey } },
          update: { value: p.value, source, createdById: user.id },
          create: {
            tenantId: m.tenantId,
            metricId: id,
            period: p.period,
            departmentId: p.departmentId,
            unitKey,
            value: p.value,
            source,
            createdById: user.id,
          },
        });
      }),
    );
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.METRIC_POINT, id, {
      points: dto.points.length,
      source,
    });
    return { upserted: dto.points.length };
  }

  /** Importação CSV: `period,departmentId,value` (departmentId opcional). */
  async importCsv(user: CurrentUserData, scope: WfpScope, id: string, dto: ImportPointsCsvDto) {
    const lines = dto.csv
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean);
    if (lines.length < 2)
      throw new BadRequestException('O CSV precisa de cabeçalho e pelo menos uma linha.');
    const header = lines[0]
      .toLowerCase()
      .split(/[;,]/)
      .map(h => h.trim());
    const iPeriod = header.indexOf('period');
    const iDept = header.indexOf('departmentid');
    const iValue = header.indexOf('value');
    if (iPeriod < 0 || iValue < 0)
      throw new BadRequestException('Cabeçalho esperado: period,departmentId,value');
    const points: UpsertPointsDto['points'] = [];
    const errors: string[] = [];
    lines.slice(1, 2001).forEach((line, idx) => {
      const c = line.split(/[;,]/).map(x => x.trim());
      const value = Number(c[iValue]?.replace(',', '.'));
      if (!MONTH_RE.test(c[iPeriod] ?? '') || !Number.isFinite(value)) {
        errors.push(`Linha ${idx + 2} inválida`);
        return;
      }
      const dept = iDept >= 0 && c[iDept] ? Number(c[iDept]) : undefined;
      points.push({
        period: c[iPeriod],
        departmentId: Number.isInteger(dept) ? dept : undefined,
        value,
      });
    });
    if (!points.length)
      throw new BadRequestException(errors.slice(0, 3).join('; ') || 'Sem linhas válidas.');
    const r = await this.upsertPoints(user, scope, id, { points, source: 'CSV' });
    return { ...r, rejected: errors.length, errors: errors.slice(0, 10) };
  }

  // ─── Painel ────────────────────────────────────────────────────────────

  async dashboard(user: CurrentUserData, scope: WfpScope, q: ProductivityQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const now = new Date();
    const toKey =
      q.to ?? `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const fromDefault = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    const fromKey =
      q.from ??
      `${fromDefault.getUTCFullYear()}-${String(fromDefault.getUTCMonth() + 1).padStart(2, '0')}`;
    const periods = monthsBetween(fromKey, toKey);
    if (!periods.length) throw new BadRequestException('Intervalo inválido.');
    if (q.departmentId != null) this.access.assertDepartment(scope, q.departmentId);
    const deptIds =
      q.departmentId != null ? [q.departmentId] : scope.all ? undefined : scope.departmentIds;

    const metrics = await this.prisma.wfpProductivityMetric.findMany({
      where: { tenantId, active: true, ...(q.metricId ? { id: q.metricId } : {}) },
      include: {
        points: {
          where: {
            period: { in: periods },
            ...(q.departmentId != null
              ? { unitKey: `DEPT:${q.departmentId}` }
              : deptIds
                ? { departmentId: { in: deptIds.length ? deptIds : [-1] } }
                : { unitKey: 'ALL' }),
          },
        },
      },
    });
    if (!metrics.length) {
      return {
        configured: false,
        hint: 'Defina pelo menos uma métrica (volume, receita, atendimentos…) para começar.',
      };
    }

    const [totals, mv] = await Promise.all([
      this.data.headcountTotals(Number(s.partTimeFtePct), deptIds),
      this.data.movements(new Date(Date.now() - 365 * 86_400_000), now, deptIds),
    ]);
    const belowMin = totals.count < s.aggregateMinGroupSize;

    // Fatores explicativos agregados por mês.
    const monthly = [];
    for (const p of periods) {
      const r = monthRange(p);
      const att = await this.data.attendanceAggregates(r.from, r.to, q.departmentId);
      monthly.push({
        period: p,
        ...att,
        absenteeismPct: att.records > 0 ? (att.absentDays / att.records) * 100 : null,
      });
    }
    const workedHours = monthly.reduce((a, m) => a + m.workedHours, 0);
    const overtime = monthly.reduce((a, m) => a + m.overtimeHours, 0);
    const absRecords = monthly.reduce((a, m) => a + m.records, 0);
    const absDays = monthly.reduce((a, m) => a + m.absentDays, 0);

    const baseline = await this.data.payrollBaseline();
    const personnelCost = baseline.totalMonthly.mul(periods.length);

    const sumOf = (m: (typeof metrics)[number]) =>
      m.points.reduce((a, p) => a + Number(p.value), 0);
    const series = (m: (typeof metrics)[number]) =>
      periods.map(p => ({
        period: p,
        value: m.points.filter(x => x.period === p).reduce((a, x) => a + Number(x.value), 0),
      }));

    const out = metrics.map(m => {
      const total = sumOf(m);
      const target = m.target ? Number(m.target) : null;
      return {
        id: m.id,
        name: m.name,
        kind: m.kind,
        unit: m.unit,
        source: m.source,
        target,
        total,
        series: series(m),
        vsTargetPct: target ? Math.round((total / (target * periods.length)) * 1000) / 10 : null,
      };
    });
    const primary = out.find(m => m.kind !== 'WORKLOAD' && m.kind !== 'QUALITY') ?? out[0];
    const revenue = out.find(m => m.kind === 'REVENUE');
    const volume = out.find(m => m.kind === 'VOLUME' || m.kind === 'SERVICES');
    const workload = out.find(m => m.kind === 'WORKLOAD');

    const absSeries = monthly.map(m => m.absenteeismPct ?? 0);
    const overtimeSeries = monthly.map(m => m.overtimeHours);
    const correlations = belowMin
      ? []
      : out
          .filter(m => m.kind !== 'WORKLOAD')
          .flatMap(m => [
            {
              metric: m.name,
              factor: 'Absentismo',
              r: pearson(
                m.series.map(x => x.value),
                absSeries,
              ),
            },
            {
              metric: m.name,
              factor: 'Horas extra',
              r: pearson(
                m.series.map(x => x.value),
                overtimeSeries,
              ),
            },
          ])
          .filter(c => c.r !== null);

    const capacityHours = totals.fte * s.weeklyHoursPerFte * (52 / 12) * periods.length;
    const util = workload
      ? utilization(workload.total, capacityHours)
      : { ratio: null, state: null };

    const base = {
      configured: true,
      periods,
      metrics: out,
      suppressed: belowMin,
      ratios: belowMin
        ? null
        : {
            resultPerFte: primary ? safeRatio(primary.total, totals.fte) : null,
            resultPerHour: primary ? safeRatio(primary.total, workedHours) : null,
            revenuePerEmployee: revenue ? safeRatio(revenue.total, totals.count) : null,
            personnelCostToRevenuePct:
              revenue && revenue.total > 0
                ? Number(personnelCost.div(revenue.total).mul(100).toFixed(2))
                : null,
            costPerUnit:
              volume && volume.total > 0
                ? Number(personnelCost.div(volume.total).toFixed(2))
                : null,
          },
      factors: {
        headcount: totals.count,
        fte: totals.fte,
        absenteeismPct: absRecords > 0 ? Math.round((absDays / absRecords) * 1000) / 10 : null,
        overtimeHours: overtime,
        workedHours,
        turnoverPct12m: totals.count > 0 ? Math.round((mv.exits / totals.count) * 1000) / 10 : null,
        avgTenureYears: mv.avgTenureYears,
      },
      correlations,
      disclaimer: DISCLAIMER,
      utilization: {
        ...util,
        capacityHours: Math.round(capacityHours),
        workloadHours: workload?.total ?? null,
      },
      payrollPeriod: baseline.period,
    };
    await this.audit.log(user.id, 'READ', WFP_AUDIT.METRIC, 'dashboard', {
      from: fromKey,
      to: toKey,
    });
    return base;
  }

  /** Comparação entre unidades (agregada; unidades pequenas suprimidas). */
  async byDepartment(scope: WfpScope, metricId: string, period?: string) {
    const m = await this.findMetric(metricId);
    const s = await this.settings.get(m.tenantId);
    const now = new Date();
    const p = period ?? `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const [points, byDept, names] = await Promise.all([
      this.prisma.wfpProductivityPoint.findMany({
        where: {
          metricId,
          period: p,
          departmentId: { not: null },
          ...this.access.departmentFilter(scope),
        },
      }),
      this.data.headcountByDepartment(Number(s.partTimeFtePct)),
      this.data.departmentNames(),
    ]);
    return {
      period: p,
      unit: m.unit,
      rows: points.map(pt => {
        const hc = byDept.get(pt.departmentId)?.count ?? 0;
        const fte = byDept.get(pt.departmentId)?.fte ?? 0;
        const small = hc < s.aggregateMinGroupSize;
        return {
          departmentId: pt.departmentId,
          department: pt.departmentId != null ? (names.get(pt.departmentId) ?? '—') : '—',
          value: Number(pt.value),
          headcount: small ? null : hc,
          perFte: small ? null : safeRatio(Number(pt.value), fte),
          suppressed: small,
        };
      }),
    };
  }
}

export type { Prisma };
