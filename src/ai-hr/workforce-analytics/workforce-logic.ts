// src/ai-hr/workforce-analytics/workforce-logic.ts
// 16.7 — lógica pura (sem BD nem IA): séries mensais, previsão com intervalo, cenários, anomalias
// e fiabilidade por comparação previsto × realizado. Tudo agregado; nada ao nível individual.

export type MetricKey =
  'HEADCOUNT' | 'TURNOVER' | 'ABSENTEEISM' | 'OVERTIME' | 'EXITS' | 'PAYROLL_COST';

/** O que é «bom» para cada métrica: define qual dos cenários é o optimista. */
export const METRIC_DIRECTION: Record<MetricKey, 'UP_GOOD' | 'DOWN_GOOD' | 'NEUTRAL'> = {
  HEADCOUNT: 'NEUTRAL',
  TURNOVER: 'DOWN_GOOD',
  ABSENTEEISM: 'DOWN_GOOD',
  OVERTIME: 'DOWN_GOOD',
  EXITS: 'DOWN_GOOD',
  PAYROLL_COST: 'NEUTRAL',
};

export interface SeriesPoint {
  /** `AAAA-MM`. */
  month: string;
  value: number;
}

export interface ForecastPoint {
  month: string;
  value: number;
  low: number;
  high: number;
}

export interface BacktestResult {
  /** Meses comparados (últimos meses conhecidos, previstos sem os ver). */
  months: number;
  /** Erro percentual absoluto médio, 0–100 (null se não calculável). */
  mape: number | null;
  /** 0–1: 1 − erro relativo, limitado. */
  reliability: number;
  rows: { month: string; predicted: number; actual: number }[];
}

export interface Forecast {
  history: SeriesPoint[];
  baseline: ForecastPoint[];
  optimistic: ForecastPoint[];
  pessimistic: ForecastPoint[];
  sigma: number;
  seasonal: boolean;
  backtest: BacktestResult;
  /** Pontos de histórico insuficientes para uma previsão fiável. */
  insufficient: boolean;
}

export const MIN_POINTS = 6;
export const Z80 = 1.2816;
export const Z95 = 1.96;

export const monthKey = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

export function monthStart(key: string): Date {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1));
}

export function monthEnd(key: string): Date {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 1) - 1);
}

export function addMonths(key: string, n: number): string {
  const [y, m] = key.split('-').map(Number);
  return monthKey(new Date(Date.UTC(y, m - 1 + n, 1)));
}

/** Últimos `n` meses completos terminados antes de `now` (o mês corrente não entra). */
export function lastMonths(now: Date, n: number): string[] {
  const cur = monthKey(now);
  return Array.from({ length: n }, (_, i) => addMonths(cur, i - n));
}

export const round = (n: number, d = 2): number => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

export const mean = (xs: number[]): number =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Regressão linear simples sobre x = 0..n-1. */
export function linearFit(ys: number[]): { slope: number; intercept: number } {
  const n = ys.length;
  if (n === 0) return { slope: 0, intercept: 0 };
  if (n === 1) return { slope: 0, intercept: ys[0] };
  const xm = (n - 1) / 2;
  const ym = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xm) * (ys[i] - ym);
    den += (i - xm) ** 2;
  }
  const slope = den === 0 ? 0 : num / den;
  return { slope, intercept: ym - slope * xm };
}

/**
 * Efeito sazonal por mês do calendário (1–12), só com ≥ 24 meses (dois ciclos completos) e
 * amortecido a 50% para não sobre-ajustar. Devolve zeros se não houver dados suficientes.
 */
export function seasonalEffects(series: SeriesPoint[]): { effects: number[]; used: boolean } {
  const zeros = Array<number>(12).fill(0);
  if (series.length < 24) return { effects: zeros, used: false };
  const { slope, intercept } = linearFit(series.map(p => p.value));
  const buckets: number[][] = Array.from({ length: 12 }, () => []);
  series.forEach((p, i) => {
    const m = Number(p.month.slice(5, 7)) - 1;
    buckets[m].push(p.value - (intercept + slope * i));
  });
  const effects = buckets.map(b => (b.length >= 2 ? mean(b) * 0.5 : 0));
  const centre = mean(effects);
  return { effects: effects.map(e => e - centre), used: effects.some(e => Math.abs(e) > 1e-9) };
}

