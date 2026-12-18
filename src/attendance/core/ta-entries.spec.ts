import { AttEntryType } from '@prisma/client';
import {
  EntryLike,
  buildSessions,
  effectiveEntries,
  inferNextType,
  nextValidTypes,
  stateAt,
  workedMinutesOf,
} from './ta-entries';

let seq = 0;
function e(type: AttEntryType, iso: string, extra: Partial<EntryLike> = {}): EntryLike {
  return {
    id: `e${++seq}`,
    type,
    occurredAt: new Date(iso),
    correctsId: null,
    isVoid: false,
    ...extra,
  };
}

describe('ta-entries', () => {
  it('ignora as marcações corrigidas e anuladas (a original nunca se apaga)', () => {
    const original = e('CLOCK_IN', '2027-01-04T07:00:00Z');
    const corrected = e('CLOCK_IN', '2027-01-04T07:10:00Z', { correctsId: original.id });
    const voided = e('CLOCK_OUT', '2027-01-04T16:00:00Z');
    const voidMark = e('CLOCK_OUT', '2027-01-04T16:00:00Z', {
      correctsId: voided.id,
      isVoid: true,
    });
    const eff = effectiveEntries([original, corrected, voided, voidMark]);
    expect(eff.map(x => x.id)).toEqual([corrected.id]);
  });

  it('deduz o estado e as acções válidas', () => {
    const list = [e('CLOCK_IN', '2027-01-04T07:00:00Z')];
    expect(stateAt(list, new Date('2027-01-04T09:00:00Z'))).toBe('WORKING');
    expect(nextValidTypes('WORKING')).toEqual(['BREAK_START', 'CLOCK_OUT']);
    list.push(e('BREAK_START', '2027-01-04T10:00:00Z'));
    expect(stateAt(list, new Date('2027-01-04T10:05:00Z'))).toBe('BREAK');
    expect(nextValidTypes('BREAK')).toEqual(['BREAK_END']);
    expect(inferNextType('OUT')).toBe('CLOCK_IN');
  });

  it('uma sessão aberta há demasiado tempo passa a «fora» (saída esquecida)', () => {
    const list = [e('CLOCK_IN', '2027-01-04T07:00:00Z')];
    expect(stateAt(list, new Date('2027-01-05T07:00:00Z'))).toBe('OUT');
  });

  it('soma as horas trabalhadas sem os intervalos e trata turnos nocturnos', () => {
    const day = [
      e('CLOCK_IN', '2027-01-04T07:00:00Z'),
      e('BREAK_START', '2027-01-04T11:00:00Z'),
      e('BREAK_END', '2027-01-04T12:00:00Z'),
      e('CLOCK_OUT', '2027-01-04T16:00:00Z'),
    ];
    const { sessions, anomalies } = buildSessions(day);
    expect(anomalies).toBe(0);
    expect(workedMinutesOf(sessions)).toBe(8 * 60);

    const night = [e('CLOCK_IN', '2027-01-04T21:00:00Z'), e('CLOCK_OUT', '2027-01-05T05:00:00Z')];
    expect(workedMinutesOf(buildSessions(night).sessions)).toBe(8 * 60);
  });

  it('assinala marcações fora de sequência como anomalias', () => {
    const { anomalies } = buildSessions([e('CLOCK_OUT', '2027-01-04T16:00:00Z')]);
    expect(anomalies).toBe(1);
  });
});
