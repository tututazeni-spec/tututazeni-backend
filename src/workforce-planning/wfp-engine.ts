// src/workforce-planning/wfp-engine.ts
// Motor de cálculo do módulo 12 — funções PURAS e determinísticas (sem Prisma, sem relógio, sem
// aleatoriedade). Todos os pressupostos entram por parâmetro: nenhuma taxa, encargo ou regra fiscal
// está fixa aqui (documento, 0.3 pontos 5 e 7). Valores monetários em `Decimal`.
import { Prisma } from '@prisma/client';

const D = (v: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(v);
const ZERO = D(0);

// ─── Períodos ────────────────────────────────────────────────────────────

export type Periodicity = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';

export function periodsPerYear(p: Periodicity): number {
  return p === 'MONTHLY' ? 12 : p === 'QUARTERLY' ? 4 : 1;
}

export function horizonYears(h: 'ANNUAL' | 'THREE_YEARS' | 'FIVE_YEARS'): number {
  return h === 'ANNUAL' ? 1 : h === 'THREE_YEARS' ? 3 : 5;
}

/** Chaves de período: "2027-03" (mensal), "2027-Q1" (trimestral), "2027" (anual). */
export function buildPeriodKeys(
  startYear: number,
  years: number,
  periodicity: Periodicity,
): string[] {
  const out: string[] = [];
  for (let y = startYear; y < startYear + years; y++) {
    if (periodicity === 'ANNUAL') out.push(String(y));
    else if (periodicity === 'QUARTERLY') for (let q = 1; q <= 4; q++) out.push(`${y}-Q${q}`);
    else for (let m = 1; m <= 12; m++) out.push(`${y}-${String(m).padStart(2, '0')}`);
  }
  return out;
}

/** Primeiro mês (1-12) coberto por uma chave de período. */
export function periodStartMonth(key: string): number {
  const q = /-Q(\d)$/.exec(key);
  if (q) return (Number(q[1]) - 1) * 3 + 1;
  const m = /-(\d{2})$/.exec(key);
  return m ? Number(m[1]) : 1;
}

/** Último mês (AAAA-MM) coberto por uma chave de período — liga previsto a snapshots. */
export function periodEndMonthKey(key: string): string {
  const y = key.slice(0, 4);
  const q = /-Q(\d)$/.exec(key);
  if (q) return `${y}-${String(Number(q[1]) * 3).padStart(2, '0')}`;
  if (/-\d{2}$/.test(key)) return key;
  return `${y}-12`;
}

export function periodYear(key: string): number {
  return Number(key.slice(0, 4));
}

// ─── Previsão de efetivos (12.1) ─────────────────────────────────────────

export interface ForecastFactors {
  /** Crescimento anual do negócio (%). */
  growthPct?: number;
  /** Rotatividade anual esperada (%). */
  turnoverPct?: number;
  /** Reformas esperadas ao longo do horizonte (nº de pessoas). */
  retirements?: number;
  /** Absentismo (%): cobertura adicional necessária. */
  absenteeismPct?: number;
  /** Novas unidades/projetos: acréscimo de pessoas num período. */
  newUnits?: { period: string; headcount: number }[];
  /** Internalização (+) / externalização (−) de pessoas num período. */
  sourcing?: { period: string; headcount: number }[];
  /** Fator sazonal por mês (1–12), 1 = neutro. Aplicado à variação de crescimento. */
  seasonality?: number[];
}

export interface RatioConfig {
  /** Volume atual (receita, atendimentos…) por período-base. */
  currentVolume: number;
  /** Crescimento anual do volume (%). */
  volumeGrowthPct: number;
  /** Rácio: unidades de volume por colaborador. */
  volumePerEmployee: number;
}

export interface ForecastInput {
  currentHeadcount: number;
  periodKeys: string[];
  periodicity: Periodicity;
  method: 'MANUAL' | 'RATIO' | 'TREND' | 'COMBINED';
  factors?: ForecastFactors;
  ratio?: RatioConfig;
  /** Série histórica (mais antigo → mais recente) de headcount por período. */
  history?: number[];
  /** Valores definidos manualmente (período → headcount) — método MANUAL. */
  manual?: Record<string, number>;
}

export interface ForecastPoint {
  period: string;
  planned: number;
  hires: number;
  exits: number;
  net: number;
}

/** Regressão linear simples sobre a série; devolve [declive, ordenada na origem]. */
export function linearTrend(series: number[]): { slope: number; intercept: number } {
  const n = series.length;
  if (n < 2) return { slope: 0, intercept: n === 1 ? series[0] : 0 };
  const mx = (n - 1) / 2;
  const my = series.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  series.forEach((y, x) => {
    num += (x - mx) * (y - my);
    den += (x - mx) ** 2;
  });
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: my - slope * mx };
}

