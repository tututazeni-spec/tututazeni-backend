import {
  ageBand,
  biasReport,
  findDuplicates,
  groupBySkills,
  mentionsProtected,
  nationalityGroup,
  stageHint,
  stripProtectedLines,
  suggestTags,
} from './recruitment-ai.logic';

describe('atributos protegidos', () => {
  it('remove linhas do CV que mencionam atributos protegidos', () => {
    const cv = [
      'Analista financeiro',
      'Data de nascimento: 12/03/1990',
      'Estado civil: casada',
      'Experiência: 5 anos em contabilidade',
      'Nacionalidade: Angolana',
    ].join('\n');
    expect(stripProtectedLines(cv)).toBe(
      'Analista financeiro\nExperiência: 5 anos em contabilidade',
    );
  });
  it('detecta perguntas discriminatórias', () => {
    expect(mentionsProtected('Tem filhos pequenos?')).toBe(true);
    expect(mentionsProtected('Qual a sua idade?')).toBe(true);
    expect(mentionsProtected('Descreva um projecto que liderou.')).toBe(false);
  });
});

describe('findDuplicates', () => {
  const c = (id: string, fullName: string, phone: string | null) => ({
    id,
    fullName,
    email: `${id}@x.ao`,
    phone,
  });
  it('liga o mesmo telefone e o mesmo nome, ignorando acentos e indicativo', () => {
    const pairs = findDuplicates(
      [
        c('1', 'João Pereira', '+244 923 456 789'),
        c('2', 'Joao Pereira', '923456789'),
        c('3', 'Maria Silva', '911000111'),
        c('4', 'Ana Costa', null),
      ],
      10,
    );
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ a: '1', b: '2' });
    expect(pairs[0].reasons.sort()).toEqual(['NAME', 'PHONE']);
  });
  it('nomes de uma só palavra não contam como duplicado', () => {
    expect(findDuplicates([c('1', 'Ana', null), c('2', 'Ana', null)], 10)).toEqual([]);
  });
});

describe('organização', () => {
  it('agrupa candidaturas com competências parecidas', () => {
    const groups = groupBySkills([
      { id: 'a', skills: ['Excel', 'Contabilidade', 'SAP'] },
      { id: 'b', skills: ['excel', 'contabilidade'] },
      { id: 'c', skills: ['Soldadura'] },
    ]);
    expect(groups).toEqual([['a', 'b']]);
  });
  it('etiquetas: competências da vaga que o candidato tem + CV por analisar', () => {
    expect(suggestTags(['Excel', 'SAP', 'Inglês'], ['excel', 'inglês'], false)).toEqual([
      'Excel',
      'Inglês',
      'CV por analisar',
    ]);
  });
  it('a dica de etapa nunca é uma rejeição', () => {
    expect(stageHint(90)).toBe('ADVANCE_REVIEW');
    expect(stageHint(55)).toBe('REVIEW');
    expect(stageHint(10)).toBe('LOW_FIT_REVIEW');
    expect(stageHint(null)).toBe('NO_SCORE');
  });
});

describe('relatório de enviesamento', () => {
  const now = new Date('2026-06-01');
  const p = (birth: string | null, nat: string | null, score: number, advanced: boolean) => ({
    birthDate: birth ? new Date(birth) : null,
    nationality: nat,
    score,
    advanced,
  });

  it('faixas etárias e nacionalidade', () => {
    expect(ageBand(new Date('2005-01-01'), now)).toBe('Até 24');
    expect(ageBand(new Date('1990-01-01'), now)).toBe('35–44');
    expect(ageBand(null, now)).toBe('Não indicada');
    expect(nationalityGroup('Angolana')).toBe('Angolana');
    expect(nationalityGroup('Portuguesa')).toBe('Outra');
  });

  it('suprime grupos abaixo do mínimo e assinala o desvio (regra dos 4/5)', () => {
    const jovens = Array.from({ length: 6 }, (_, i) => p('2003-01-01', 'Angolana', 70, i < 5));
    const seniores = Array.from({ length: 6 }, (_, i) => p('1970-01-01', 'Angolana', 70, i < 2));
    const poucos = [p('1985-01-01', 'Angolana', 60, true)];
    const { rows, suppressed } = biasReport([...jovens, ...seniores, ...poucos], 5, now);
    const idade = rows.filter(r => r.dimension === 'AGE_BAND');
    expect(idade.map(r => r.group).sort()).toEqual(['45 ou mais', 'Até 24']);
    expect(idade.find(r => r.group === 'Até 24')).toMatchObject({ n: 6, ratio: 1, flagged: false });
    expect(idade.find(r => r.group === '45 ou mais')).toMatchObject({ flagged: true });
    expect(suppressed).toBeGreaterThanOrEqual(1);
  });

  it('um único grupo elegível nunca é assinalado', () => {
    const all = Array.from({ length: 6 }, () => p('1990-01-01', 'Angolana', 50, false));
    const { rows } = biasReport(all, 5, now);
    expect(rows.every(r => !r.flagged)).toBe(true);
  });
});
