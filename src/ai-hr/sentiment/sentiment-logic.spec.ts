import {
  AnalyzedComment,
  aggregateSentiment,
  classifyByRules,
  comparePeriods,
  detectAlerts,
  isSensitive,
  maskIdentifiers,
  mergeVerdict,
} from './sentiment-logic';

const mk = (
  key: string,
  departmentId: number | null,
  text: string,
  sensitive = false,
): AnalyzedComment => ({
  departmentId,
  responseKey: key,
  verdict: classifyByRules(text),
  sensitive,
  safeText: maskIdentifiers(text),
});

describe('classifyByRules', () => {
  it('reconhece positivo, negativo e neutro', () => {
    expect(classifyByRules('Estou muito satisfeito com a equipa').sentiment).toBe('POSITIVE');
    expect(classifyByRules('A comunicação é péssima e há muita pressão').sentiment).toBe(
      'NEGATIVE',
    );
    expect(classifyByRules('Trabalho das nove às cinco').sentiment).toBe('NEUTRAL');
  });

  it('a negação inverte a polaridade', () => {
    expect(classifyByRules('Não estou satisfeito').sentiment).toBe('NEGATIVE');
  });

  it('detecta temas e cai em OTHER sem correspondência', () => {
    expect(classifyByRules('O salário é baixo e a chefia ignora').themes).toEqual(
      expect.arrayContaining(['COMPENSATION', 'LEADERSHIP']),
    );
    expect(classifyByRules('xyz').themes).toEqual(['OTHER']);
  });
});

describe('isSensitive', () => {
  it('sinaliza assédio, ameaças e saúde', () => {
    expect(isSensitive('Sofro assédio do meu chefe')).toBe(true);
    expect(isSensitive('Recebi ameaças')).toBe(true);
    expect(isSensitive('Tenho depressão por causa do trabalho')).toBe(true);
    expect(isSensitive('Gosto do ambiente')).toBe(false);
  });
});

describe('maskIdentifiers', () => {
  it('mascara e-mails, números e nomes próprios', () => {
    const t = maskIdentifiers('Falei com João Silva em joao@x.com ou 923 456 789 sobre o horário');
    expect(t).not.toContain('João');
    expect(t).not.toContain('joao@x.com');
    expect(t).not.toContain('923');
  });
});

describe('mergeVerdict', () => {
  it('ignora sentimentos e temas inválidos da IA', () => {
    const rules = classifyByRules('Bom ambiente');
    const m = mergeVerdict(rules, { sentiment: 'HAPPY', intensity: 2, themes: ['X'] });
    expect(m).toEqual(rules);
    const ok = mergeVerdict(rules, {
      sentiment: 'NEGATIVE',
      intensity: 2,
      themes: ['WORKLOAD', 'X'],
    });
    expect(ok.sentiment).toBe('NEGATIVE');
    expect(ok.intensity).toBe(1);
    expect(ok.themes).toEqual(['WORKLOAD']);
  });
});

describe('aggregateSentiment', () => {
  const names = new Map([
    [1, 'Vendas'],
    [2, 'Finanças'],
  ]);

  it('suprime tudo abaixo do número mínimo de respondentes', () => {
    const r = aggregateSentiment({
      comments: [mk('a', 1, 'Muito bom'), mk('b', 1, 'Muito mau')],
      minGroupSize: 5,
      departmentNames: names,
    });
    expect(r.suppressed).toBe(true);
    expect(r.themes).toHaveLength(0);
    expect(r.examples).toHaveLength(0);
  });

  it('suprime departamentos pequenos mas mostra os grandes', () => {
    const comments = [
      ...Array.from({ length: 5 }, (_, i) => mk(`v${i}`, 1, 'A equipa é excelente e motiva')),
      mk('f1', 2, 'A chefia é péssima'),
    ];
    const r = aggregateSentiment({ comments, minGroupSize: 5, departmentNames: names });
    expect(r.suppressed).toBe(false);
    expect(r.departments.map(d => d.name)).toEqual(['Vendas']);
    expect(r.suppressedGroups).toBe(1);
  });

  it('comentários sensíveis só entram na contagem', () => {
    const comments = [
      ...Array.from({ length: 5 }, (_, i) => mk(`v${i}`, 1, 'Bom ambiente de equipa')),
      mk('s', 1, 'Sofro assédio', true),
    ];
    const r = aggregateSentiment({ comments, minGroupSize: 5, departmentNames: names });
    expect(r.sensitiveCount).toBe(1);
    expect(r.comments).toBe(5);
    expect(JSON.stringify(r)).not.toContain('assédio');
  });

  it('exemplos não trazem nomes mascarados', () => {
    const comments = Array.from({ length: 6 }, (_, i) =>
      mk(`v${i}`, 1, 'O Carlos Mendes é um excelente líder e motiva a equipa toda'),
    );
    const r = aggregateSentiment({ comments, minGroupSize: 5, departmentNames: names });
    expect(r.examples).toHaveLength(0);
  });
});

describe('alertas e comparação', () => {
  const agg = (idx: number, themeIdx: number) => ({
    suppressed: false,
    index: idx,
    departments: [
      { departmentId: 1, name: 'Vendas', respondents: 9, comments: 9, index: idx, topThemes: [] },
    ],
    themes: [
      {
        theme: 'WORKLOAD' as const,
        label: 'Carga de trabalho',
        count: 9,
        index: themeIdx,
        positive: 0,
        neutral: 0,
        negative: 0,
      },
    ],
  });

  it('alerta quando o índice cai pelo menos 15 pontos', () => {
    const alerts = detectAlerts(agg(10, -40), agg(40, -10));
    expect(alerts.map(a => a.kind).sort()).toEqual(['DEPARTMENT', 'THEME']);
    expect(alerts[0].severity).toBe('CRITICAL');
    expect(alerts[0].actions.length).toBeGreaterThan(0);
  });

  it('sem análise anterior ou com queda pequena não alerta', () => {
    expect(detectAlerts(agg(10, 0), null)).toEqual([]);
    expect(detectAlerts(agg(30, 0), agg(40, 5))).toEqual([]);
  });

  it('compara períodos', () => {
    const c = comparePeriods(agg(20, 0), { ...agg(10, 5), at: '2026-01-01T00:00:00.000Z' });
    expect(c?.delta).toBe(10);
    expect(c?.themes[0].delta).toBe(-5);
  });
});