function factorForecast(inp: ForecastInput): ForecastPoint[] {
  const f = inp.factors ?? {};
  const ppy = periodsPerYear(inp.periodicity);
  const n = inp.periodKeys.length;
  const retirementPerPeriod = (f.retirements ?? 0) / Math.max(1, n);
  let h = inp.currentHeadcount;
  const out: ForecastPoint[] = [];
  // Rotatividade e reformas geram saídas que se repõem (substituição); crescimento é líquido.
  for (const period of inp.periodKeys) {
    const season = f.seasonality?.[periodStartMonth(period) - 1] ?? 1;
    const growth = ((h * (f.growthPct ?? 0)) / 100 / ppy) * season;
    const exits = (h * (f.turnoverPct ?? 0)) / 100 / ppy + retirementPerPeriod;
    const extra =
      (f.newUnits ?? []).filter(u => u.period === period).reduce((s, u) => s + u.headcount, 0) +
      (f.sourcing ?? []).filter(u => u.period === period).reduce((s, u) => s + u.headcount, 0);
    const absenceCover = (h * (f.absenteeismPct ?? 0)) / 100 / ppy / 4; // reforço gradual
    const netGrowth = growth + extra + absenceCover;
    const next = Math.max(0, Math.round(h + netGrowth));
    const exitsR = Math.round(exits);
    const net = next - Math.round(h);
    // Entradas = variação líquida + saídas repostas (nunca negativas).
    const hires = Math.max(0, net + exitsR);
    out.push({ period, planned: next, hires, exits: exitsR, net });
    h = next;
  }
  return out;
}

function ratioForecast(inp: ForecastInput): ForecastPoint[] | null {
  const r = inp.ratio;
  if (!r || r.volumePerEmployee <= 0) return null;
  const ppy = periodsPerYear(inp.periodicity);
  const perPeriodGrowth = (1 + r.volumeGrowthPct / 100) ** (1 / ppy);
  let volume = r.currentVolume;
  let prev = inp.currentHeadcount;
  return inp.periodKeys.map(period => {
    volume *= perPeriodGrowth;
    const planned = Math.max(0, Math.round(volume / r.volumePerEmployee));
    const net = planned - prev;
    prev = planned;
    return { period, planned, hires: Math.max(0, net), exits: Math.max(0, -net), net };
  });
}

function trendForecast(inp: ForecastInput): ForecastPoint[] | null {
  const h = inp.history ?? [];
  if (h.length < 3) return null;
  const { slope, intercept } = linearTrend(h);
  let prev = inp.currentHeadcount;
  return inp.periodKeys.map((period, i) => {
    const planned = Math.max(0, Math.round(intercept + slope * (h.length + i)));
    const net = planned - prev;
    prev = planned;
    return { period, planned, hires: Math.max(0, net), exits: Math.max(0, -net), net };
  });
}

/**
 * Previsão por período. MANUAL usa os valores do planeador; RATIO/TREND/factores calculam;
 * COMBINED faz a média dos métodos com dados suficientes (factores contam sempre).
 */
export function forecastHeadcount(inp: ForecastInput): ForecastPoint[] {
  if (inp.method === 'MANUAL') {
    let prev = inp.currentHeadcount;
    return inp.periodKeys.map(period => {
      const planned = Math.max(0, Math.round(inp.manual?.[period] ?? prev));
      const net = planned - prev;
      prev = planned;
      return { period, planned, hires: Math.max(0, net), exits: Math.max(0, -net), net };
    });
  }
  const byFactors = factorForecast(inp);
  if (inp.method === 'RATIO') return ratioForecast(inp) ?? byFactors;
  if (inp.method === 'TREND') return trendForecast(inp) ?? byFactors;
  const parts = [byFactors, ratioForecast(inp), trendForecast(inp)].filter(
    (p): p is ForecastPoint[] => p !== null,
  );
  let prev = inp.currentHeadcount;
  return inp.periodKeys.map((period, i) => {
    const planned = Math.round(parts.reduce((s, p) => s + p[i].planned, 0) / parts.length);
    const exits = Math.round(parts.reduce((s, p) => s + p[i].exits, 0) / parts.length);
    const net = planned - prev;
    prev = planned;
    return { period, planned, hires: Math.max(0, net + exits), exits, net };
  });
}

