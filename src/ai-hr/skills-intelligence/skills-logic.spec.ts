// Testes da lógica pura da 16.5 (sem BD nem fornecedor).
import {
  CatalogSkill,
  EvidenceText,
  HolderRow,
  aggregateSkillsMap,
  buildCandidates,
  buildCatalogIndex,
  canonical,
  cleanSkillName,
  existsInCatalog,
  groupNames,
  levelFromWords,
  matchCatalog,
  newSkillNames,
} from './skills-logic';

const sk = (id: number, name: string, tags: string[] = [], maxLevel = 5): CatalogSkill => ({
  id,
  name,
  tags,
  maxLevel,
  category: null,
});
const catalog = [
  sk(1, 'Microsoft Excel'),
  sk(2, 'Gestão de Projectos', ['project management']),
  sk(3, 'Trabalho em equipa'),
  sk(4, 'Atendimento ao cliente'),
  sk(5, 'Power BI'),
];
const index = buildCatalogIndex(catalog);

describe('normalização e sinónimos', () => {
  it('unifica variações de Angola e de Portugal', () => {
    expect(canonical('Excel avançado')).toContain('excel');
    expect(canonical('Microsoft Excel')).toBe('excel');
    expect(canonical('Gestão de Projectos')).toBe(canonical('gerenciamento de projetos'));
    expect(canonical('Trabalho em equipe')).toBe(canonical('trabalho de equipa'));
  });

  it('«Excel avançado» chega à competência «Microsoft Excel» do catálogo', () => {
    expect(matchCatalog('Domina Excel avançado e folhas de cálculo', index).map(s => s.id)).toEqual(
      [1],
    );
    expect(matchCatalog('Experiência em Project Management', index).map(s => s.id)).toEqual([2]);
  });

  it('não casa por pedaços de palavras', () => {
    expect(matchCatalog('Excelente atitude', index)).toEqual([]);
  });

  it('níveis por palavras', () => {
    expect(levelFromWords('Excel avançado')).toBe(4);
    expect(levelFromWords('noções de Excel')).toBe(1);
    expect(levelFromWords('usa Excel')).toBe(0);
  });
});

describe('candidatos e confiança', () => {
  const texts: EvidenceText[] = [
    { source: 'TRAINING', label: 'Curso: Excel', text: 'Excel avançado', hours: 40 },
    { source: 'PROFILE', label: 'Perfil', text: 'Gosto de Excel e de trabalho em equipa' },
    { source: 'TEXT', label: 'Texto', text: 'liderei projectos de atendimento ao cliente' },
  ];

  it('mais fontes distintas, mais confiança; auto-declarado fica abaixo', () => {
    const c = buildCandidates(texts, index);
    const excel = c.find(x => x.skill.id === 1);
    const team = c.find(x => x.skill.id === 3);
    expect(excel?.evidence).toHaveLength(2);
    expect(excel?.confidence).toBeGreaterThan(team?.confidence ?? 1);
    expect(c.find(x => x.skill.id === 4)?.confidence).toBeLessThanOrEqual(0.45);
    expect(c[0].skill.id).toBe(1);
  });

  it('nível nunca passa o máximo da competência e exclui as já no perfil', () => {
    const small = buildCatalogIndex([sk(9, 'Excel', [], 2)]);
    const c = buildCandidates(texts, small);
    expect(c[0].level).toBeLessThanOrEqual(2);
    expect(buildCandidates(texts, index, new Set([1])).some(x => x.skill.id === 1)).toBe(false);
  });
});

describe('nomes fora do catálogo', () => {
  it('rejeita atributos protegidos, lixo e o que já existe', () => {
    expect(cleanSkillName('Religião')).toBeNull();
    expect(cleanSkillName('x')).toBeNull();
    expect(cleanSkillName('<b>SQL</b>')).toBeNull();
    expect(existsInCatalog('MS Excel', index)).toBe(true);
    expect(newSkillNames(['Excel', 'Python', 'python', 'Estado civil', 'Power BI'], index)).toEqual(
      ['Python'],
    );
  });

  it('junta por forma canónica e mantém a grafia mais frequente', () => {
    const g = groupNames([
      { name: 'Power Apps' },
      { name: 'power apps' },
      { name: 'Power Apps' },
      { name: 'Scrum', hint: 'TECHNICAL' },
    ]);
    expect(g[0]).toMatchObject({ name: 'Power Apps', count: 3 });
    expect(g[1]).toMatchObject({ name: 'Scrum', hint: 'TECHNICAL' });
  });
});

describe('mapa agregado', () => {
  const now = new Date('2027-03-01');
  const old = new Date('2026-01-01');
  const recent = new Date('2027-02-15');
  const holders = (skillId: number, n: number, at: Date, level = 3): HolderRow[] =>
    Array.from({ length: n }, (_, i) => ({
      userId: 100 * skillId + i,
      skillId,
      level,
      validated: i % 2 === 0,
      createdAt: at,
    }));
  const cat = [
    { id: 1, name: 'Excel' },
    { id: 2, name: 'SQL' },
    { id: 3, name: 'Raro' },
  ];

  it('suprime tudo abaixo do grupo mínimo', () => {
    const r = aggregateSkillsMap({
      population: 3,
      minGroupSize: 5,
      catalog: cat,
      holders: holders(1, 3, old),
      demand: { roleOf: new Map(), requirements: new Map() },
    });
    expect(r.suppressed).toBe(true);
    expect(r.coverage).toEqual([]);
    expect(r.population).toBe(0);
  });

  it('esconde competências com poucas pessoas e destaca as emergentes', () => {
    const r = aggregateSkillsMap({
      population: 20,
      minGroupSize: 5,
      catalog: cat,
      holders: [...holders(1, 10, old), ...holders(2, 8, recent), ...holders(3, 2, old)],
      demand: { roleOf: new Map(), requirements: new Map() },
      now,
    });
    expect(r.coverage.map(c => c.name)).toEqual(['Excel', 'SQL']);
    expect(r.hiddenSkills).toBe(1);
    expect(r.emerging.map(e => e.name)).toEqual(['SQL']);
    expect(r.catalogCoveragePercent).toBe(100);
    expect(r.coverage[0].validatedPercent).toBe(50);
  });

  it('lacunas só aparecem com grupos grandes o bastante', () => {
    const roleOf = new Map<number, number>();
    for (let u = 0; u < 12; u += 1) roleOf.set(u, 7);
    const meeting: HolderRow[] = Array.from({ length: 2 }, (_, u) => ({
      userId: u,
      skillId: 1,
      level: 4,
      validated: true,
      createdAt: old,
    }));
    const r = aggregateSkillsMap({
      population: 12,
      minGroupSize: 5,
      catalog: cat,
      holders: meeting,
      demand: {
        roleOf,
        requirements: new Map([[7, [{ skillId: 1, requiredLevel: 3 }]]]),
      },
    });
    expect(r.gaps).toEqual([{ skillId: 1, name: 'Excel', required: 12, meeting: 2, missing: 10 }]);
  });
});
