// src/health-safety/safety-indicators/hs-indicators.service.ts
// Aba 10.9 — Indicadores de segurança: reativos (taxa de frequência/gravidade/incidência, dias
// perdidos, custo) e preventivos (quase-acidentes, inspeções, ações, conformidade de formação,
// exames e EPI, riscos críticos com controlo). Horas trabalhadas vêm de Assiduidade (AttDay); sem
// dados usa-se a estimativa configurada em HsSettings. Metas configuráveis com semáforo.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { HrStatus, HsActionStatus, HsIncidentKind, HsRiskLevel, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PdfService } from '../../pdf/pdf.service';
import { AutomationService } from '../../automation/automation.service';
import { TriggerType } from '../../automation/automation.dto';
import { buildXlsxBuffer } from '../../common/utils/xlsx-export.util';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { HsExamsService, csvCell } from '../medical-exams/hs-exams.service';
import { HsPpeService } from '../ppe/hs-ppe.service';
import { HsPoliciesService } from '../safety-policies/hs-policies.service';
import { HsTrainingService } from '../safety-training/hs-training.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import { HsWellbeingService } from '../wellbeing/hs-wellbeing.service';

export type Semaphore = 'GREEN' | 'AMBER' | 'RED' | 'NONE';

/** Semáforo face à meta (puro; testável). `higherIsBetter` para taxas de conformidade. */
export function semaphore(
  value: number | null,
  target: number | undefined,
  higherIsBetter: boolean,
): Semaphore {
  if (value === null || target === undefined || target === null) return 'NONE';
  if (higherIsBetter) {
    if (value >= target) return 'GREEN';
    return value >= target * 0.9 ? 'AMBER' : 'RED';
  }
  if (value <= target) return 'GREEN';
  return value <= target * 1.2 ? 'AMBER' : 'RED';
}

/** Taxa por base de horas: ocorrências / horas × base (puro; testável). */
export function ratePerHours(count: number, hours: number, base: number): number | null {
  if (hours <= 0) return null;
  return Math.round((count / hours) * base * 100) / 100;
}

const HIGHER_IS_BETTER = new Set([
  'trainingCompliancePct',
  'examCompliancePct',
  'ppeCompliancePct',
  'inspectionsCompletionPct',
  'actionsOnTimePct',
  'findingsClosedPct',
  'policyAcceptancePct',
  'criticalRisksControlledPct',
]);

export interface IndicatorValues {
  period: { from: string; to: string };
  hours: { value: number; source: 'ATTENDANCE' | 'ESTIMATED' | 'NONE' };
  headcount: number;
  reactive: {
    accidentsTotal: number;
    lostTimeAccidents: number;
    lostDays: number;
    frequencyRate: number | null;
    severityRate: number | null;
    incidenceRate: number | null;
    cost: string;
  };
  preventive: {
    nearMisses: number;
    inspectionsDone: number;
    inspectionsPlanned: number;
    inspectionsCompletionPct: number | null;
    findingsClosedPct: number | null;
    actionsOnTimePct: number | null;
    trainingCompliancePct: number | null;
    examCompliancePct: number | null;
    ppeCompliancePct: number | null;
    policyAcceptancePct: number | null;
    criticalRisksControlledPct: number | null;
    wellbeingParticipationPct: number | null;
  };
}

const pct = (a: number, b: number): number | null => (b === 0 ? null : Math.round((a / b) * 100));

@Injectable()
export class HsIndicatorsService {
  private readonly logger = new Logger(HsIndicatorsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly exams: HsExamsService,
    private readonly ppe: HsPpeService,
    private readonly training: HsTrainingService,
    private readonly policies: HsPoliciesService,
    private readonly wellbeing: HsWellbeingService,
    private readonly automation: AutomationService,
    private readonly pdf: PdfService,
  ) {}

  private assertCanRead(p: HsProfile): void {
    if (!(p.isAdmin || p.isReader || p.isTechnician || p.isCommittee)) {
      throw new ForbiddenException('Sem acesso aos indicadores.');
    }
  }

  // ─── Cálculo ───────────────────────────────────────────────────────────────

