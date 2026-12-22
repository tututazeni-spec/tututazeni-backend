// src/ai-hr/workforce-analytics/workforce.service.ts
// 16.7 AI Workforce Analytics. As séries, previsões, intervalos, cenários, anomalias e fiabilidade
// são calculados pelo servidor (workforce-logic.ts, determinístico); a IA só redige a explicação
// em linguagem natural e propõe pressupostos a rever, com fallback por regras. Só agregado, com
// número mínimo de pessoas por grupo; nenhuma previsão individual.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { AiDataClass, PayrollRunStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AiGatewayService, aiFailed } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { AiSuggestionsService } from '../core/ai-suggestions.service';
import { JsonSchema } from '../core/ai-output';
import { AI_ADMIN_ROLES, AI_AUDIT_ROLES } from '../core/ai-hr.constants';
import { AnalyzeWorkforceDto, WorkforceHistoryQueryDto } from './workforce.dto';
import {
  WORKFORCE_DISCLAIMER,
  WORKFORCE_FEATURE,
  WORKFORCE_KIND,
  WORKFORCE_LIMITS,
  WORKFORCE_PROMPT_KEY,
  WORKFORCE_PROMPT_SEED,
} from './workforce.constants';
import {
  Anomaly,
  Forecast,
  ForecastCheck,
  GroupDelta,
  MetricKey,
  SeriesPoint,
  accuracyFrom,
  addMonths,
  buildForecast,
  compareForecast,
  detectAnomalies,
  explainByRules,
  lastMonths,
  monthEnd,
  monthStart,
  reliabilityLabel,
  round,
  topContributors,
} from './workforce-logic';

const AUDIT_ENTITY = 'AiWorkforceAnalytics';
const VIEW_ROLES: readonly string[] = [...AI_AUDIT_ROLES, Role.DIRECTOR];
const GENERATE_ROLES: readonly string[] = AI_ADMIN_ROLES;

interface MetricDef {
  key: MetricKey;
  label: string;
  unit: string;
}
const METRICS: readonly MetricDef[] = [
  { key: 'HEADCOUNT', label: 'Efectivo (headcount)', unit: '' },
  { key: 'TURNOVER', label: 'Rotatividade mensal', unit: '%' },
  { key: 'EXITS', label: 'Saídas (necessidade de reposição)', unit: '' },
  { key: 'ABSENTEEISM', label: 'Absentismo', unit: '%' },
  { key: 'OVERTIME', label: 'Horas extra', unit: ' h' },
  { key: 'PAYROLL_COST', label: 'Custo de pessoal', unit: '' },
];

const EXPLAIN_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 1500 },
    drivers: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 250 } },
    assumptionsToReview: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 250 } },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

interface ExplainOut {
  summary?: string;
  drivers?: string[];
  assumptionsToReview?: string[];
  confidence?: number;
}

export interface MetricResult {
  key: MetricKey;
  label: string;
  unit: string;
  available: boolean;
  reason?: string;
  forecast: Forecast | null;
  anomalies: Anomaly[];
  contributors: { month: string; groups: GroupDelta[]; suppressed: number }[];
  reliability: 'ALTA' | 'MEDIA' | 'BAIXA' | null;
  explanation: string;
}

export interface PlanningComparison {
  plannedHeadcount: number;
  currentHeadcount: number;
  /** Planeado − efectivo actual: positivo = lugares por preencher. */
  gap: number;
  months: { month: string; forecast: number; gap: number }[];
}

export interface WorkforcePayload {
  scopeKey: string;
  scopeLabel: string;
  horizon: number;
  minGroupSize: number;
  suppressed: boolean;
  metrics: MetricResult[];
  influences: { code: string; text: string }[];
  checks: ForecastCheck[];
  /** Previsão de efectivo × lugares planeados nos cargos (Position.headcountPlanned). */
  planning: PlanningComparison | null;
  accuracy: number | null;
  explanation: {
    source: 'AI' | 'RULES';
    summary: string;
    drivers: string[];
    assumptionsToReview: string[];
  };
  generatedAt: string;
}

interface UserRow {
  hireDate: Date | null;
  createdAt: Date;
  exitDate: Date | null;
  departmentId: number | null;
}

