// src/workforce-planning/wfp-engine.spec.ts
// Casos de referência do motor de cálculo (puro e determinístico): previsão de efetivos,
// necessidades, projeção orçamental em Decimal, lacunas, cenários e produtividade.
import {
  buildPeriodKeys,
  computeGap,
  convertCurrency,
  forecastHeadcount,
  hiringCost,
  horizonYears,
  linearTrend,
  openByDate,
  pearson,
  periodEndMonthKey,
  periodStartMonth,
  periodsPerYear,
  projectBudget,
  projectScenario,
  safeRatio,
  scenarioPeriods,
  sensitivity,
  skillPriorityScore,
  staffingGap,
  suppressSmall,
  totalCostOf,
  totalsOf,
  utilization,
  variance,
  ScenarioAssumptions,
  ScenarioBase,
  BudgetAssumptions,
} from './wfp-engine';

describe('períodos', () => {
  it('gera as chaves por periodicidade', () => {
    expect(buildPeriodKeys(2027, 1, 'ANNUAL')).toEqual(['2027']);
    expect(buildPeriodKeys(2027, 1, 'QUARTERLY')).toEqual([
      '2027-Q1',
      '2027-Q2',
      '2027-Q3',
      '2027-Q4',
    ]);
    expect(buildPeriodKeys(2027, 2, 'MONTHLY')).toHaveLength(24);
    expect(buildPeriodKeys(2027, 1, 'MONTHLY')[11]).toBe('2027-12');
  });

  it('converte períodos em meses', () => {
    expect(periodStartMonth('2027-Q3')).toBe(7);
    expect(periodStartMonth('2027-05')).toBe(5);
    expect(periodStartMonth('2027')).toBe(1);
    expect(periodEndMonthKey('2027-Q1')).toBe('2027-03');
    expect(periodEndMonthKey('2027-Q4')).toBe('2027-12');
    expect(periodEndMonthKey('2027-05')).toBe('2027-05');
    expect(periodEndMonthKey('2027')).toBe('2027-12');
  });

  it('periodsPerYear e horizonYears', () => {
    expect(periodsPerYear('MONTHLY')).toBe(12);
    expect(periodsPerYear('QUARTERLY')).toBe(4);
    expect(periodsPerYear('ANNUAL')).toBe(1);
    expect(horizonYears('FIVE_YEARS')).toBe(5);
  });
});

describe('forecastHeadcount', () => {
  const base = { currentHeadcount: 100, periodicity: 'ANNUAL' as const };

  it('MANUAL usa os valores do planeador e mantém o anterior quando falta', () => {
    const r = forecastHeadcount({
      ...base,
      periodicity: 'QUARTERLY',
      periodKeys: ['2027-Q1', '2027-Q2'],
      method: 'MANUAL',
      manual: { '2027-Q1': 105 },
    });
    expect(r[0]).toMatchObject({ planned: 105, hires: 5, exits: 0, net: 5 });
    expect(r[1]).toMatchObject({ planned: 105, hires: 0, exits: 0, net: 0 });
  });

  it('por fatores: 10 % de crescimento e 12 % de rotatividade (anual)', () => {
    const r = forecastHeadcount({
      ...base,
      periodKeys: ['2027'],
      method: 'COMBINED',
      factors: { growthPct: 10, turnoverPct: 12 },
    });
    // 100 + 10 = 110; saem 12 e repõem-se → entradas = 10 + 12.
    expect(r[0]).toMatchObject({ planned: 110, exits: 12, hires: 22, net: 10 });
  });

  it('rotatividade sem crescimento gera só reposições trimestrais', () => {
    const r = forecastHeadcount({
      ...base,
      periodicity: 'QUARTERLY',
      periodKeys: buildPeriodKeys(2027, 1, 'QUARTERLY'),
      method: 'COMBINED',
      factors: { turnoverPct: 20 },
    });
    expect(r.map(p => p.planned)).toEqual([100, 100, 100, 100]);
    expect(r.every(p => p.exits === 5 && p.hires === 5)).toBe(true);
  });

  it('novas unidades somam pessoas no período indicado', () => {
    const r = forecastHeadcount({
      ...base,
      periodKeys: ['2027'],
      method: 'COMBINED',
      factors: { newUnits: [{ period: '2027', headcount: 15 }] },
    });
    expect(r[0].planned).toBe(115);
  });

  it('por tendência extrapola a regressão linear do histórico', () => {
    const r = forecastHeadcount({
      currentHeadcount: 130,
      periodicity: 'QUARTERLY',
      periodKeys: ['2027-Q1'],
      method: 'TREND',
      history: [100, 110, 120, 130],
    });
    expect(r[0].planned).toBe(140);
  });

  it('por rácios: volume cresce 20 % e cada colaborador produz 10', () => {
    const r = forecastHeadcount({
      ...base,
      periodKeys: ['2027'],
      method: 'RATIO',
      ratio: { currentVolume: 1000, volumeGrowthPct: 20, volumePerEmployee: 10 },
    });
    expect(r[0].planned).toBe(120);
  });

  it('combinado faz a média dos métodos com dados', () => {
    const r = forecastHeadcount({
      ...base,
      periodKeys: ['2027'],
      method: 'COMBINED',
      factors: { growthPct: 10 },
      ratio: { currentVolume: 1000, volumeGrowthPct: 20, volumePerEmployee: 10 },
    });
    expect(r[0].planned).toBe(115); // (110 + 120) / 2
  });

  it('sem rácio ou histórico, RATIO e TREND recaem nos fatores', () => {
    const f = { growthPct: 10 };
    const ratio = forecastHeadcount({ ...base, periodKeys: ['2027'], method: 'RATIO', factors: f });
    const trend = forecastHeadcount({ ...base, periodKeys: ['2027'], method: 'TREND', factors: f });
    expect(ratio[0].planned).toBe(110);
    expect(trend[0].planned).toBe(110);
  });

  it('é determinístico', () => {
    const inp = {
      ...base,
      periodKeys: ['2027'],
      method: 'COMBINED' as const,
      factors: { growthPct: 7, turnoverPct: 9 },
    };
    expect(forecastHeadcount(inp)).toEqual(forecastHeadcount(inp));
  });

  it('linearTrend lida com séries curtas', () => {
    expect(linearTrend([5])).toEqual({ slope: 0, intercept: 5 });
    expect(linearTrend([])).toEqual({ slope: 0, intercept: 0 });
    expect(linearTrend([100, 110, 120, 130])).toEqual({ slope: 10, intercept: 100 });
  });
});