// ─── Necessidades de contratação (12.3) ──────────────────────────────────

/** Lacuna de efetivos: previsto − atual − pipeline em curso (nunca negativa). */
export function staffingGap(planned: number, current: number, pipeline: number): number {
  return Math.max(0, planned - current - pipeline);
}

/** Data em que a vaga deve abrir: entrada pretendida − tempo médio de contratação. */
export function openByDate(neededBy: Date, leadDays: number): Date {
  return new Date(neededBy.getTime() - Math.max(0, leadDays) * 86_400_000);
}

export function hiringCost(
  quantity: number,
  salaryMin: Prisma.Decimal.Value | null | undefined,
  salaryMax: Prisma.Decimal.Value | null | undefined,
  chargesPct: Prisma.Decimal.Value,
  recruitmentCostPerHire: Prisma.Decimal.Value,
  months = 12,
): Prisma.Decimal {
  const lo = salaryMin != null ? D(salaryMin) : null;
  const hi = salaryMax != null ? D(salaryMax) : null;
  const mid = lo && hi ? lo.plus(hi).div(2) : (lo ?? hi ?? ZERO);
  const loaded = mid.mul(D(1).plus(D(chargesPct).div(100))).mul(months);
  return loaded.plus(D(recruitmentCostPerHire)).mul(quantity).toDecimalPlaces(2);
}

// ─── Orçamento de RH (12.6) ──────────────────────────────────────────────

export interface BaselineCost {
  departmentId: number | null;
  /** Custo mensal de partida por rubrica (lido do Payroll). */
  monthly: Partial<Record<string, Prisma.Decimal.Value>>;
  headcount: number;
}

export interface BudgetNewHire {
  needId: string;
  departmentId: number | null;
  quantity: number;
  monthlySalary: Prisma.Decimal.Value;
  /** Mês (1–12) em que a pessoa entra. */
  startMonth: number;
}

export interface BudgetExit {
  departmentId: number | null;
  quantity: number;
  monthlySalary: Prisma.Decimal.Value;
  exitMonth: number;
}

export interface BudgetAssumptions {
  inflationPct: number;
  salaryAdjustPct: number;
  /** Mês em que o reajuste salarial produz efeito (1–12). */
  salaryAdjustMonth: number;
  promotionPct: number;
  chargesPct: number;
  recruitmentCostPerHire: Prisma.Decimal.Value;
  trainingCostPerHire: Prisma.Decimal.Value;
  /** Meses de salário por ano de casa pagos na saída (configurável por tenant). */
  severanceMonthsPerYear: number;
  avgTenureYears: number;
}

export interface ProjectedLine {
  departmentId: number | null;
  category: string;
  month: number;
  amount: Prisma.Decimal;
  source: 'PAYROLL_BASELINE' | 'NEW_HIRE' | 'EXIT' | 'ADJUSTMENT';
  hiringNeedId?: string;
}

/**
 * Projeção mensal: custo atual + reajustes/inflação + promoções + novas contratações − saídas
 * (+ indemnizações). `chargesPct` só se aplica a linhas novas; o custo de partida já inclui os
 * encargos reais do Payroll.
 */