/** Ajuste (tendência + sazonalidade) e resíduos. */
function fitModel(series: SeriesPoint[]) {
  const ys = series.map(p => p.value);
  const { slope, intercept } = linearFit(ys);
  const { effects, used } = seasonalEffects(series);
  const fitted = series.map(
    (p, i) => intercept + slope * i + effects[Number(p.month.slice(5, 7)) - 1],
  );
  const residuals = ys.map((y, i) => y - fitted[i]);
  return { slope, intercept, effects, seasonal: used, fitted, residuals, sigma: stdev(residuals) };
}

function project(
  series: SeriesPoint[],
  model: ReturnType<typeof fitModel>,
  horizon: number,
  floor: number,
): ForecastPoint[] {
  const n = series.length;
  const last = series[n - 1].month;
  return Array.from({ length: horizon }, (_, h) => {
    const month = addMonths(last, h + 1);
    const base =
      model.intercept + model.slope * (n + h) + model.effects[Number(month.slice(5, 7)) - 1];
    const margin = Z80 * model.sigma * Math.sqrt(h + 1);
    return {
      month,
      value: round(Math.max(floor, base)),
      low: round(Math.max(floor, base - margin)),
      high: round(Math.max(floor, base + margin)),
    };
  });
}

/** Compara previsões feitas sem os últimos `k` meses com o que se verificou. */
export function backtest(series: SeriesPoint[], k = 3): BacktestResult {
  const empty: BacktestResult = { months: 0, mape: null, reliability: 0.3, rows: [] };
  if (series.length < MIN_POINTS + k) return empty;
  const train = series.slice(0, series.length - k);
  const actual = series.slice(series.length - k);
  const model = fitModel(train);
  const proj = project(train, model, k, Number.NEGATIVE_INFINITY);
  const rows = proj.map((p, i) => ({
    month: p.month,
    predicted: p.value,
    actual: actual[i].value,
  }));
  const scale = Math.max(mean(train.map(p => Math.abs(p.value))), 1e-9);
  // Erro relativo à escala da série (evita explodir com valores perto de zero).
  const errs = rows.map(r => Math.abs(r.predicted - r.actual) / scale);
  const mape = mean(errs) * 100;
  return {
    months: k,
    mape: round(mape, 1),
    reliability: round(Math.min(1, Math.max(0.05, 1 - mean(errs) * 2)), 2),
    rows,
  };
}

export function buildForecast(
  series: SeriesPoint[],
  metric: MetricKey,
  horizon: number,
  opts: { floor?: number } = {},
): Forecast {
  const floor = opts.floor ?? 0;
  if (series.length < MIN_POINTS) {
    return {
      history: series,
      baseline: [],
      optimistic: [],
      pessimistic: [],
      sigma: 0,
      seasonal: false,
      backtest: { months: 0, mape: null, reliability: 0, rows: [] },
      insufficient: true,
    };
  }
  const model = fitModel(series);
  const baseline = project(series, model, horizon, floor);
  const dir = METRIC_DIRECTION[metric];
  const upper = baseline.map(p => ({ month: p.month, value: p.high, low: p.value, high: p.high }));
  const lower = baseline.map(p => ({ month: p.month, value: p.low, low: p.low, high: p.value }));
  const [optimistic, pessimistic] =
    dir === 'DOWN_GOOD' ? [lower, upper] : dir === 'UP_GOOD' ? [upper, lower] : [upper, lower];
  return {
    history: series,
    baseline,
    optimistic,
    pessimistic,
    sigma: round(model.sigma),
    seasonal: model.seasonal,
    backtest: backtest(series),
    insufficient: false,
  };
}

export interface Anomaly {
  month: string;
  value: number;
  expected: number;
  /** Desvio robusto (MAD) em múltiplos do desvio típico. */
  score: number;
  direction: 'UP' | 'DOWN';
}

