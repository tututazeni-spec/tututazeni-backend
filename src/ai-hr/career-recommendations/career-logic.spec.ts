import {
  computeGaps,
  computeReadiness,
  estimateMonths,
  extractSkillNames,
  matchVacancy,
  monthsBetween,
  RoleRequirement,
  SkillLevel,
} from './career-logic';

const reqs: RoleRequirement[] = [
  { skillId: 1, name: 'Liderança', requiredLevel: 4, mandatory: true, weight: 2 },
  { skillId: 2, name: 'Excel', requiredLevel: 3, mandatory: false, weight: 1 },
];
const mine: SkillLevel[] = [
  { skillId: 1, name: 'Liderança', current: 2 },
  { skillId: 2, name: 'Excel', current: 4 },
];

describe('career-logic', () => {
  it('calcula lacunas só onde falta nível, obrigatórias primeiro', () => {
    const gaps = computeGaps(reqs, mine);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ skillId: 1, gap: 2, required: 4, current: 2 });
  });

  it('competência em falta conta como nível 0', () => {
    const gaps = computeGaps(reqs, []);
    expect(gaps.map(g => g.gap)).toEqual([4, 3]);
  });

  it('prontidão ponderada e limitada ao exigido', () => {
    // (2*(2/4) + 1*(3/3)) / 3 = 0.6667
    expect(computeReadiness(reqs, mine)).toBe(67);
    expect(computeReadiness([], mine)).toBeNull();
  });

  it('prazo: maior entre esforço e antiguidade em falta, com limites', () => {
    const gaps = computeGaps(reqs, mine); // 2 níveis → 2*4/2 = 4 meses
    expect(estimateMonths({ gaps, monthsInRole: 0 })).toBe(4);
    expect(estimateMonths({ gaps, monthsInRole: 6, minMonthsInRole: 24 })).toBe(18);
    expect(estimateMonths({ gaps: [], monthsInRole: 0 })).toBe(3);
    expect(estimateMonths({ gaps: [], monthsInRole: 0, minMonthsInRole: 999 })).toBe(60);
  });

  it('monthsBetween nunca é negativo', () => {
    expect(monthsBetween(new Date('2024-01-15'), new Date('2025-01-15'))).toBe(12);
    expect(monthsBetween(new Date('2030-01-01'), new Date('2025-01-01'))).toBe(0);
  });

  it('extractSkillNames aceita textos e objectos e ignora o resto', () => {
    expect(extractSkillNames(['A', { name: 'B' }, { title: 'C' }, 3, null, { x: 1 }])).toEqual([
      'A',
      'B',
      'C',
    ]);
    expect(extractSkillNames('x')).toEqual([]);
  });

  it('matchVacancy ignora acentos/maiúsculas e exige nível mínimo', () => {
    const skills: SkillLevel[] = [
      { skillId: 1, name: 'Liderança', current: 3 },
      { skillId: 2, name: 'Excel', current: 1 },
    ];
    const m = matchVacancy(['LIDERANCA', 'Excel', 'SQL'], skills);
    expect(m.score).toBe(33);
    expect(m.matchedSkills).toEqual(['LIDERANCA']);
    expect(m.missingSkills).toEqual(['Excel', 'SQL']);
    expect(matchVacancy([], skills).score).toBe(0);
  });
});