export function projectBudget(
  baselines: BaselineCost[],
  hires: BudgetNewHire[],
  exits: BudgetExit[],
  a: BudgetAssumptions,
): ProjectedLine[] {
  const lines: ProjectedLine[] = [];
  const charges = D(1).plus(D(a.chargesPct).div(100));

  for (const b of baselines) {
    for (let month = 1; month <= 12; month++) {
      for (const [category, value] of Object.entries(b.monthly)) {
        if (value == null) continue;
        let amount = D(value);
        // Inflação aplicada a rubricas não salariais; reajuste salarial às salariais.
        const salarial = category === 'BASE_SALARY' || category === 'SOCIAL_CHARGES';
        if (salarial) {
          if (month >= a.salaryAdjustMonth)
            amount = amount.mul(D(1).plus(D(a.salaryAdjustPct).div(100)));
          if (a.promotionPct > 0 && category === 'BASE_SALARY') {
            amount = amount.mul(D(1).plus(D(a.promotionPct).div(100).mul(month).div(12)));
          }
        } else {
          amount = amount.mul(D(1).plus(D(a.inflationPct).div(100).mul(month).div(12)));
        }
        lines.push({
          departmentId: b.departmentId,
          category,
          month,
          amount: amount.toDecimalPlaces(2),
          source: 'PAYROLL_BASELINE',
        });
      }
    }
  }

  for (const h of hires) {
    for (let month = Math.max(1, h.startMonth); month <= 12; month++) {
      const base = D(h.monthlySalary).mul(h.quantity);
      lines.push({
        departmentId: h.departmentId,
        category: 'BASE_SALARY',
        month,
        amount: base.toDecimalPlaces(2),
        source: 'NEW_HIRE',
        hiringNeedId: h.needId,
      });
      lines.push({
        departmentId: h.departmentId,
        category: 'SOCIAL_CHARGES',
        month,
        amount: base.mul(charges.minus(1)).toDecimalPlaces(2),
        source: 'NEW_HIRE',
        hiringNeedId: h.needId,
      });
    }
    const oneOff = D(a.recruitmentCostPerHire).mul(h.quantity);
    const training = D(a.trainingCostPerHire).mul(h.quantity);
    const m = Math.max(1, Math.min(12, h.startMonth));
    if (oneOff.gt(0))
      lines.push({
        departmentId: h.departmentId,
        category: 'RECRUITMENT',
        month: m,
        amount: oneOff.toDecimalPlaces(2),
        source: 'NEW_HIRE',
        hiringNeedId: h.needId,
      });
    if (training.gt(0))
      lines.push({
        departmentId: h.departmentId,
        category: 'TRAINING',
        month: m,
        amount: training.toDecimalPlaces(2),
        source: 'NEW_HIRE',
        hiringNeedId: h.needId,
      });
  }

  for (const x of exits) {
    for (let month = Math.max(1, x.exitMonth); month <= 12; month++) {
      const saved = D(x.monthlySalary).mul(x.quantity).mul(charges).neg();
      lines.push({
        departmentId: x.departmentId,
        category: 'BASE_SALARY',
        month,
        amount: saved.toDecimalPlaces(2),
        source: 'EXIT',
      });
    }
    const sev = D(x.monthlySalary)
      .mul(x.quantity)
      .mul(a.severanceMonthsPerYear)
      .mul(a.avgTenureYears);
    if (sev.gt(0))
      lines.push({
        departmentId: x.departmentId,
        category: 'SEVERANCE',
        month: Math.max(1, Math.min(12, x.exitMonth)),
        amount: sev.toDecimalPlaces(2),
        source: 'EXIT',
      });
  }
  return lines;
}

export interface BudgetTotals {
  total: Prisma.Decimal;
  byMonth: Prisma.Decimal[];
  byCategory: Record<string, Prisma.Decimal>;
  byDepartment: Record<string, Prisma.Decimal>;
}

export function totalsOf(
  lines: {
    departmentId: number | null;
    category: string;
    month: number;
    amount: Prisma.Decimal.Value;
  }[],
): BudgetTotals {
  const byMonth = Array.from({ length: 12 }, () => D(0));
  const byCategory: Record<string, Prisma.Decimal> = {};
  const byDepartment: Record<string, Prisma.Decimal> = {};
  let total = D(0);
  for (const l of lines) {
    const amt = D(l.amount);
    total = total.plus(amt);
    const mi = Math.min(12, Math.max(1, l.month)) - 1;
    byMonth[mi] = byMonth[mi].plus(amt);
    byCategory[l.category] = (byCategory[l.category] ?? D(0)).plus(amt);
    const dk = String(l.departmentId ?? 'NONE');
    byDepartment[dk] = (byDepartment[dk] ?? D(0)).plus(amt);
  }
  return { total, byMonth, byCategory, byDepartment };
}

/** Desvio = realizado − orçamentado; pct relativo ao orçamentado (null se orçamento 0). */
export function variance(
  budget: Prisma.Decimal.Value,
  actual: Prisma.Decimal.Value,
): { amount: Prisma.Decimal; pct: number | null } {
  const b = D(budget);
  const amount = D(actual).minus(b);
  return { amount, pct: b.isZero() ? null : amount.div(b).mul(100).toDecimalPlaces(2).toNumber() };
}

/** Converte da moeda base para outra: rate = unidades da moeda destino por 1 unidade base. */
export function convertCurrency(
  amount: Prisma.Decimal.Value,
  rate: Prisma.Decimal.Value,
): Prisma.Decimal {
  return D(amount).mul(D(rate)).toDecimalPlaces(2);
}

// ─── Lacunas de competências (12.5) ──────────────────────────────────────

