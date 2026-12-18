import {
  addDays,
  crossesMidnight,
  eachDay,
  localDateOf,
  nightMinutes,
  spanMinutes,
  weekdayOf,
  zonedToUtc,
} from './ta-time.util';

describe('ta-time.util', () => {
  it('calcula o dia civil no fuso do tenant (e não em UTC)', () => {
    // 23:30 UTC de 31/12 já é 00:30 de 1/1 em Luanda (UTC+1).
    expect(localDateOf(new Date('2026-12-31T23:30:00Z'), 'Africa/Luanda')).toBe('2027-01-01');
    expect(localDateOf(new Date('2026-12-31T23:30:00Z'), 'UTC')).toBe('2026-12-31');
  });

  it('converte hora local para UTC', () => {
    expect(zonedToUtc('2027-01-04', 8 * 60, 'Africa/Luanda').toISOString()).toBe(
      '2027-01-04T07:00:00.000Z',
    );
  });

  it('percorre dias e semanas', () => {
    expect(eachDay('2027-01-30', '2027-02-02')).toEqual([
      '2027-01-30',
      '2027-01-31',
      '2027-02-01',
      '2027-02-02',
    ]);
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(weekdayOf('2027-01-04')).toBe(1); // segunda-feira
  });

  it('trata turnos que atravessam a meia-noite', () => {
    expect(spanMinutes('22:00', '06:00')).toBe(480);
    expect(crossesMidnight('22:00', '06:00')).toBe(true);
    expect(crossesMidnight('08:00', '17:00')).toBe(false);
  });

  it('conta minutos nocturnos (janela 20:00–06:00)', () => {
    // 22:00 → 06:00 do dia seguinte = 8h, todas nocturnas.
    expect(nightMinutes(22 * 60, 30 * 60, '20:00', '06:00')).toBe(480);
    // 08:00 → 17:00 = nenhuma.
    expect(nightMinutes(8 * 60, 17 * 60, '20:00', '06:00')).toBe(0);
    // 18:00 → 22:00 = 2h nocturnas.
    expect(nightMinutes(18 * 60, 22 * 60, '20:00', '06:00')).toBe(120);
  });
});
