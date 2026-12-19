// Testes das regras puras do procedimento disciplinar (11.2): sequência de estados e prazos.
// O acesso a campos Prisma reais é coberto pela suite de integração (regra 11).
import { LrDeadlineMode, LrDisciplinaryStatus as S } from '@prisma/client';
import {
  expandHolidays,
  addDays,
  canTransition,
  deadlineRisk,
  isTerminal,
  prescriptionDate,
  responsePeriodElapsed,
  resumeDueAt,
} from './lr-disciplinary.rules';

const d = (iso: string) => new Date(iso);

describe('canTransition', () => {
  it('segue a sequência do procedimento', () => {
    const path = [
      S.OPEN,
      S.PRELIMINARY,
      S.INSTRUCTION,
      S.CHARGE_ISSUED,
      S.DEFENSE,
      S.DECISION,
      S.DECIDED,
      S.CLOSED,
    ];
    for (let i = 0; i < path.length - 1; i++)
      expect(canTransition(path[i], path[i + 1])).toBe(true);
  });
  it('não permite saltar etapas (sem nota de culpa não há decisão)', () => {
    expect(canTransition(S.INSTRUCTION, S.DECISION)).toBe(false);
    expect(canTransition(S.INSTRUCTION, S.DECIDED)).toBe(false);
    expect(canTransition(S.OPEN, S.CHARGE_ISSUED)).toBe(false);
    expect(canTransition(S.DEFENSE, S.DECIDED)).toBe(false);
  });
  it('só se recorre depois da decisão', () => {
    expect(canTransition(S.DECIDED, S.APPEAL)).toBe(true);
    expect(canTransition(S.DEFENSE, S.APPEAL)).toBe(false);
    expect(canTransition(S.APPEAL, S.CLOSED)).toBe(true);
  });
  it('estados terminais não saem de lá, nem se anulam', () => {
    for (const t of [S.CLOSED, S.ARCHIVED, S.VOIDED]) {
      expect(isTerminal(t)).toBe(true);
      expect(canTransition(t, S.OPEN)).toBe(false);
      expect(canTransition(t, S.VOIDED)).toBe(false);
    }
  });
  it('anular é possível a partir de qualquer estado aberto', () => {
    for (const s of [S.OPEN, S.INSTRUCTION, S.DEFENSE, S.DECIDED, S.APPEAL]) {
      expect(canTransition(s, S.VOIDED)).toBe(true);
    }
  });
  it('arquivar só antes da decisão', () => {
    expect(canTransition(S.PRELIMINARY, S.ARCHIVED)).toBe(true);
    expect(canTransition(S.DECISION, S.ARCHIVED)).toBe(true);
    expect(canTransition(S.DECIDED, S.ARCHIVED)).toBe(false);
  });
});

describe('addDays', () => {
  it('dias corridos somam diretamente', () => {
    expect(addDays(d('2027-01-01T10:00:00Z'), 10, LrDeadlineMode.CALENDAR_DAYS).toISOString()).toBe(
      '2027-01-11T10:00:00.000Z',
    );
  });
  it('dias úteis saltam fins de semana (sexta + 1 útil = segunda)', () => {
    // 2027-01-08 é sexta-feira
    expect(addDays(d('2027-01-08T09:00:00Z'), 1, LrDeadlineMode.BUSINESS_DAYS).toISOString()).toBe(
      '2027-01-11T09:00:00.000Z',
    );
  });
  it('5 dias úteis = uma semana', () => {
    expect(addDays(d('2027-01-04T09:00:00Z'), 5, LrDeadlineMode.BUSINESS_DAYS).toISOString()).toBe(
      '2027-01-11T09:00:00.000Z',
    );
  });
  it('0 dias devolve a mesma data e valores inválidos são recusados', () => {
    expect(addDays(d('2027-01-04T09:00:00Z'), 0, LrDeadlineMode.BUSINESS_DAYS).toISOString()).toBe(
      '2027-01-04T09:00:00.000Z',
    );
    expect(() => addDays(new Date(), -1, LrDeadlineMode.CALENDAR_DAYS)).toThrow(RangeError);
    expect(() => addDays(new Date(), 1.5, LrDeadlineMode.CALENDAR_DAYS)).toThrow(RangeError);
  });
  it('não altera a data de entrada', () => {
    const from = d('2027-01-08T09:00:00Z');
    addDays(from, 3, LrDeadlineMode.BUSINESS_DAYS);
    expect(from.toISOString()).toBe('2027-01-08T09:00:00.000Z');
  });
});

