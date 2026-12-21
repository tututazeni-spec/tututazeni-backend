// src/ai-hr/talent-intelligence/talent-logic.spec.ts
import {
  PersonFacts,
  Requirement,
  discoverHidden,
  evaluatePerson,
  rankCandidates,
  selectPool,
  skillsCoverage,
} from './talent-logic';

const reqs: Requirement[] = [
  { skillId: 1, name: 'Excel', requiredLevel: 4, weight: 2, mandatory: true },
  { skillId: 2, name: 'Liderança', requiredLevel: 3, weight: 1, mandatory: false },
];

const facts = (over: Partial<PersonFacts> = {}): PersonFacts => ({
  userId: 1,
  skills: [],
  performance: null,
  performanceCycles: 0,
  trainingCount: 0,
  tenureMonths: null,
  interest: null,
  openToMobility: null,
  ...over,
});

describe('skillsCoverage', () => {
  it('sem exigências não há cobertura calculável', () => {
    expect(skillsCoverage([], []).value).toBeNull();
  });

  it('pondera pelo peso e não deixa um nível acima compensar lacunas', () => {
    const r = skillsCoverage(reqs, [
      { skillId: 1, level: 5, validated: true },
      { skillId: 2, level: 0, validated: false },
    ]);
    // Excel cumprido (peso 2) e Liderança em falta (peso 1) => 2/3.
    expect(r.value).toBe(67);
    expect(r.strengths.map(s => s.skillId)).toEqual([1]);
    expect(r.gaps.map(s => s.skillId)).toEqual([2]);
  });
});

describe('evaluatePerson', () => {
  it('renormaliza os pesos quando faltam factores (sem inventar zeros)', () => {
    const e = evaluatePerson(
      reqs,
      facts({
        skills: [
          { skillId: 1, level: 4, validated: false },
          { skillId: 2, level: 3, validated: false },
        ],
      }),
    );
    // Só as competências têm dados: aderência = cobertura = 100.
    expect(e.fit).toBe(100);
    expect(e.band).toBe('STRONG');
    expect(e.factors.filter(f => f.value === null).length).toBeGreaterThanOrEqual(3);
  });

  it('conta competências obrigatórias totalmente em falta', () => {
    const e = evaluatePerson(reqs, facts());
    expect(e.mandatoryMissing).toBe(1);
    expect(e.coverage).toBe(0);
  });

  it('o interesse de carreira pela função-alvo sobe a aderência', () => {
    const base = facts({ skills: [{ skillId: 1, level: 2, validated: false }], performance: 60 });
    const a = evaluatePerson(reqs, base);
    const b = evaluatePerson(reqs, { ...base, interest: 'TARGET' });
    expect(b.fit).toBeGreaterThan(a.fit);
  });
});

describe('rankCandidates', () => {
  it('exclui cobertura mínima, ordena por aderência e desempata por id', () => {
    const mk = (userId: number, skillLevel: number) =>
      evaluatePerson(
        reqs,
        facts({ userId, skills: [{ skillId: 1, level: skillLevel, validated: false }] }),
      );
    const ranked = rankCandidates([mk(3, 4), mk(2, 4), mk(1, 0)], 10);
    expect(ranked.map(r => r.userId)).toEqual([2, 3]);
  });
});

describe('discoverHidden', () => {
  const roleA = { roleId: 10, name: 'Analista', reqs: [reqs[0]] };
  const roleB = { roleId: 20, name: 'Líder de equipa', reqs: [reqs[1]] };
  const names = new Map([
    [1, 'Excel'],
    [2, 'Liderança'],
  ]);

  it('encontra competências fortes não usadas que servem outro cargo', () => {
    const found = discoverHidden(
      [
        {
          userId: 7,
          currentRoleId: 10,
          skills: [
            { skillId: 1, level: 4, validated: true },
            { skillId: 2, level: 4, validated: false },
          ],
        },
      ],
      [roleA, roleB],
      names,
    );
    expect(found).toHaveLength(1);
    expect(found[0].unusedSkills.map(s => s.name)).toEqual(['Liderança']);
    expect(found[0].roles[0]).toMatchObject({ roleId: 20, coverage: 100 });
  });

  it('ignora quem não tem função actual conhecida', () => {
    expect(
      discoverHidden(
        [{ userId: 7, currentRoleId: null, skills: [{ skillId: 2, level: 5, validated: true }] }],
        [roleA, roleB],
        names,
      ),
    ).toEqual([]);
  });
});

describe('selectPool', () => {
  const people = [
    facts({ userId: 1, skills: [{ skillId: 1, level: 5, validated: true }], performance: 80 }),
    facts({
      userId: 2,
      skills: [{ skillId: 1, level: 2, validated: false }],
      performance: 70,
      trainingCount: 2,
    }),
    facts({
      userId: 3,
      skills: [{ skillId: 1, level: 3, validated: false }],
      openToMobility: true,
    }),
    facts({ userId: 4, skills: [{ skillId: 1, level: 1, validated: false }], performance: 30 }),
  ];

  it('mentoria: só níveis altos, validados primeiro', () => {
    expect(selectPool('MENTORING', [1], 4, people, 10).map(p => p.userId)).toEqual([1]);
  });

  it('desenvolvimento: tem base, margem e desempenho sólido', () => {
    const ids = selectPool('DEVELOPMENT', [1], 4, people, 10).map(p => p.userId);
    expect(ids).toContain(2);
    expect(ids).not.toContain(4); // desempenho formal abaixo de 60
    expect(ids).not.toContain(1); // já está no nível
  });

  it('rotação: exige abertura declarada à mobilidade', () => {
    expect(selectPool('ROTATION', [1], 1, people, 10).map(p => p.userId)).toEqual([3]);
  });
});