describe('necessidades', () => {
  it('lacuna = previsto − atual − pipeline, nunca negativa', () => {
    expect(staffingGap(120, 100, 5)).toBe(15);
    expect(staffingGap(100, 100, 5)).toBe(0);
    expect(staffingGap(90, 100, 0)).toBe(0);
  });

  it('data de abertura da vaga recua o tempo médio de contratação', () => {
    const d = openByDate(new Date('2027-03-01T00:00:00Z'), 60);
    expect(d.toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(openByDate(new Date('2027-03-01T00:00:00Z'), -5).toISOString().slice(0, 10)).toBe(
      '2027-03-01',
    );
  });

  it('custo estimado usa o ponto médio da faixa, encargos configurados e custo de recrutamento', () => {
    // médio 150 000 × 1,10 × 12 = 1 980 000; + 5 000; × 2 pessoas.
    expect(hiringCost(2, 100000, 200000, 10, 5000).toString()).toBe('3970000');
    expect(hiringCost(1, null, null, 10, 0).toString()).toBe('0');
    expect(hiringCost(1, 100000, undefined, 0, 0).toString()).toBe('1200000');
  });
});

describe('projectBudget (Decimal)', () => {
  const assumptions: BudgetAssumptions = {
    inflationPct: 0,
    salaryAdjustPct: 10,
    salaryAdjustMonth: 7,
    promotionPct: 0,
    chargesPct: 20,
    recruitmentCostPerHire: 0,
    trainingCostPerHire: 0,
    severanceMonthsPerYear: 0,
    avgTenureYears: 0,
  };
  const baselines = [{ departmentId: 1, monthly: { BASE_SALARY: '1000' }, headcount: 5 }];

  it('aplica o reajuste salarial a partir do mês definido', () => {
    const lines = projectBudget(baselines, [], [], assumptions);
    expect(lines).toHaveLength(12);
    expect(totalsOf(lines).total.toString()).toBe('12600'); // 6×1000 + 6×1100
  });

  it('soma novas contratações com encargos configurados', () => {
    const lines = projectBudget(
      baselines,
      [{ needId: 'n1', departmentId: 1, quantity: 2, monthlySalary: 500, startMonth: 11 }],
      [],
      assumptions,
    );
    const t = totalsOf(lines);
    expect(t.byCategory.BASE_SALARY.toString()).toBe('14600'); // 12600 + 2×1000
    expect(t.byCategory.SOCIAL_CHARGES.toString()).toBe('400'); // 2×200
    expect(t.total.toString()).toBe('15000');
  });

  it('subtrai saídas previstas e soma indemnizações configuradas', () => {
    const exits = [{ departmentId: 1, quantity: 1, monthlySalary: 300, exitMonth: 12 }];
    const noSev = totalsOf(projectBudget(baselines, [], exits, assumptions));
    expect(noSev.total.toString()).toBe('12240'); // 12600 − 300×1,2
    const withSev = totalsOf(
      projectBudget(baselines, [], exits, {
        ...assumptions,
        severanceMonthsPerYear: 1,
        avgTenureYears: 3,
      }),
    );
    expect(withSev.byCategory.SEVERANCE.toString()).toBe('900');
  });

  it('custos únicos de recrutamento e formação entram no mês de entrada', () => {
    const lines = projectBudget(
      [],
      [{ needId: 'n1', departmentId: 1, quantity: 2, monthlySalary: 0, startMonth: 3 }],
      [],
      { ...assumptions, recruitmentCostPerHire: 1000, trainingCostPerHire: 500 },
    );
    const t = totalsOf(lines);
    expect(t.byCategory.RECRUITMENT.toString()).toBe('2000');
    expect(t.byCategory.TRAINING.toString()).toBe('1000');
  });

  it('inflação aplica-se às rubricas não salariais e cresce ao longo do ano', () => {
    const lines = projectBudget(
      [{ departmentId: 1, monthly: { BENEFITS: '1200' }, headcount: 1 }],
      [],
      [],
      { ...assumptions, salaryAdjustPct: 0, inflationPct: 12 },
    );
    // mês 12: 1200 × (1 + 12 % × 12/12) = 1344
    expect(lines.find(l => l.month === 12)?.amount.toString()).toBe('1344');
    expect(lines.find(l => l.month === 1)?.amount.toString()).toBe('1212');
  });

  it('totalsOf agrega por mês, rubrica e departamento', () => {
    const t = totalsOf([
      { departmentId: 1, category: 'A', month: 1, amount: '10.10' },
      { departmentId: 2, category: 'A', month: 1, amount: '0.20' },
      { departmentId: null, category: 'B', month: 12, amount: '5' },
    ]);
    expect(t.total.toString()).toBe('15.3'); // sem erros de vírgula flutuante
    expect(t.byMonth[0].toString()).toBe('10.3');
    expect(t.byDepartment.NONE.toString()).toBe('5');
  });

  it('variância e conversão cambial', () => {
    expect(variance(1000, 1100)).toMatchObject({ pct: 10 });
    expect(variance(1000, 1100).amount.toString()).toBe('100');
    expect(variance(0, 50).pct).toBeNull();
    expect(convertCurrency(1000, 0.0011).toString()).toBe('1.1');
  });
});

describe('computeGap', () => {
  it('lacuna crítica e próxima do horizonte é CRÍTICA', () => {
    expect(
      computeGap({ requiredCount: 10, availableCount: 2, isCritical: true, daysToHorizon: 90 }),
    ).toEqual({
      gap: 8,
      state: 'DEFICIT',
      coveragePct: 20,
      severity: 'CRITICAL',
    });
  });

  it('equilíbrio e excesso não têm gravidade', () => {
    expect(
      computeGap({ requiredCount: 10, availableCount: 10, isCritical: true, daysToHorizon: 10 }),
    ).toMatchObject({
      state: 'BALANCED',
      severity: 'LOW',
      coveragePct: 100,
    });
    expect(
      computeGap({ requiredCount: 10, availableCount: 12, isCritical: false, daysToHorizon: 10 }),
    ).toMatchObject({
      gap: -2,
      state: 'SURPLUS',
      severity: 'LOW',
    });
  });

  it('défice pequeno e distante é BAIXO; maior é MÉDIO', () => {
    expect(
      computeGap({ requiredCount: 10, availableCount: 8, isCritical: false, daysToHorizon: 400 })
        .severity,
    ).toBe('LOW');
    expect(
      computeGap({ requiredCount: 10, availableCount: 5, isCritical: false, daysToHorizon: 400 })
        .severity,
    ).toBe('MEDIUM');
  });

  it('requisito de 0 pessoas tem cobertura 100 %', () => {
    expect(
      computeGap({ requiredCount: 0, availableCount: 0, isCritical: false, daysToHorizon: 1 })
        .coveragePct,
    ).toBe(100);
  });

  it('prioridade = impacto × dificuldade, limitada a 1–5', () => {
    expect(skillPriorityScore(4, 5)).toBe(20);
    expect(skillPriorityScore(9, 0)).toBe(5);
  });
});

describe('cenários', () => {
  const base: ScenarioBase = {
    headcount: 100,
    fte: 100,
    monthlyCost: 1_000_000,
    avgMonthlySalary: 8000,
    chargesPct: 0,
    recruitmentCostPerHire: 1000,
    trainingCostPerHire: 500,
    severanceMonthsPerYear: 1,
    avgTenureYears: 2,
  };
  const zero: ScenarioAssumptions = {
    volumeGrowthPct: 0,
    turnoverPct: 0,
    hiringFreeze: false,
    extraHeadcount: 0,
    reductionHeadcount: 0,
    salaryAdjustPct: 0,
    inflationPct: 0,
    fxRate: 1,
    automationSavingPct: 0,
    rampMonths: 6,
  };

  it('períodos mensais atravessam o ano', () => {
    expect(scenarioPeriods('2027-11', 4)).toEqual(['2027-11', '2027-12', '2028-01', '2028-02']);
  });

  it('cenário base mantém headcount e custo constantes', () => {
    const m = projectScenario(base, zero, '2027-01', 3);
    expect(m.map(x => x.headcount)).toEqual([100, 100, 100]);
    expect(m.every(x => x.personnelCost.toString() === '1000000')).toBe(true);
    expect(totalCostOf(m).toString()).toBe('3000000');
  });

  it('expansão: entram 2 pessoas por mês durante 6 meses, com custo de implementação', () => {
    const m = projectScenario(base, { ...zero, extraHeadcount: 12 }, '2027-01', 6);
    expect(m.map(x => x.headcount)).toEqual([102, 104, 106, 108, 110, 112]);
    expect(m[5].personnelCost.toString()).toBe('1120000');
    expect(m[0].implementationCost.toString()).toBe('3000'); // 2 × (1000 + 500)
  });

  it('redução: saem 2 por mês e as indemnizações vêm da configuração', () => {
    const m = projectScenario(
      base,
      { ...zero, reductionHeadcount: 6, rampMonths: 3 },
      '2027-01',
      4,
    );
    expect(m.map(x => x.headcount)).toEqual([98, 96, 94, 94]);
    expect(m[0].implementationCost.toString()).toBe('32000'); // 2 × 8000 × 1 × 2
    expect(m[3].implementationCost.toString()).toBe('0');
  });

  it('congelamento: as saídas não são repostas', () => {
    const m = projectScenario(base, { ...zero, turnoverPct: 12, hiringFreeze: true }, '2027-01', 2);
    expect(m.map(x => x.headcount)).toEqual([99, 98.01]);
  });

  it('sem congelamento a rotatividade é reposta', () => {
    const m = projectScenario(base, { ...zero, turnoverPct: 12 }, '2027-01', 2);
    expect(m.map(x => x.headcount)).toEqual([100, 100]);
  });

  it('automatização reduz o custo e o câmbio converte-o', () => {
    const a = projectScenario(base, { ...zero, automationSavingPct: 10 }, '2027-01', 1);
    expect(a[0].personnelCost.toString()).toBe('900000');
    const fx = projectScenario(base, { ...zero, fxRate: 0.5 }, '2027-01', 1);
    expect(fx[0].personnelCost.toString()).toBe('500000');
  });

  it('análise de sensibilidade varia um pressuposto de cada vez', () => {
    const pts = sensitivity(
      base,
      { ...zero, salaryAdjustPct: 10 },
      '2027-01',
      2,
      ['salaryAdjustPct'],
      10,
    );
    expect(pts).toHaveLength(2);
    const down = pts.find(p => p.deltaPct === -10);
    const up = pts.find(p => p.deltaPct === 10);
    expect((down?.variationPct ?? 0) < 0).toBe(true);
    expect((up?.variationPct ?? 0) > 0).toBe(true);
  });

  it('é determinístico', () => {
    const a = projectScenario(
      base,
      { ...zero, volumeGrowthPct: 15, extraHeadcount: 10 },
      '2027-01',
      12,
    );
    const b = projectScenario(
      base,
      { ...zero, volumeGrowthPct: 15, extraHeadcount: 10 },
      '2027-01',
      12,
    );
    expect(a).toEqual(b);
  });
});

describe('produtividade e privacidade', () => {
  it('rácios seguros', () => {
    expect(safeRatio(10, 4)).toBe(2.5);
    expect(safeRatio(10, 0)).toBeNull();
  });

  it('Pearson: correlação perfeita, constante e poucos pontos', () => {
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBe(1);
    expect(pearson([1, 2, 3, 4], [8, 6, 4, 2])).toBe(-1);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(pearson([1, 2], [1, 2])).toBeNull();
  });

  it('utilização da capacidade', () => {
    expect(utilization(60, 100)).toEqual({ ratio: 0.6, state: 'UNDERUSED' });
    expect(utilization(100, 100)).toEqual({ ratio: 1, state: 'BALANCED' });
    expect(utilization(120, 100)).toEqual({ ratio: 1.2, state: 'OVERLOADED' });
    expect(utilization(10, 0)).toEqual({ ratio: null, state: null });
  });

  it('suprime grupos abaixo do mínimo', () => {
    const out = suppressSmall(
      [
        { k: 'a', count: 3 },
        { k: 'b', count: 10 },
      ],
      5,
    );
    expect(out[0]).toEqual({ k: 'a', count: null, suppressed: true });
    expect(out[1]).toEqual({ k: 'b', count: 10 });
  });
});