describe('deadlineRisk', () => {
  const now = d('2027-03-10T12:00:00Z');
  it('classifica cumprido, em pausa, atrasado, em risco e dentro do prazo', () => {
    expect(
      deadlineRisk({ dueAt: d('2027-03-01T00:00:00Z'), doneAt: now, pausedAt: null }, now, 3),
    ).toBe('DONE');
    expect(
      deadlineRisk({ dueAt: d('2027-03-01T00:00:00Z'), doneAt: null, pausedAt: now }, now, 3),
    ).toBe('PAUSED');
    expect(
      deadlineRisk({ dueAt: d('2027-03-09T00:00:00Z'), doneAt: null, pausedAt: null }, now, 3),
    ).toBe('OVERDUE');
    expect(
      deadlineRisk({ dueAt: d('2027-03-12T00:00:00Z'), doneAt: null, pausedAt: null }, now, 3),
    ).toBe('AT_RISK');
    expect(
      deadlineRisk({ dueAt: d('2027-03-30T00:00:00Z'), doneAt: null, pausedAt: null }, now, 3),
    ).toBe('ON_TRACK');
  });
});

describe('resumeDueAt', () => {
  it('devolve ao prazo o tempo que esteve parado', () => {
    const out = resumeDueAt(
      d('2027-03-20T00:00:00Z'),
      d('2027-03-10T00:00:00Z'),
      d('2027-03-13T00:00:00Z'),
    );
    expect(out.toISOString()).toBe('2027-03-23T00:00:00.000Z');
  });
  it('relógio atrasado não encurta o prazo', () => {
    const out = resumeDueAt(
      d('2027-03-20T00:00:00Z'),
      d('2027-03-10T00:00:00Z'),
      d('2027-03-09T00:00:00Z'),
    );
    expect(out.toISOString()).toBe('2027-03-20T00:00:00.000Z');
  });
});

describe('prescriptionDate', () => {
  const k = d('2027-01-01T00:00:00Z');
  it('usa os dias do tipo de infração, senão os da definição geral', () => {
    expect(prescriptionDate(k, 30, 90)?.toISOString()).toBe('2027-01-31T00:00:00.000Z');
    expect(prescriptionDate(k, null, 90)?.toISOString()).toBe('2027-04-01T00:00:00.000Z');
  });
  it('sem configuração não inventa prazo legal', () => {
    expect(prescriptionDate(k, null, null)).toBeNull();
    expect(prescriptionDate(k, undefined, undefined)).toBeNull();
  });
});

describe('responsePeriodElapsed', () => {
  it('só considera terminado se houver prazo e já tiver passado', () => {
    const now = d('2027-03-10T00:00:00Z');
    expect(responsePeriodElapsed(null, now)).toBe(false);
    expect(responsePeriodElapsed(d('2027-03-11T00:00:00Z'), now)).toBe(false);
    expect(responsePeriodElapsed(d('2027-03-09T00:00:00Z'), now)).toBe(true);
  });
});

describe('addDays com feriados', () => {
  const hol = new Set(['2027-01-05']); // terça-feira

  it('um feriado a meio não conta como dia útil', () => {
    // segunda 04 + 2 úteis: sem feriado = quarta 06; com feriado na terça 05 = quinta 07
    expect(addDays(d('2027-01-04T09:00:00Z'), 2, LrDeadlineMode.BUSINESS_DAYS).toISOString()).toBe(
      '2027-01-06T09:00:00.000Z',
    );
    expect(
      addDays(d('2027-01-04T09:00:00Z'), 2, LrDeadlineMode.BUSINESS_DAYS, hol).toISOString(),
    ).toBe('2027-01-07T09:00:00.000Z');
  });

  it('feriado à sexta junta-se ao fim de semana', () => {
    const fri = new Set(['2027-01-08']);
    expect(
      addDays(d('2027-01-07T09:00:00Z'), 1, LrDeadlineMode.BUSINESS_DAYS, fri).toISOString(),
    ).toBe('2027-01-11T09:00:00.000Z');
  });

  it('em dias corridos os feriados não alteram nada', () => {
    expect(
      addDays(d('2027-01-04T09:00:00Z'), 3, LrDeadlineMode.CALENDAR_DAYS, hol).toISOString(),
    ).toBe('2027-01-07T09:00:00.000Z');
  });
});

describe('expandHolidays', () => {
  const from = d('2027-12-20T00:00:00Z');
  const to = d('2028-01-10T00:00:00Z');

  it('feriados fixos só contam dentro do intervalo', () => {
    const out = expandHolidays(
      [
        { date: d('2027-12-25T00:00:00Z'), recurring: false },
        { date: d('2027-06-01T00:00:00Z'), recurring: false },
      ],
      from,
      to,
    );
    expect([...out]).toEqual(['2027-12-25']);
  });

  it('feriados recorrentes repetem-se em cada ano do intervalo, mesmo atravessando o ano', () => {
    const out = expandHolidays(
      [
        { date: d('2020-12-25T00:00:00Z'), recurring: true },
        { date: d('2019-01-01T00:00:00Z'), recurring: true },
      ],
      from,
      to,
    );
    expect([...out].sort()).toEqual(['2027-12-25', '2028-01-01']);
  });
});