export type Severity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface GapInput {
  requiredCount: number;
  availableCount: number;
  isCritical: boolean;
  /** Dias até ao horizonte da necessidade. */
  daysToHorizon: number;
}

export interface GapResult {
  gap: number;
  state: 'DEFICIT' | 'BALANCED' | 'SURPLUS';
  coveragePct: number;
  severity: Severity;
}

/** Gap = necessário − disponível. Severidade cruza dimensão da lacuna, criticidade e proximidade. */
export function computeGap(i: GapInput): GapResult {
  const gap = i.requiredCount - i.availableCount;
  const coveragePct =
    i.requiredCount <= 0
      ? 100
      : Math.min(100, Math.round((i.availableCount / i.requiredCount) * 100));
  const state = gap > 0 ? 'DEFICIT' : gap === 0 ? 'BALANCED' : 'SURPLUS';
  let score = 0;
  if (gap > 0) {
    const ratio = i.requiredCount > 0 ? gap / i.requiredCount : 1;
    score += ratio >= 0.75 ? 3 : ratio >= 0.4 ? 2 : 1;
    if (i.isCritical) score += 1;
    if (i.daysToHorizon <= 180) score += 1;
  }
  const severity: Severity =
    score >= 5 ? 'CRITICAL' : score >= 4 ? 'HIGH' : score >= 2 ? 'MEDIUM' : 'LOW';
  return { gap, state, coveragePct, severity };
}

/** Prioridade = impacto estratégico × dificuldade de obtenção (ambos 1–5). */
export function skillPriorityScore(strategicImpact: number, acquisitionHard: number): number {
  const clamp = (n: number) => Math.min(5, Math.max(1, Math.round(n)));
  return clamp(strategicImpact) * clamp(acquisitionHard);
}

// ─── Cenários (12.8) ─────────────────────────────────────────────────────

export interface ScenarioAssumptions {
  volumeGrowthPct: number;
  turnoverPct: number;
  hiringFreeze: boolean;
  extraHeadcount: number;
  reductionHeadcount: number;
  salaryAdjustPct: number;
  inflationPct: number;
  fxRate: number;
  automationSavingPct: number;
  /** Nº de meses em que o extra/redução é distribuído (>=1). */
  rampMonths: number;
}

export interface ScenarioBase {
  headcount: number;
  fte: number;
  /** Custo mensal total atual (moeda base). */
  monthlyCost: Prisma.Decimal.Value;
  avgMonthlySalary: Prisma.Decimal.Value;
  chargesPct: number;
  recruitmentCostPerHire: Prisma.Decimal.Value;
  trainingCostPerHire: Prisma.Decimal.Value;
  severanceMonthsPerYear: number;
  avgTenureYears: number;
}

export interface ScenarioMonth {
  period: string;
  headcount: number;
  fte: number;
  personnelCost: Prisma.Decimal;
  implementationCost: Prisma.Decimal;
}

export function scenarioPeriods(startPeriod: string, months: number): string[] {
  const [y, m] = startPeriod.split('-').map(Number);
  const out: string[] = [];
  for (let i = 0; i < months; i++) {
    const idx = m - 1 + i;
    out.push(`${y + Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`);
  }
  return out;
}

export function projectScenario(
  base: ScenarioBase,
  a: ScenarioAssumptions,
  startPeriod: string,
  months: number,
): ScenarioMonth[] {
  const periods = scenarioPeriods(startPeriod, months);
  const ramp = Math.max(1, Math.min(a.rampMonths, months));
  const fteRatio = base.headcount > 0 ? base.fte / base.headcount : 1;
  const charges = D(1).plus(D(base.chargesPct).div(100));
  const perHeadMonthly =
    base.headcount > 0
      ? D(base.monthlyCost).div(base.headcount)
      : D(base.avgMonthlySalary).mul(charges);
  let h = base.headcount;
  let rampDone = 0;
  const out: ScenarioMonth[] = [];
  periods.forEach((period, i) => {
    let impl = D(0);
    const growth = (h * a.volumeGrowthPct) / 100 / 12;
    const turnover = (h * a.turnoverPct) / 100 / 12;
    // Congelamento: saídas não são repostas; caso contrário repõem-se (líquido 0).
    const attrition = a.hiringFreeze ? turnover : 0;
    let delta = growth - attrition;
    if (rampDone < ramp) {
      const step = (a.extraHeadcount - a.reductionHeadcount) / ramp;
      delta += step;
      rampDone++;
      if (a.extraHeadcount > 0) {
        const hiresStep = a.extraHeadcount / ramp;
        impl = impl.plus(
          D(base.recruitmentCostPerHire).plus(D(base.trainingCostPerHire)).mul(hiresStep),
        );
      }
      if (a.reductionHeadcount > 0) {
        const exitsStep = a.reductionHeadcount / ramp;
        impl = impl.plus(
          D(base.avgMonthlySalary)
            .mul(base.severanceMonthsPerYear)
            .mul(base.avgTenureYears)
            .mul(exitsStep),
        );
      }
    }
    h = Math.max(0, h + delta);
    const salaryFactor = D(1).plus(D(a.salaryAdjustPct).div(100));
    const inflationFactor = D(1).plus(D(a.inflationPct).div(100).mul(i).div(12));
    const automation = D(1).minus(D(a.automationSavingPct).div(100));
    const cost = perHeadMonthly
      .mul(h)
      .mul(salaryFactor)
      .mul(inflationFactor)
      .mul(automation)
      .mul(a.fxRate > 0 ? a.fxRate : 1);
    out.push({
      period,
      headcount: Math.round(h * 100) / 100,
      fte: Math.round(h * fteRatio * 100) / 100,
      personnelCost: cost.toDecimalPlaces(2),
      implementationCost: impl.toDecimalPlaces(2),
    });
  });
  return out;
}

