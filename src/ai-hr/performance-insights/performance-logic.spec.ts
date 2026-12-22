import {
  ReviewInput,
  analyseReviewerBias,
  buildTrends,
  correlateFactor,
  detectTeamAlerts,
  guideByRules,
  normalizeScore,
  pearson,
  rankDimensions,
  stdev,
  summariseByRules,
} from './performance-logic';

const review = (
  reviewerId: number,
  userId: number,
  score: number,
  extra: Partial<ReviewInput> = {},
): ReviewInput => ({ reviewerId, userId, cycleId: 1, type: 'MANAGER', score, ...extra });

/** n avaliações de um avaliador com notas à volta de `center`. */
const batch = (
  reviewerId: number,
  center: number,
  n: number,
  spread = 10,
  base = 0,
): ReviewInput[] =>
  Array.from({ length: n }, (_, i) =>
    review(reviewerId, base + i, center + (i % 2 === 0 ? spread : -spread) * ((i % 3) / 2 + 0.5)),
  );

describe('normalizeScore', () => {
  it('converte para 0–100 e limita', () => {
    expect(normalizeScore(4, 5)).toBe(80);
    expect(normalizeScore(7, 5)).toBe(100);
    expect(normalizeScore(-1, 5)).toBe(0);
    expect(normalizeScore(5, 0)).toBe(100);
  });
});

describe('buildTrends', () => {
  const cycles = [
    { id: 1, name: 'C1' },
    { id: 2, name: 'C2' },
  ];
  const rows = (group: string, cycleId: number, scores: number[], offset = 0) =>
    scores.map((score, i) => ({
      userId: offset + i,
      groupKey: group,
      groupLabel: group,
      cycleId,
      score,
    }));

  it('calcula evolução entre ciclos e suprime grupos pequenos', () => {
    const data = [
      ...rows('A', 1, [70, 70, 70, 70, 70]),
      ...rows('A', 2, [60, 60, 60, 60, 60]),
      ...rows('B', 1, [80, 80], 100),
      ...rows('B', 2, [80, 80], 100),
    ];
    const t = buildTrends(data, cycles, 5);
    expect(t.groups).toHaveLength(1);
    expect(t.groups[0].key).toBe('A');
    expect(t.groups[0].delta).toBe(-10);
    expect(t.groups[0].direction).toBe('DOWN');
    expect(t.suppressedGroups).toBe(1);
    expect(t.overall.points.length).toBe(2);
  });

  it('variações pequenas contam como estáveis', () => {
    const t = buildTrends(
      [...rows('A', 1, [70, 70, 70, 70, 70]), ...rows('A', 2, [71, 71, 71, 71, 71])],
      cycles,
      5,
    );
    expect(t.groups[0].direction).toBe('STABLE');
  });
});

describe('rankDimensions', () => {
  it('ordena e suprime dimensões com poucas pessoas', () => {
    const mk = (key: string, score: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ key, label: key, userId: i, score }));
    const r = rankDimensions(
      [...mk('Liderança', 90, 6), ...mk('Comunicação', 50, 6), ...mk('Rara', 10, 2)],
      5,
      1,
    );
    expect(r.strongest[0].key).toBe('Liderança');
    expect(r.weakest[0].key).toBe('Comunicação');
    expect(r.suppressed).toBe(1);
  });
});

describe('analyseReviewerBias', () => {
  it('detecta indulgência e rigor face à média da organização', () => {
    const reviews = [
      ...batch(1, 90, 8, 4, 0),
      ...batch(2, 50, 8, 4, 100),
      ...batch(3, 70, 8, 15, 200),
      ...batch(4, 70, 8, 15, 300),
    ];
    const a = analyseReviewerBias(reviews);
    const codes = (id: number) =>
      a.findings.find(f => f.reviewerId === id)?.signals.map(s => s.code);
    expect(codes(1)).toContain('LENIENT');
    expect(codes(2)).toContain('HARSH');
    expect(codes(3)).toEqual([]);
    expect(a.flagged).toBeGreaterThanOrEqual(2);
  });

  it('detecta tendência central', () => {
    const reviews = [
      ...Array.from({ length: 8 }, (_, i) => review(1, i, 70 + (i % 2))),
      ...batch(2, 65, 8, 20, 100),
      ...batch(3, 75, 8, 20, 200),
    ];
    const a = analyseReviewerBias(reviews);
    expect(a.findings.find(f => f.reviewerId === 1)?.signals.map(s => s.code)).toContain(
      'CENTRAL_TENDENCY',
    );
  });

  it('detecta efeito de halo quando as competências são quase iguais', () => {
    const reviews = [
      ...Array.from({ length: 6 }, (_, i) =>
        review(1, i, 60 + i * 5, { competencyLevels: [4, 4, 4, 4] }),
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        review(2, 100 + i, 60 + i * 5, { competencyLevels: [2, 5, 3, 4] }),
      ),
    ];
    const a = analyseReviewerBias(reviews);
    expect(a.findings.find(f => f.reviewerId === 1)?.signals.map(s => s.code)).toContain('HALO');
    expect(a.findings.find(f => f.reviewerId === 2)?.signals.map(s => s.code)).not.toContain(
      'HALO',
    );
  });

  it('detecta discrepância face a pares/360º da mesma pessoa', () => {
    const formal = Array.from({ length: 6 }, (_, i) => review(1, i, 90));
    const peers = Array.from({ length: 6 }, (_, i) => review(50 + i, i, 60, { type: 'PEER' }));
    const a = analyseReviewerBias([...formal, ...peers, ...batch(2, 70, 6, 5, 100)]);
    expect(a.findings.find(f => f.reviewerId === 1)?.signals.map(s => s.code)).toContain(
      'DISCREPANCY',
    );
  });

  it('suprime avaliadores com poucas avaliações e explica quando não há base de comparação', () => {
    const a = analyseReviewerBias([...batch(1, 80, 8), review(2, 99, 20)]);
    expect(a.suppressedReviewers).toBe(1);
    expect(a.note).toMatch(/menos de dois avaliadores/);
    expect(a.findings.every(f => f.signals.every(s => s.code !== 'LENIENT'))).toBe(true);
  });

  it('regista a variação feita na calibração', () => {
    const a = analyseReviewerBias(
      [...batch(1, 70, 6), ...batch(2, 70, 6, 10, 100)],
      new Map([[1, 7.25]]),
    );
    expect(a.findings.find(f => f.reviewerId === 1)?.calibrationShift).toBe(7.3);
    expect(a.findings.find(f => f.reviewerId === 2)?.calibrationShift).toBeNull();
  });
});