@Injectable()
export class WorkforceAnalyticsService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly audit: AuditService,
  ) {}

  private role(user: CurrentUserData): string {
    return user.role?.name ?? '';
  }

  private assertCanView(user: CurrentUserData): void {
    if (!VIEW_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não tem acesso à análise da força de trabalho.');
    }
  }

  private assertCanGenerate(user: CurrentUserData): void {
    if (!GENERATE_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não pode gerar previsões da força de trabalho.');
    }
  }

  private async blocked(tenantId: string): Promise<string | null> {
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(WORKFORCE_FEATURE, tenantId),
    ]);
    if (s.killSwitch) return 'A IA está desactivada pelo administrador.';
    if (!feat.enabled) return 'Esta funcionalidade de IA não está activa.';
    return null;
  }

  // ── Dados de origem (agregados) ────────────────────────────────────────────
  private async loadUsers(departmentId?: number): Promise<UserRow[]> {
    return this.prisma.user.findMany({
      where: departmentId ? { departmentId } : {},
      select: { hireDate: true, createdAt: true, exitDate: true, departmentId: true },
      take: WORKFORCE_LIMITS.maxUsers,
    });
  }

  private startOf(u: UserRow): Date {
    return u.hireDate ?? u.createdAt;
  }

  private headcountAt(users: UserRow[], at: Date): number {
    return users.filter(u => this.startOf(u) <= at && (!u.exitDate || u.exitDate > at)).length;
  }

  private exitsIn(users: UserRow[], key: string): number {
    const a = monthStart(key);
    const b = monthEnd(key);
    return users.filter(u => u.exitDate && u.exitDate >= a && u.exitDate <= b).length;
  }

  private async attendanceMonthly(
    from: Date,
    to: Date,
    departmentId?: number,
  ): Promise<Map<string, { absent: number; total: number; overtimeMin: number }>> {
    const dept = departmentId
      ? Prisma.sql`AND a."userId" IN (SELECT "id" FROM "User" WHERE "departmentId" = ${departmentId})`
      : Prisma.empty;
    const rows = await this.prisma.$queryRaw<
      { m: string; absent: bigint; total: bigint; ot: bigint | null }[]
    >(Prisma.sql`
      SELECT to_char(a."date", 'YYYY-MM') AS m,
             COUNT(*) FILTER (WHERE a."status"::text = 'ABSENT') AS absent,
             COUNT(*) FILTER (WHERE a."status"::text IN ('PRESENT','LATE','PARTIAL','REMOTE','ABSENT')) AS total,
             SUM(COALESCE(a."overtimeMinutes", 0)) AS ot
      FROM "attendance_records" a
      WHERE a."date" >= ${from} AND a."date" <= ${to} ${dept}
      GROUP BY 1`);
    return new Map(
      rows.map(r => [
        r.m,
        { absent: Number(r.absent), total: Number(r.total), overtimeMin: Number(r.ot ?? 0) },
      ]),
    );
  }

  private async payrollMonthly(): Promise<Map<string, number>> {
    const runs = await this.prisma.payrollRun.findMany({
      where: { status: { in: [PayrollRunStatus.APPROVED, PayrollRunStatus.PUBLISHED] } },
      select: { period: true, totalEmployerCost: true, totalGross: true },
      take: 200,
    });
    const out = new Map<string, number>();
    for (const r of runs) {
      const key = /^\d{4}-\d{2}/.test(r.period) ? r.period.slice(0, 7) : null;
      const v = r.totalEmployerCost ?? r.totalGross;
      if (key && v) out.set(key, (out.get(key) ?? 0) + v);
    }
    return out;
  }

  /** Variação por departamento entre dois meses, para explicar uma anomalia. */
  private async deptDeltas(
    key: MetricKey,
    month: string,
    users: UserRow[],
    depts: Map<number, string>,
  ): Promise<GroupDelta[]> {
    const prev = addMonths(month, -1);
    const groups: GroupDelta[] = [];
    for (const [id, name] of depts) {
      const members = users.filter(u => u.departmentId === id);
      const headcount = this.headcountAt(members, monthEnd(month));
      let current = 0;
      let previous = 0;
      if (key === 'EXITS' || key === 'TURNOVER') {
        current = this.exitsIn(members, month);
        previous = this.exitsIn(members, prev);
      } else if (key === 'HEADCOUNT') {
        current = headcount;
        previous = this.headcountAt(members, monthEnd(prev));
      } else if (key === 'ABSENTEEISM' || key === 'OVERTIME') {
        const [c, p] = await Promise.all([
          this.attendanceMonthly(monthStart(month), monthEnd(month), id),
          this.attendanceMonthly(monthStart(prev), monthEnd(prev), id),
        ]);
        const val = (
          m: Map<string, { absent: number; total: number; overtimeMin: number }>,
          k: string,
        ) => {
          const r = m.get(k);
          if (!r) return 0;
          return key === 'ABSENTEEISM'
            ? r.total
              ? (r.absent / r.total) * 100
              : 0
            : r.overtimeMin / 60;
        };
        current = round(val(c, month));
        previous = round(val(p, prev));
      } else continue;
      groups.push({
        groupKey: String(id),
        label: name,
        headcount,
        current,
        previous,
        delta: round(current - previous),
      });
    }
    return groups;
  }

  // ── Séries ─────────────────────────────────────────────────────────────────
  private async buildSeries(
    months: string[],
    users: UserRow[],
    departmentId?: number,
  ): Promise<Map<MetricKey, SeriesPoint[]>> {
    const att = await this.attendanceMonthly(
      monthStart(months[0]),
      monthEnd(months[months.length - 1]),
      departmentId,
    );
    const payroll = departmentId ? new Map<string, number>() : await this.payrollMonthly();
    const out = new Map<MetricKey, SeriesPoint[]>();
    const headcount = months.map(m => ({ month: m, value: this.headcountAt(users, monthEnd(m)) }));
    out.set('HEADCOUNT', headcount);
    out.set(
      'EXITS',
      months.map(m => ({ month: m, value: this.exitsIn(users, m) })),
    );
    out.set(
      'TURNOVER',
      months.map((m, i) => {
        const avg = (headcount[i].value + (headcount[i - 1]?.value ?? headcount[i].value)) / 2;
        return { month: m, value: avg > 0 ? round((this.exitsIn(users, m) / avg) * 100) : 0 };
      }),
    );
    const attMonths = months.filter(m => att.has(m));
    out.set(
      'ABSENTEEISM',
      attMonths.map(m => {
        const r = att.get(m) as { absent: number; total: number };
        return { month: m, value: r.total ? round((r.absent / r.total) * 100) : 0 };
      }),
    );
    out.set(
      'OVERTIME',
      attMonths.map(m => ({ month: m, value: round((att.get(m)?.overtimeMin ?? 0) / 60) })),
    );
    out.set(
      'PAYROLL_COST',
      months
        .filter(m => payroll.has(m))
        .map(m => ({ month: m, value: round(payroll.get(m) as number) })),
    );
    return out;
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, WORKFORCE_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(WORKFORCE_FEATURE, tenantId),
    ]);
    const canView = VIEW_ROLES.includes(this.role(user));
    const since = new Date(Date.now() - 90 * 86_400_000);
    const latest = canView
      ? await this.prisma.aiSuggestion.findFirst({
          where: { tenantId, feature: WORKFORCE_FEATURE, kind: WORKFORCE_KIND },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const analyses = canView
      ? await this.prisma.aiSuggestion.count({
          where: {
            tenantId,
            feature: WORKFORCE_FEATURE,
            kind: WORKFORCE_KIND,
            createdAt: { gt: since },
          },
        })
      : 0;
    const p = latest?.payload as unknown as WorkforcePayload | undefined;
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canView,
      canGenerate: GENERATE_ROLES.includes(this.role(user)),
      minGroupSize: s.minGroupSize,
      disclaimer: WORKFORCE_DISCLAIMER,
      kpis: {
        analyses,
        accuracy: p?.accuracy ?? null,
        anomalies: p ? p.metrics.reduce((n, m) => n + m.anomalies.length, 0) : 0,
        planGap: p?.planning?.gap ?? null,
        lastGeneratedAt: p?.generatedAt ?? null,
      },
    };
  }

  // ── Análise ────────────────────────────────────────────────────────────────
  async analyze(user: CurrentUserData, dto: AnalyzeWorkforceDto) {
    this.assertCanGenerate(user);
    const tenantId = await this.settings.resolveTenantId();
    const block = await this.blocked(tenantId);
    if (block) return { ok: false as const, status: 'BLOCKED' as const, message: block };
    const s = await this.settings.get(tenantId);
    const horizon = Math.min(
      dto.horizon ?? WORKFORCE_LIMITS.defaultHorizon,
      WORKFORCE_LIMITS.maxHorizon,
    );
    const scopeKey = `${dto.departmentId ? `dept:${dto.departmentId}` : 'org'}|h${horizon}`;

    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: WORKFORCE_FEATURE,
          kind: WORKFORCE_KIND,
          createdAt: { gt: new Date(Date.now() - WORKFORCE_LIMITS.reuseHours * 3_600_000) },
          payload: { path: ['scopeKey'], equals: scopeKey },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        return {
          ok: true as const,
          reused: true,
          suggestionId: recent.id,
          payload: recent.payload as unknown as WorkforcePayload,
          disclaimer: WORKFORCE_DISCLAIMER,
        };
      }
    }

    const users = await this.loadUsers(dto.departmentId);
    const now = new Date();
    let scopeLabel = 'Toda a organização';
    if (dto.departmentId) {
      const d = await this.prisma.department.findUnique({
        where: { id: dto.departmentId },
        select: { name: true },
      });
      scopeLabel = d?.name ?? `Departamento ${dto.departmentId}`;
      const current = this.headcountAt(users, now);
      if (current < s.minGroupSize) {
        const payload = this.suppressedPayload(scopeKey, scopeLabel, horizon, s.minGroupSize);
        return { ok: true as const, reused: false, payload, disclaimer: WORKFORCE_DISCLAIMER };
      }
    }

    const months = lastMonths(now, WORKFORCE_LIMITS.historyMonths);
    const series = await this.buildSeries(months, users, dto.departmentId);

    const depts = new Map<number, string>();
    if (!dto.departmentId) {
      const rows = await this.prisma.department.findMany({
        select: { id: true, name: true },
        take: 500,
      });
      rows.forEach(d => depts.set(d.id, d.name));
    }

    const metrics: MetricResult[] = [];
    for (const def of METRICS) {
      const pts = series.get(def.key) ?? [];
      if (pts.length === 0) {
        metrics.push({
          ...def,
          available: false,
          reason:
            def.key === 'PAYROLL_COST' && dto.departmentId
              ? 'O custo de pessoal só existe para a organização inteira.'
              : 'Sem dados históricos para esta métrica.',
          forecast: null,
          anomalies: [],
          contributors: [],
          reliability: null,
          explanation: '',
        });
        continue;
      }
      const forecast = buildForecast(pts, def.key, horizon);
      const anomalies = forecast.insufficient
        ? []
        : detectAnomalies(pts, WORKFORCE_LIMITS.anomalyThreshold);
      const contributors: MetricResult['contributors'] = [];
      if (!dto.departmentId) {
        for (const a of anomalies.slice(0, 2)) {
          const groups = await this.deptDeltas(def.key, a.month, users, depts);
          const top = topContributors(groups, s.minGroupSize);
          contributors.push({
            month: a.month,
            groups: top.contributors,
            suppressed: top.suppressed,
          });
        }
      }
      metrics.push({
        ...def,
        available: true,
        forecast,
        anomalies,
        contributors,
        reliability: forecast.insufficient ? null : reliabilityLabel(forecast.backtest.reliability),
        explanation: explainByRules(def.label, def.unit, forecast, anomalies, forecast.seasonal),
      });
    }

    const checks = await this.previousChecks(tenantId, series);
    const planning = await this.planning(metrics, dto.departmentId);
    const influences = this.influences(metrics);
    const explanation = await this.explain(user, metrics, influences, scopeLabel);
    const payload: WorkforcePayload = {
      scopeKey,
      scopeLabel,
      horizon,
      minGroupSize: s.minGroupSize,
      suppressed: false,
      metrics,
      influences,
      checks,
      planning,
      accuracy: accuracyFrom(checks),
      explanation,
      generatedAt: new Date().toISOString(),
    };

    const row = await this.suggestions.create({
      feature: WORKFORCE_FEATURE,
      kind: WORKFORCE_KIND,
      title: `Previsões da força de trabalho: ${scopeLabel}`,
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale:
        'Séries mensais agregadas do histórico da empresa, com tendência, sazonalidade (se houver 24+ meses) e intervalos; fiabilidade medida por previsão retroactiva. Não há previsões individuais.',
      confidence: 0.7,
      dataCategories: ['workforce_aggregates'],
      limitations: WORKFORCE_DISCLAIMER,
      createdById: user.id,
      targetType: 'workforce_forecast',
      targetId: scopeKey,
    });
    for (const m of metrics) {
      if (!m.forecast || m.forecast.insufficient) continue;
      await this.prisma.aiForecast.create({
        data: {
          tenantId,
          metric: m.key,
          horizon,
          baseline: m.forecast.baseline as unknown as Prisma.InputJsonValue,
          optimistic: m.forecast.optimistic as unknown as Prisma.InputJsonValue,
          pessimistic: m.forecast.pessimistic as unknown as Prisma.InputJsonValue,
          reliability: m.forecast.backtest.reliability,
          explanation: m.explanation.slice(0, 2000),
          createdById: user.id,
        },
      });
    }
    await this.audit.logEntity(user.id, 'ANALYZE', AUDIT_ENTITY, row.id, {
      scopeKey,
      horizon,
      metrics: metrics.filter(m => m.available).map(m => m.key),
      anomalies: metrics.reduce((n, m) => n + m.anomalies.length, 0),
    });
    return {
      ok: true as const,
      reused: false,
      suggestionId: row.id,
      payload,
      disclaimer: WORKFORCE_DISCLAIMER,
    };
  }

  private suppressedPayload(
    scopeKey: string,
    scopeLabel: string,
    horizon: number,
    min: number,
  ): WorkforcePayload {
    return {
      scopeKey,
      scopeLabel,
      horizon,
      minGroupSize: min,
      suppressed: true,
      metrics: [],
      influences: [],
      checks: [],
      planning: null,
      accuracy: null,
      explanation: {
        source: 'RULES',
        summary: `Este grupo tem menos de ${min} pessoas: os números não são mostrados para proteger a privacidade.`,
        drivers: [],
        assumptionsToReview: [],
      },
      generatedAt: new Date().toISOString(),
    };
  }

  /** Previsões antigas cujos meses já têm valor realizado → previsto × real. */
  private async previousChecks(
    tenantId: string,
    series: Map<MetricKey, SeriesPoint[]>,
  ): Promise<ForecastCheck[]> {
    const old = await this.prisma.aiForecast.findMany({
      where: { tenantId, createdAt: { lt: new Date(Date.now() - 20 * 86_400_000) } },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    const seen = new Set<string>();
    const out: ForecastCheck[] = [];
    for (const f of old) {
      const key = f.metric as MetricKey;
      if (seen.has(key)) continue;
      seen.add(key);
      const pts = series.get(key);
      if (!pts) continue;
      const actual = new Map(pts.map(p => [p.month, p.value]));
      out.push(...compareForecast(key, f.baseline as unknown as Forecast['baseline'], actual));
    }
    return out;
  }

  /** Compara o efectivo previsto com os lugares planeados (cargos activos). */
  private async planning(
    metrics: MetricResult[],
    departmentId?: number,
  ): Promise<PlanningComparison | null> {
    const hc = metrics.find(m => m.key === 'HEADCOUNT');
    if (!hc?.forecast || hc.forecast.insufficient) return null;
    const agg = await this.prisma.position.aggregate({
      _sum: { headcountPlanned: true },
      where: { active: true, ...(departmentId ? { departmentId } : {}) },
    });
    const planned = agg._sum.headcountPlanned ?? 0;
    if (planned <= 0) return null;
    const current = hc.forecast.history[hc.forecast.history.length - 1].value;
    return {
      plannedHeadcount: planned,
      currentHeadcount: current,
      gap: round(planned - current, 0),
      months: hc.forecast.baseline.map(p => ({
        month: p.month,
        forecast: p.value,
        gap: round(planned - p.value, 0),
      })),
    };
  }

  /** Departamentos com pessoas suficientes para análise própria (os pequenos nunca aparecem). */
  async departments(user: CurrentUserData) {
    this.assertCanGenerate(user);
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const rows = await this.prisma.user.groupBy({
      by: ['departmentId'],
      where: { active: true, departmentId: { not: null } },
      _count: { _all: true },
    });
    const eligible = rows.filter(r => r._count._all >= s.minGroupSize);
    const depts = await this.prisma.department.findMany({
      where: { id: { in: eligible.map(r => r.departmentId as number) } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 500,
    });
    return { items: depts, minGroupSize: s.minGroupSize };
  }

  private influences(metrics: MetricResult[]): { code: string; text: string }[] {
    const out: { code: string; text: string }[] = [];
    if (metrics.some(m => m.forecast?.seasonal)) {
      out.push({
        code: 'SEASONALITY',
        text: 'Há um padrão sazonal nos últimos anos, já incluído na previsão.',
      });
    }
    const anomalous = metrics.filter(m => m.anomalies.length > 0);
    if (anomalous.length) {
      out.push({
        code: 'EVENTS',
        text: `Meses fora do padrão em ${anomalous.map(m => m.label.toLowerCase()).join(', ')}: confirme se houve eventos ou mudanças que os expliquem.`,
      });
    }
    return out;
  }

  private async explain(
    user: CurrentUserData,
    metrics: MetricResult[],
    influences: { code: string; text: string }[],
    scopeLabel: string,
  ): Promise<WorkforcePayload['explanation']> {
    const byRules = {
      source: 'RULES' as const,
      summary: metrics
        .filter(m => m.available)
        .map(m => m.explanation)
        .join(' '),
      drivers: influences.map(i => i.text),
      assumptionsToReview: [
        'Confirme se há contratações, saídas ou reestruturações já decididas que a tendência histórica não conhece.',
        'Reveja os cenários optimista e pessimista antes de os usar no planeamento.',
      ],
    };
    const usable = metrics.filter(m => m.available && m.forecast && !m.forecast.insufficient);
    if (usable.length === 0) return byRules;
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    const compact = usable.map(m => ({
      metrica: m.label,
      ultimo: m.forecast?.history[m.forecast.history.length - 1],
      previsto: m.forecast?.baseline.map(p => ({
        mes: p.month,
        valor: p.value,
        min: p.low,
        max: p.high,
      })),
      anomalias: m.anomalies,
      fiabilidade: m.reliability,
    }));
    const out = await this.gateway.run<ExplainOut>({
      user,
      feature: WORKFORCE_FEATURE,
      purpose: 'Explicar previsões agregadas da força de trabalho',
      promptKey: WORKFORCE_PROMPT_KEY,
      vars: { previsoes: JSON.stringify({ ambito: scopeLabel, metricas: compact }) },
      dataClass: AiDataClass.AGGREGATED,
      dataCategories: ['workforce_aggregates'],
      schema: EXPLAIN_SCHEMA,
      maxTokens: 1200,
      temperature: 0.2,
    });
    if (aiFailed(out)) return byRules;
    const clean = (l: unknown) =>
      (Array.isArray(l) ? l : [])
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 6);
    const summary = typeof out.data.summary === 'string' ? out.data.summary.trim() : '';
    if (!summary) return byRules;
    return {
      source: 'AI',
      summary,
      drivers: clean(out.data.drivers),
      assumptionsToReview: clean(out.data.assumptionsToReview).length
        ? clean(out.data.assumptionsToReview)
        : byRules.assumptionsToReview,
    };
  }

  async latest(user: CurrentUserData) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: WORKFORCE_FEATURE, kind: WORKFORCE_KIND },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null, disclaimer: WORKFORCE_DISCLAIMER };
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, row.id, {});
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: row.payload as unknown as WorkforcePayload,
      },
      disclaimer: WORKFORCE_DISCLAIMER,
    };
  }

  async history(user: CurrentUserData, q: WorkforceHistoryQueryDto) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiSuggestion.findMany({
      where: { tenantId, feature: WORKFORCE_FEATURE, kind: WORKFORCE_KIND },
      orderBy: { createdAt: 'desc' },
      take: Math.min(q.limit ?? WORKFORCE_LIMITS.historyMax, 50),
      select: { id: true, title: true, createdAt: true, status: true },
    });
    return { items: rows, disclaimer: WORKFORCE_DISCLAIMER };
  }

  /** Para a camada de BI (14): a última previsão base por métrica, a mesma fonte da aba. */
  async metrics(user: CurrentUserData) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiForecast.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      take: 60,
    });
    const seen = new Set<string>();
    const items: { metric: string; generatedAt: Date; reliability: number; baseline: unknown }[] =
      [];
    for (const r of rows) {
      if (seen.has(r.metric)) continue;
      seen.add(r.metric);
      items.push({
        metric: r.metric,
        generatedAt: r.createdAt,
        reliability: r.reliability,
        baseline: r.baseline,
      });
    }
    return { items, disclaimer: WORKFORCE_DISCLAIMER };
  }
}
