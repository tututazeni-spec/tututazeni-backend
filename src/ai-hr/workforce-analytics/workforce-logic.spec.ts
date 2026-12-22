import {
  accuracyFrom,
  addMonths,
  buildForecast,
  compareForecast,
  detectAnomalies,
  lastMonths,
  linearFit,
  seasonalEffects,
  SeriesPoint,
  topContributors,
} from './workforce-logic';

const mk = (n: number, f: (i: number) => number, start = '2024-01'): SeriesPoint[] =>
  Array.from({ length: n }, (_, i) => ({ month: addMonths(start, i), value: f(i) }));

describe('workforce-logic', () => {
  it('lastMonths não inclui o mês corrente', () => {
    const m = lastMonths(new Date(Date.UTC(2026, 11, 20)), 3);
    expect(m).toEqual(['2026-09', '2026-10', '2026-11']);
  });

  it('linearFit recupera a recta exacta', () => {
    const { slope, intercept } = linearFit([2, 4, 6, 8]);
    expect(slope).toBeCloseTo(2);
    expect(intercept).toBeCloseTo(2);
  });

  it('prevê tendência linear com intervalo estreito e fiabilidade alta', () => {
    const f = buildForecast(
      mk(18, i => 100 + 2 * i),
      'HEADCOUNT',
      3,
    );
    expect(f.insufficient).toBe(false);
    expect(f.baseline[0].value).toBeCloseTo(136, 0);
    expect(f.baseline[2].high - f.baseline[2].low).toBeLessThan(1);
    expect(f.backtest.reliability).toBeGreaterThan(0.9);
  });

  it('sem histórico suficiente não prevê', () => {
    const f = buildForecast(
      mk(4, i => i),
      'TURNOVER',
      3,
    );
    expect(f.insufficient).toBe(true);
    expect(f.baseline).toEqual([]);
  });

  it('cenário optimista de uma métrica «quanto menos melhor» é o limite inferior', () => {
    const noisy = mk(18, i => 5 + (i % 3));
    const f = buildForecast(noisy, 'ABSENTEEISM', 2);
    expect(f.optimistic[0].value).toBeLessThanOrEqual(f.baseline[0].value);
    expect(f.pessimistic[0].value).toBeGreaterThanOrEqual(f.baseline[0].value);
  });

  it('nunca prevê abaixo do mínimo (sem valores negativos)', () => {
    const f = buildForecast(
      mk(12, i => Math.max(0, 10 - i)),
      'EXITS',
      6,
    );
    f.baseline.forEach(p => expect(p.low).toBeGreaterThanOrEqual(0));
  });

  it('sazonalidade só com 24+ meses', () => {
    expect(seasonalEffects(mk(18, () => 1)).used).toBe(false);
    const s = mk(36, i => 10 + (i % 12 === 11 ? 6 : 0));
    const r = seasonalEffects(s);
    expect(r.used).toBe(true);
    expect(r.effects[11]).toBeGreaterThan(r.effects[0]);
  });

  it('deteta um pico isolado nos meses recentes', () => {
    const s = mk(18, i => 5 + (i % 2) * 0.2);
    s[16].value = 20;
    const a = detectAnomalies(s);
    expect(a.map(x => x.month)).toContain(s[16].month);
    expect(a[0].direction).toBe('UP');
  });

  it('série estável não gera anomalias', () => {
    expect(detectAnomalies(mk(18, () => 7))).toEqual([]);
  });

  it('compara previsto × real e calcula exactidão', () => {
    const f = buildForecast(
      mk(12, i => 100 + i),
      'HEADCOUNT',
      2,
    );
    const checks = compareForecast('HEADCOUNT', f.baseline, new Map([[f.baseline[0].month, 112]]));
    expect(checks).toHaveLength(1);
    expect(accuracyFrom(checks)).toBeGreaterThan(95);
    expect(accuracyFrom([])).toBeNull();
  });

  it('esconde grupos abaixo do mínimo ao explicar variações', () => {
    const r = topContributors(
      [
        { groupKey: 'a', label: 'A', headcount: 20, current: 5, previous: 2, delta: 3 },
        { groupKey: 'b', label: 'B', headcount: 3, current: 9, previous: 0, delta: 9 },
      ],
      5,
    );
    expect(r.contributors.map(c => c.groupKey)).toEqual(['a']);
    expect(r.suppressed).toBe(1);
  });
});