describe('correlateFactor', () => {
  const points = (n: number, f: (i: number) => number) =>
    Array.from({ length: n }, (_, i) => ({ userId: i, score: 50 + i, value: f(i) }));

  it('mede a relação e inclui sempre o aviso de causalidade', () => {
    const r = correlateFactor(
      'TRAINING',
      points(30, i => i * 2),
    );
    expect(r?.r).toBe(1);
    expect(r?.strength).toBe('STRONG');
    expect(r?.direction).toBe('POSITIVE');
    expect(r?.note).toMatch(/não implica causalidade/);
  });

  it('devolve null com poucas pessoas', () => {
    expect(
      correlateFactor(
        'TENURE',
        points(10, i => i),
      ),
    ).toBeNull();
  });

  it('sem variação no factor não há relação', () => {
    const r = correlateFactor(
      'OVERTIME',
      points(30, () => 3),
    );
    expect(r?.r).toBeNull();
    expect(r?.direction).toBe('NONE');
  });
});

describe('detectTeamAlerts', () => {
  const snap = (
    over: Partial<{
      people: number;
      avgScore: number | null;
      goalsTotal: number;
      goalsCompleted: number;
      goalsAtRisk: number;
    }> = {},
  ) => ({
    people: 8,
    avgScore: 75,
    goalsTotal: 20,
    goalsCompleted: 14,
    goalsAtRisk: 2,
    ...over,
  });

  it('alerta quando os objectivos cumpridos descem', () => {
    const a = detectTeamAlerts(
      [{ key: '1', label: 'Vendas', current: snap({ goalsCompleted: 6 }), previous: snap() }],
      5,
    );
    expect(a.map(x => x.code)).toContain('GOALS_DROP');
    expect(a[0].message).not.toMatch(/colaborador|pessoa x/i);
  });

  it('alerta quando a média desce e quando há muitos objectivos em risco', () => {
    const a = detectTeamAlerts(
      [
        {
          key: '1',
          label: 'Ops',
          current: snap({ avgScore: 60, goalsAtRisk: 10 }),
          previous: snap({ avgScore: 72 }),
        },
      ],
      5,
    );
    expect(a.map(x => x.code)).toEqual(expect.arrayContaining(['SCORE_DROP', 'GOALS_AT_RISK']));
  });

  it('equipas abaixo do mínimo não geram alertas', () => {
    expect(
      detectTeamAlerts(
        [
          {
            key: '1',
            label: 'Pequena',
            current: snap({ people: 3, goalsCompleted: 0 }),
            previous: snap(),
          },
        ],
        5,
      ),
    ).toEqual([]);
  });
});

describe('summariseByRules', () => {
  it('agrupa por tema e nunca atribui nota', () => {
    const s = summariseByRules([
      'Excelente comunicação com a equipa',
      'A comunicação com a chefia é péssima',
      'Muito bom trabalho em equipa',
    ]);
    expect(s.themes.length).toBeGreaterThan(0);
    expect(s.draft).toMatch(/Rascunho gerado por regras/);
    expect(s.draft).not.toMatch(/nota|classifica/i);
  });

  it('sem comentários diz que não há o que resumir', () => {
    expect(summariseByRules([]).draft).toMatch(/Não há comentários/);
  });
});

describe('guideByRules', () => {
  it('constrói pontos a partir de factos do ciclo', () => {
    const g = guideByRules({
      cycleName: 'Anual 2026',
      score: 60,
      previousScore: 75,
      goals: [
        { title: 'Reduzir tempo de resposta', status: 'AT_RISK', progress: 30 },
        { title: 'Formar equipa', status: 'COMPLETED', progress: 100 },
      ],
      strongest: ['Comunicação'],
      weakest: ['Planeamento'],
      trainingsCompleted: 2,
    });
    const text = g.discussionPoints.join(' ');
    expect(text).toMatch(/1 de 2/);
    expect(text).toMatch(/Reduzir tempo de resposta/);
    expect(text).toMatch(/desceu 15/);
    expect(g.questions.length).toBeGreaterThanOrEqual(3);
    expect(g.language[0]).toHaveProperty('avoid');
  });
});

describe('estatística base', () => {
  it('stdev e pearson', () => {
    expect(stdev([2, 2, 2])).toBe(0);
    expect(pearson([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1);
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
  });
});