  /** Horas trabalhadas no período: Assiduidade (AttDay) ou, sem dados, a estimativa configurada. */
  async hoursWorked(tenantId: string, from: Date, to: Date, headcount: number) {
    const cfg = await this.settings.get(tenantId);
    const agg = await this.prisma.attDay.aggregate({
      where: { tenantId, date: { gte: from, lte: to } },
      _sum: { workedMinutes: true },
    });
    const minutes = agg._sum.workedMinutes ?? 0;
    if (minutes > 0) return { value: Math.round(minutes / 60), source: 'ATTENDANCE' as const };
    if (cfg.estimatedHoursPerWorkerMonth) {
      const months = Math.max(1, (to.getTime() - from.getTime()) / (30.4375 * 86_400_000));
      return {
        value: Math.round(headcount * cfg.estimatedHoursPerWorkerMonth * months),
        source: 'ESTIMATED' as const,
      };
    }
    return { value: 0, source: 'NONE' as const };
  }

  async compute(
    user: CurrentUserData,
    from: Date,
    to: Date,
    filter: { departmentId?: number; location?: string } = {},
  ): Promise<IndicatorValues> {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const where: Prisma.HsIncidentWhereInput = {
      tenantId,
      occurredAt: { gte: from, lte: to },
      ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      ...(filter.location ? { location: filter.location } : {}),
    };
    const headcount = await this.prisma.user.count({
      where: {
        hrStatus: HrStatus.ACTIVE,
        ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      },
    });
    const hours = await this.hoursWorked(tenantId, from, to, headcount);
    const reportable: HsIncidentKind[] = [
      'LOST_TIME_ACCIDENT',
      'NO_LOST_TIME_ACCIDENT',
      'COMMUTING_ACCIDENT',
    ];
    const [lostTime, accidents, lost, cost, near] = await Promise.all([
      this.prisma.hsIncident.count({ where: { ...where, kind: 'LOST_TIME_ACCIDENT' } }),
      this.prisma.hsIncident.count({ where: { ...where, kind: { in: reportable } } }),
      this.prisma.hsIncident.aggregate({ where, _sum: { lostDays: true } }),
      this.prisma.hsIncident.aggregate({ where, _sum: { cost: true } }),
      this.prisma.hsIncident.count({ where: { ...where, kind: { in: ['NEAR_MISS', 'HAZARD'] } } }),
    ]);
    const lostDays = lost._sum.lostDays ?? 0;

    const [insDone, insPlanned, findings, actions, hzCritical, hzControlled] = await Promise.all([
      this.prisma.hsInspection.count({
        where: { tenantId, status: 'DONE', performedAt: { gte: from, lte: to } },
      }),
      this.prisma.hsInspection.count({
        where: { tenantId, status: { not: 'CANCELLED' }, plannedAt: { gte: from, lte: to } },
      }),
      this.prisma.hsInspectionFinding.findMany({
        where: { tenantId, createdAt: { gte: from, lte: to } },
        select: { closedAt: true },
      }),
      this.prisma.hsCorrectiveAction.findMany({
        where: {
          tenantId,
          dueAt: { gte: from, lte: to },
          status: { not: HsActionStatus.CANCELLED },
        },
        select: { status: true, completedAt: true, dueAt: true },
      }),
      this.prisma.hsHazard.count({
        where: {
          tenantId,
          assessment: { isActive: true },
          OR: [
            { residualLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] } },
            {
              residualLevel: null,
              inherentLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] },
            },
          ],
        },
      }),
      this.prisma.hsHazard.count({
        where: {
          tenantId,
          assessment: { isActive: true },
          measures: { some: { status: { not: HsActionStatus.CANCELLED } } },
          OR: [
            { residualLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] } },
            {
              residualLevel: null,
              inherentLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] },
            },
          ],
        },
      }),
    ]);
    const actionsDone = actions.filter(a => a.completedAt !== null);
    const [trainingK, examK, ppeK, accept, wellK] = await Promise.all([
      this.training.kpisForTenant(tenantId, null),
      this.exams.kpis(user),
      this.ppe.kpisForTenant(tenantId, null),
      this.policies.acceptanceRate(tenantId),
      this.wellbeing.kpisForTenant(tenantId),
    ]);

    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      hours,
      headcount,
      reactive: {
        accidentsTotal: accidents,
        lostTimeAccidents: lostTime,
        lostDays,
        frequencyRate: ratePerHours(lostTime, hours.value, cfg.frequencyRateBase),
        severityRate: ratePerHours(lostDays, hours.value, cfg.severityRateBase),
        incidenceRate:
          headcount === 0 ? null : Math.round((lostTime / headcount) * 1000 * 100) / 100,
        cost: (cost._sum.cost ?? new Prisma.Decimal(0)).toFixed(2),
      },
      preventive: {
        nearMisses: near,
        inspectionsDone: insDone,
        inspectionsPlanned: insPlanned,
        inspectionsCompletionPct: pct(insDone, insPlanned),
        findingsClosedPct: pct(findings.filter(f => f.closedAt !== null).length, findings.length),
        actionsOnTimePct: pct(
          actionsDone.filter(a => (a.completedAt as Date) <= a.dueAt).length,
          actions.length,
        ),
        trainingCompliancePct: trainingK.compliancePct,
        examCompliancePct: examK.complianceRatePct,
        ppeCompliancePct: ppeK.compliancePct,
        policyAcceptancePct: accept.ratePct,
        criticalRisksControlledPct: pct(hzControlled, hzCritical),
        wellbeingParticipationPct: wellK.participationPct,
      },
    };
  }

  /** Painel completo: valores + semáforo face às metas configuradas. */
  async dashboard(
    user: CurrentUserData,
    from: Date,
    to: Date,
    filter: { departmentId?: number; location?: string } = {},
  ) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const values = await this.compute(user, from, to, filter);
    const targets = (cfg.kpiTargets ?? {}) as Record<string, number>;
    const flat: Record<string, number | null> = {
      frequencyRate: values.reactive.frequencyRate,
      severityRate: values.reactive.severityRate,
      incidenceRate: values.reactive.incidenceRate,
      ...Object.fromEntries(
        Object.entries(values.preventive).map(([k, v]) => [k, typeof v === 'number' ? v : null]),
      ),
    };
    const lights: Record<string, Semaphore> = {};
    for (const [k, v] of Object.entries(flat)) {
      lights[k] = semaphore(v, targets[k], HIGHER_IS_BETTER.has(k));
    }
    await this.audit.log(user.id, 'READ', HS_AUDIT.KPI_SNAPSHOT, 'dashboard', {});
    return { ...values, targets, semaphore: lights };
  }

  /** Tendência mensal (últimos N meses) de acidentes, dias perdidos e quase-acidentes. */
  async trend(user: CurrentUserData, months = 12) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const now = new Date();
    const out: {
      period: string;
      lostTime: number;
      lostDays: number;
      nearMisses: number;
      frequencyRate: number | null;
    }[] = [];
    const headcount = await this.prisma.user.count({ where: { hrStatus: HrStatus.ACTIVE } });
    for (let i = months - 1; i >= 0; i--) {
      const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i + 1, 1));
      const range = { gte: start, lt: end };
      const [lostTime, lostDays, near] = await Promise.all([
        this.prisma.hsIncident.count({
          where: { tenantId, kind: 'LOST_TIME_ACCIDENT', occurredAt: range },
        }),
        this.prisma.hsIncident.aggregate({
          where: { tenantId, occurredAt: range },
          _sum: { lostDays: true },
        }),
        this.prisma.hsIncident.count({
          where: { tenantId, kind: { in: ['NEAR_MISS', 'HAZARD'] }, occurredAt: range },
        }),
      ]);
      const h = await this.hoursWorked(tenantId, start, new Date(end.getTime() - 1), headcount);
      out.push({
        period: start.toISOString().slice(0, 7),
        lostTime,
        lostDays: lostDays._sum.lostDays ?? 0,
        nearMisses: near,
        frequencyRate: ratePerHours(lostTime, h.value, cfg.frequencyRateBase),
      });
    }
    return out;
  }

  /** Quebras: por tipo, local, departamento, causa e parte do corpo. */
  async breakdown(user: CurrentUserData, from: Date, to: Date) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const where: Prisma.HsIncidentWhereInput = { tenantId, occurredAt: { gte: from, lte: to } };
    const [byKind, byLocation, byDept, byBody, causes, depts] = await Promise.all([
      this.prisma.hsIncident.groupBy({ by: ['kind'], where, _count: { _all: true } }),
      this.prisma.hsIncident.groupBy({ by: ['location'], where, _count: { _all: true } }),
      this.prisma.hsIncident.groupBy({ by: ['departmentId'], where, _count: { _all: true } }),
      this.prisma.hsIncident.groupBy({ by: ['bodyPart'], where, _count: { _all: true } }),
      this.prisma.hsRootCause.groupBy({
        by: ['factor'],
        where: { investigation: { incident: where } },
        _count: { _all: true },
      }),
      this.prisma.department.findMany({ select: { id: true, name: true } }),
    ]);
    const name = new Map(depts.map(d => [d.id, d.name]));
    return {
      byKind: byKind.map(r => ({ name: r.kind, count: r._count._all })),
      byLocation: byLocation.map(r => ({ name: r.location ?? 'Sem local', count: r._count._all })),
      byDepartment: byDept.map(r => ({
        name: r.departmentId ? (name.get(r.departmentId) ?? '—') : 'Sem departamento',
        count: r._count._all,
      })),
      byBodyPart: byBody.map(r => ({ name: r.bodyPart ?? 'Não indicado', count: r._count._all })),
      byCause: causes.map(r => ({ name: r.factor, count: r._count._all })),
    };
  }

  /** Pirâmide de segurança: graves → com baixa → sem baixa → quase-acidentes/perigos. */
  async pyramid(user: CurrentUserData, from: Date, to: Date) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const where: Prisma.HsIncidentWhereInput = { tenantId, occurredAt: { gte: from, lte: to } };
    const [serious, lostTime, noLost, near] = await Promise.all([
      this.prisma.hsIncident.count({
        where: {
          ...where,
          kind: { in: ['LOST_TIME_ACCIDENT', 'NO_LOST_TIME_ACCIDENT'] },
          severity: { in: ['HIGH', 'CRITICAL'] },
        },
      }),
      this.prisma.hsIncident.count({ where: { ...where, kind: 'LOST_TIME_ACCIDENT' } }),
      this.prisma.hsIncident.count({ where: { ...where, kind: 'NO_LOST_TIME_ACCIDENT' } }),
      this.prisma.hsIncident.count({ where: { ...where, kind: { in: ['NEAR_MISS', 'HAZARD'] } } }),
    ]);
    return [
      { level: 'Acidentes graves', count: serious },
      { level: 'Acidentes com baixa', count: lostTime },
      { level: 'Acidentes sem baixa', count: noLost },
      { level: 'Quase-acidentes e perigos', count: near },
    ];
  }

  // ─── Fecho mensal ──────────────────────────────────────────────────────────

  async snapshots(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsKpiSnapshot.findMany({
      where: { tenantId },
      orderBy: { period: 'desc' },
      take: 36,
    });
  }

  /** Fecha o mês (AAAA-MM) guardando os valores; um mês fechado não se reescreve. */
  async closeMonth(user: CurrentUserData, period: string) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
      throw new BadRequestException('Período inválido (AAAA-MM).');
    const tenantId = await this.settings.resolveTenantId();
    const existing = await this.prisma.hsKpiSnapshot.findUnique({
      where: { tenantId_period: { tenantId, period } },
    });
    if (existing) throw new ConflictException('Este mês já foi fechado.');
    const [y, m] = period.split('-').map(Number);
    const from = new Date(Date.UTC(y, m - 1, 1));
    const to = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
    const dash = await this.dashboard(user, from, to);
    const row = await this.prisma.hsKpiSnapshot.create({
      data: {
        tenantId,
        period,
        values: JSON.parse(JSON.stringify(dash)) as Prisma.InputJsonValue,
        closedById: user.id,
      },
    });
    await this.audit.log(user.id, 'CLOSE_MONTH', HS_AUDIT.KPI_SNAPSHOT, row.id, { period });
    await this.alertBreaches(tenantId, period, dash.semaphore, dash);
    return row;
  }

  /** Alerta (via Automação) quando um indicador ultrapassa a meta. Idempotente por período. */
  async alertBreaches(
    tenantId: string,
    period: string,
    lights: Record<string, Semaphore>,
    dash: {
      reactive: IndicatorValues['reactive'];
      preventive: IndicatorValues['preventive'];
      targets: Record<string, number>;
    },
  ): Promise<number> {
    const flat: Record<string, number | null> = {
      frequencyRate: dash.reactive.frequencyRate,
      severityRate: dash.reactive.severityRate,
      incidenceRate: dash.reactive.incidenceRate,
      ...Object.fromEntries(
        Object.entries(dash.preventive).map(([k, v]) => [k, typeof v === 'number' ? v : null]),
      ),
    };
    let n = 0;
    for (const [k, light] of Object.entries(lights)) {
      if (light !== 'RED') continue;
      try {
        await this.automation.triggerEvent({
          event: TriggerType.HS_KPI_BREACH,
          module: 'HEALTH_SAFETY',
          recordType: 'HsKpi',
          recordId: `${tenantId}:${period}:${k}`,
          eventId: `hs.kpi.${period}.${k}`,
          payload: { indicator: k, value: flat[k], target: dash.targets[k], period },
        });
        n++;
      } catch (e) {
        this.logger.warn({
          action: 'HS_KPI_BREACH',
          indicator: k,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Alerta de indicador não emitido',
        });
      }
    }
    return n;
  }

  // ─── Exportações ───────────────────────────────────────────────────────────

  private rows(d: IndicatorValues): { indicador: string; valor: string }[] {
    const v = (x: number | string | null) => (x === null ? '' : String(x));
    return [
      { indicador: 'Horas trabalhadas', valor: `${d.hours.value} (${d.hours.source})` },
      { indicador: 'Acidentes com baixa', valor: v(d.reactive.lostTimeAccidents) },
      { indicador: 'Dias perdidos', valor: v(d.reactive.lostDays) },
      { indicador: 'Taxa de frequência', valor: v(d.reactive.frequencyRate) },
      { indicador: 'Taxa de gravidade', valor: v(d.reactive.severityRate) },
      { indicador: 'Índice de incidência', valor: v(d.reactive.incidenceRate) },
      { indicador: 'Custo de acidentes', valor: d.reactive.cost },
      { indicador: 'Quase-acidentes e perigos', valor: v(d.preventive.nearMisses) },
      {
        indicador: 'Inspeções realizadas',
        valor: `${d.preventive.inspectionsDone}/${d.preventive.inspectionsPlanned}`,
      },
      { indicador: 'Ações concluídas no prazo (%)', valor: v(d.preventive.actionsOnTimePct) },
      { indicador: 'Conformidade de formação (%)', valor: v(d.preventive.trainingCompliancePct) },
      { indicador: 'Conformidade de exames (%)', valor: v(d.preventive.examCompliancePct) },
      { indicador: 'Conformidade de EPI (%)', valor: v(d.preventive.ppeCompliancePct) },
      {
        indicador: 'Riscos críticos com controlo (%)',
        valor: v(d.preventive.criticalRisksControlledPct),
      },
    ];
  }

  async exportCsv(user: CurrentUserData, from: Date, to: Date): Promise<string> {
    const d = await this.dashboard(user, from, to);
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.KPI_SNAPSHOT, 'csv', {});
    return [['Indicador', 'Valor'], ...this.rows(d).map(r => [r.indicador, r.valor])]
      .map(l => l.map(csvCell).join(','))
      .join('\n');
  }

  async exportXlsx(user: CurrentUserData, from: Date, to: Date): Promise<Buffer> {
    const d = await this.dashboard(user, from, to);
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.KPI_SNAPSHOT, 'xlsx', {});
    return buildXlsxBuffer(this.rows(d), ['indicador', 'valor'], 'Indicadores SST');
  }

  /** Relatório anual de SST para a direção e autoridades (PDF). Só agregados, sem dados clínicos. */
  async annualReportPdf(user: CurrentUserData, year: number): Promise<Buffer> {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    if (year < 2000 || year > 2100) throw new BadRequestException('Ano inválido.');
    const from = new Date(Date.UTC(year, 0, 1));
    const to = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
    const [d, b] = await Promise.all([
      this.dashboard(user, from, to),
      this.breakdown(user, from, to),
    ]);
    const list = (xs: { name: string; count: number }[]) =>
      xs.length === 0 ? 'Sem registos.' : xs.map(x => `${x.name}: ${x.count}`).join('\n');
    const body = [
      '## Indicadores',
      this.rows(d)
        .map(r => `${r.indicador}: ${r.valor}`)
        .join('\n'),
      '## Acidentes por tipo',
      list(b.byKind),
      '## Acidentes por local',
      list(b.byLocation),
      '## Acidentes por departamento',
      list(b.byDepartment),
      '## Causas (fatores)',
      list(b.byCause),
    ].join('\n\n');
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.KPI_SNAPSHOT, 'annual-report', { year });
    return this.pdf.generateLabourDocumentPdf({
      title: `Relatório anual de Saúde e Segurança ${year}`,
      reference: `SST-${year}`,
      body,
    });
  }
}