export interface SensitivityPoint {
  key: keyof ScenarioAssumptions;
  deltaPct: number;
  totalCost: Prisma.Decimal;
  variationPct: number | null;
}

export function totalCostOf(months: ScenarioMonth[]): Prisma.Decimal {
  return months.reduce((s, m) => s.plus(m.personnelCost).plus(m.implementationCost), D(0));
}

/** Variação do custo total quando um pressuposto numérico muda ±deltaPct (relativo). */
export function sensitivity(
  base: ScenarioBase,
  a: ScenarioAssumptions,
  startPeriod: string,
  months: number,
  keys: (keyof ScenarioAssumptions)[],
  deltaPct = 10,
): SensitivityPoint[] {
  const ref = totalCostOf(projectScenario(base, a, startPeriod, months));
  const out: SensitivityPoint[] = [];
  for (const key of keys) {
    const cur = a[key];
    if (typeof cur !== 'number') continue;
    for (const sign of [-1, 1]) {
      // Pressuposto a 0 não varia em termos relativos: usa-se 1 ponto absoluto.
      const next = cur === 0 ? sign : cur * (1 + (sign * deltaPct) / 100);
      const total = totalCostOf(projectScenario(base, { ...a, [key]: next }, startPeriod, months));
      out.push({
        key,
        deltaPct: sign * deltaPct,
        totalCost: total,
        variationPct: ref.isZero()
          ? null
          : total.minus(ref).div(ref).mul(100).toDecimalPlaces(2).toNumber(),
      });
    }
  }
  return out;
}

// ─── Produtividade (12.9) ────────────────────────────────────────────────

export function safeRatio(num: number, den: number): number | null {
  return den > 0 ? num / den : null;
}

/** Coeficiente de correlação de Pearson (indicativo — correlação não é causalidade). */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = xs.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const my = ys.slice(0, n).reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  const den = Math.sqrt(dx * dy);
  return den === 0 ? null : Math.round((num / den) * 1000) / 1000;
}

export type Utilization = 'UNDERUSED' | 'BALANCED' | 'OVERLOADED';

/** Carga/capacidade: <70% subutilização, >100% sobrecarga (limiares configuráveis). */
export function utilization(
  workloadHours: number,
  capacityHours: number,
  low = 0.7,
  high = 1,
): { ratio: number | null; state: Utilization | null } {
  const ratio = safeRatio(workloadHours, capacityHours);
  if (ratio === null) return { ratio: null, state: null };
  return { ratio, state: ratio < low ? 'UNDERUSED' : ratio > high ? 'OVERLOADED' : 'BALANCED' };
}

// ─── Utilitários de privacidade ──────────────────────────────────────────

/** Suprime agregados abaixo do tamanho mínimo de grupo (evita identificação indireta). */
export type Suppressed<T> = Omit<T, 'count'> & { count: null; suppressed: true };

export function suppressSmall<T extends { count: number }>(
  rows: T[],
  minGroup: number,
): (T | Suppressed<T>)[] {
  return rows.map((r): T | Suppressed<T> => {
    if (r.count >= minGroup) return r;
    const { count: _c, ...rest } = r;
    return { ...rest, count: null, suppressed: true };
  });
}
