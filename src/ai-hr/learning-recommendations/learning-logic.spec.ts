import {
  aggregateNeeds,
  buildTimeline,
  matchedSkills,
  rankItems,
  LearningPriority,
} from './learning-logic';

const item = (priority: LearningPriority, deadline: string | null, score: number) => ({
  priority,
  deadline,
  score,
});

describe('rankItems', () => {
  it('obrigatória > cargo > desenvolvimento; depois prazo e correspondência', () => {
    const out = rankItems([
      item('DEVELOPMENT', null, 90),
      item('ROLE', null, 10),
      item('MANDATORY', '2027-03-01T00:00:00.000Z', 10),
      item('MANDATORY', '2027-01-01T00:00:00.000Z', 10),
      item('ROLE', null, 80),
    ]);
    expect(out.map(i => [i.priority, i.deadline, i.score])).toEqual([
      ['MANDATORY', '2027-01-01T00:00:00.000Z', 10],
      ['MANDATORY', '2027-03-01T00:00:00.000Z', 10],
      ['ROLE', null, 80],
      ['ROLE', null, 10],
      ['DEVELOPMENT', null, 90],
    ]);
  });
});

describe('matchedSkills', () => {
  it('ignora acentos e maiúsculas e nomes curtos demais', () => {
    expect(
      matchedSkills('Gestão de Projectos avançada', ['gestao de projectos', 'TI', 'Excel']),
    ).toEqual(['gestao de projectos']);
  });
});

describe('buildTimeline', () => {
  const now = new Date('2027-01-01T00:00:00.000Z');

  it('encadeia itens ao ritmo semanal e marca risco face ao prazo', () => {
    const t = buildTimeline(
      [
        { key: 'a', hours: 6, deadline: '2027-01-05T00:00:00.000Z' },
        { key: 'b', hours: null, deadline: null },
      ],
      now,
      3,
    );
    expect(t.steps[0]).toMatchObject({ startWeek: 1, endWeek: 2, atRisk: true });
    // sem carga horária assume 4h → 2 semanas, a seguir ao anterior
    expect(t.steps[1]).toMatchObject({ startWeek: 3, endWeek: 4, atRisk: false });
    expect(t.totalHours).toBe(10);
    expect(t.totalWeeks).toBe(4);
  });

  it('eventos de data fixa contam horas mas não entram na sequência', () => {
    const t = buildTimeline(
      [
        { key: 'ev', hours: 8, deadline: null, fixedDate: '2027-02-01T09:00:00.000Z' },
        { key: 'c', hours: 3, deadline: null },
      ],
      now,
      3,
    );
    expect(t.steps[0]).toMatchObject({ dueDate: '2027-02-01T09:00:00.000Z', atRisk: false });
    expect(t.steps[1]).toMatchObject({ startWeek: 1, endWeek: 1 });
    expect(t.totalHours).toBe(11);
  });
});

describe('aggregateNeeds', () => {
  const gap = (skillId: number, name: string, g = 1) => ({ skillId, name, gap: g });

  it('suprime o grupo inteiro abaixo do mínimo', () => {
    const r = aggregateNeeds([{ userId: 1, gaps: [gap(1, 'Excel')] }], 5, new Set());
    expect(r).toMatchObject({ suppressed: true, needs: [] });
  });

  it('só devolve competências com pessoas suficientes e sinaliza catálogo em falta', () => {
    const learners = Array.from({ length: 6 }, (_, i) => ({
      userId: i,
      gaps: i < 5 ? [gap(1, 'Excel', 2)] : [gap(2, 'Liderança')],
    }));
    const r = aggregateNeeds(learners, 5, new Set([2]));
    expect(r.suppressed).toBe(false);
    expect(r.needs).toHaveLength(1);
    expect(r.needs[0]).toMatchObject({
      skillId: 1,
      people: 5,
      percent: 83,
      avgGap: 2,
      catalogMissing: true,
    });
    expect(JSON.stringify(r)).not.toContain('userId');
  });
});