/** Anomalias nos últimos meses: resíduo face ao ajuste com desvio robusto (MAD) > limiar. */
export function detectAnomalies(series: SeriesPoint[], threshold = 3, recent = 6): Anomaly[] {
  if (series.length < MIN_POINTS) return [];
  const model = fitModel(series);
  const med = median(model.residuals);
  const mad = median(model.residuals.map(r => Math.abs(r - med))) * 1.4826;
  const scale = mad > 1e-9 ? mad : model.sigma;
  if (scale <= 1e-9) return [];
  const out: Anomaly[] = [];
  const from = Math.max(0, series.length - recent);
  for (let i = from; i < series.length; i++) {
    const score = (model.residuals[i] - med) / scale;
    if (Math.abs(score) >= threshold) {
      out.push({
        month: series[i].month,
        value: round(series[i].value),
        expected: round(model.fitted[i]),
        score: round(Math.abs(score), 1),
        direction: score > 0 ? 'UP' : 'DOWN',
      });
    }
  }
  return out;
}

/** Indicador de fiabilidade em linguagem simples. */
export function reliabilityLabel(r: number): 'ALTA' | 'MEDIA' | 'BAIXA' {
  return r >= 0.75 ? 'ALTA' : r >= 0.5 ? 'MEDIA' : 'BAIXA';
}

export interface ForecastCheck {
  metric: MetricKey;
  month: string;
  predicted: number;
  actual: number;
  deviation: number;
  deviationPct: number | null;
}

/** Previsto × real para previsões antigas cujos meses já têm valor realizado. */
export function compareForecast(
  metric: MetricKey,
  baseline: ForecastPoint[],
  actualByMonth: Map<string, number>,
): ForecastCheck[] {
  return baseline
    .filter(p => actualByMonth.has(p.month))
    .map(p => {
      const actual = actualByMonth.get(p.month) as number;
      const deviation = round(actual - p.value);
      return {
        metric,
        month: p.month,
        predicted: p.value,
        actual: round(actual),
        deviation,
        deviationPct: Math.abs(actual) > 1e-9 ? round((deviation / actual) * 100, 1) : null,
      };
    });
}

/** Média dos erros relativos (0–100) de uma lista de verificações. */
export function accuracyFrom(checks: ForecastCheck[]): number | null {
  const valid = checks.filter(c => c.deviationPct !== null);
  if (!valid.length) return null;
  const mape = mean(valid.map(c => Math.abs(c.deviationPct as number)));
  return round(Math.max(0, 100 - mape), 1);
}

export interface GroupDelta {
  groupKey: string;
  label: string;
  headcount: number;
  current: number;
  previous: number;
  delta: number;
}

/** Grupos que mais contribuem para uma variação, só com grupos ≥ mínimo de pessoas. */
export function topContributors(
  groups: GroupDelta[],
  minGroupSize: number,
  top = 3,
): {
  contributors: GroupDelta[];
  suppressed: number;
} {
  const ok = groups.filter(g => g.headcount >= minGroupSize);
  return {
    contributors: [...ok].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, top),
    suppressed: groups.length - ok.length,
  };
}

/** Texto explicativo por regras (usado sem IA ou quando esta falha). */
export function explainByRules(
  label: string,
  unit: string,
  f: Forecast,
  anomalies: Anomaly[],
  seasonal: boolean,
): string {
  if (f.insufficient) {
    return `Ainda não há histórico suficiente para prever ${label.toLowerCase()} (são precisos pelo menos ${MIN_POINTS} meses).`;
  }
  const first = f.baseline[0];
  const last = f.baseline[f.baseline.length - 1];
  const lastHist = f.history[f.history.length - 1];
  const trend =
    last.value > lastHist.value * 1.02
      ? 'subir'
      : last.value < lastHist.value * 0.98
        ? 'descer'
        : 'manter-se estável';
  const parts = [
    `${label} tende a ${trend}: de ${round(lastHist.value, 1)}${unit} em ${lastHist.month} para cerca de ${round(last.value, 1)}${unit} em ${last.month} (intervalo ${round(last.low, 1)}–${round(last.high, 1)}${unit}).`,
  ];
  if (first && seasonal) parts.push('A previsão tem em conta o padrão sazonal dos últimos anos.');
  if (anomalies.length) {
    parts.push(
      `Houve ${anomalies.length === 1 ? 'um valor fora do padrão' : `${anomalies.length} valores fora do padrão`} (${anomalies.map(a => a.month).join(', ')}).`,
    );
  }
  parts.push(
    f.backtest.mape === null
      ? 'A fiabilidade ainda não pôde ser medida.'
      : `Nos últimos ${f.backtest.months} meses a previsão teria falhado, em média, ${f.backtest.mape}% da escala da série.`,
  );
  return parts.join(' ');
}
