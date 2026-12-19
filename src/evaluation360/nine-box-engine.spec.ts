import {
  DEFAULT_NINE_BOX_CONFIG,
  NineBoxConfig,
  classify,
  computePerformance,
  computePotential,
  levelOf,
} from './nine-box-engine';

const perf = (v: number) =>
  computePerformance({ formal: v, objectives: v, productivity: v, competencies: v })!;
const pot = (v: number) =>
  computePotential({
    learning: v,
    adaptability: v,
    leadership: v,
    futureRoles: v,
    competencyEvolution: v,
  })!;

describe('nine-box-engine', () => {
  describe('classificação das 9 posições', () => {
    const cases: [string, number, number, string][] = [
      ['performance alta + potencial alto', 90, 90, 'Alto Potencial'],
      ['performance média + potencial alto', 70, 90, 'Talento Emergente'],
      ['performance baixa + potencial alto', 40, 90, 'Diamante em Bruto'],
      ['performance alta + potencial médio', 90, 70, 'Colaborador de Alto Desempenho'],
      ['performance média + potencial médio', 70, 70, 'Contribuidor Essencial'],
      ['performance baixa + potencial médio', 40, 70, 'Em Desenvolvimento'],
      ['performance alta + potencial baixo', 90, 40, 'Especialista'],
      ['performance média + potencial baixo', 70, 40, 'Necessita Orientação'],
      ['performance baixa + potencial baixo', 40, 40, 'Acção Imediata'],
    ];
    it.each(cases)('%s → %s', (_n, p, q, label) => {
      expect(classify(perf(p), pot(q)).label).toBe(label);
    });
  });

  describe('limiares 0-59 / 60-79 / 80-100', () => {
    it.each([
      [0, 'LOW'],
      [59.9, 'LOW'],
      [60, 'MID'],
      [79.9, 'MID'],
      [80, 'HIGH'],
      [100, 'HIGH'],
    ])('score %s → %s', (score, level) => {
      expect(levelOf(score)).toBe(level);
    });

    it('respeita limiares configurados', () => {
      const cfg: NineBoxConfig = { ...DEFAULT_NINE_BOX_CONFIG, thresholds: { mid: 50, high: 70 } };
      expect(levelOf(65, cfg)).toBe('MID');
      expect(levelOf(70, cfg)).toBe('HIGH');
    });
  });

  describe('performance', () => {
    it('aplica 40/30/15/15', () => {
      const r = computePerformance({
        formal: 100,
        objectives: 50,
        productivity: 0,
        competencies: 80,
      })!;
      // 100*.4 + 50*.3 + 0*.15 + 80*.15 = 67
      expect(r.score).toBe(67);
    });

    it('sem avaliação formal não há classificação', () => {
      expect(
        computePerformance({ formal: null, objectives: 90, productivity: null, competencies: 90 }),
      ).toBeNull();
    });

    it('redistribui o peso de indicadores ausentes, sem inventar valores', () => {
      const r = computePerformance({
        formal: 80,
        objectives: null,
        productivity: null,
        competencies: null,
      })!;
      expect(r.score).toBe(80);
      expect(r.sources).toEqual(['formal']);
    });

    it('respeita pesos configurados', () => {
      const cfg: NineBoxConfig = {
        ...DEFAULT_NINE_BOX_CONFIG,
        performanceWeights: { formal: 1, objectives: 0, productivity: 0, competencies: 0 },
      };
      const r = computePerformance(
        { formal: 50, objectives: 100, productivity: 100, competencies: 100 },
        cfg,
      )!;
      expect(r.score).toBe(50);
    });
  });

  describe('potencial', () => {
    it('aplica 25/20/20/20/15', () => {
      const r = computePotential({
        learning: 100,
        adaptability: 50,
        leadership: 0,
        futureRoles: 100,
        competencyEvolution: 100,
      })!;
      // 25 + 10 + 0 + 20 + 15 = 70
      expect(r.score).toBe(70);
    });

    it('sem factores usa a nota global; sem nada devolve null', () => {
      const none = {
        learning: null,
        adaptability: null,
        leadership: null,
        futureRoles: null,
        competencyEvolution: null,
      };
      expect(computePotential({ ...none, overall: 60 })!.score).toBe(60);
      expect(computePotential({ ...none, overall: null })).toBeNull();
    });

    it('a nota global não sobrepõe os factores quando existem', () => {
      const r = computePotential({
        learning: 100,
        adaptability: null,
        leadership: null,
        futureRoles: null,
        competencyEvolution: null,
        overall: 0,
      })!;
      expect(r.score).toBe(100);
    });
  });

  it('limita valores fora de 0-100', () => {
    expect(
      computePerformance({ formal: 150, objectives: null, productivity: null, competencies: null })!
        .score,
    ).toBe(100);
  });
});
