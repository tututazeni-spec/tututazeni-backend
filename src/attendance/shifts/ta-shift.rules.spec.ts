import { ShiftDay, validateShiftDays } from './ta-shift.rules';

const cfg = { minRestMinutes: 660, maxConsecutiveDays: 6, weeklyMaxMinutes: 2640 };
const morning = (date: string): ShiftDay => ({
  date,
  start: '06:00',
  end: '14:00',
  breakMinutes: 0,
  kind: 'MORNING',
});
const night = (date: string): ShiftDay => ({
  date,
  start: '22:00',
  end: '06:00',
  breakMinutes: 0,
  kind: 'NIGHT',
});
const off = (date: string): ShiftDay => ({
  date,
  start: null,
  end: null,
  breakMinutes: 0,
  kind: 'OFF',
});

describe('validateShiftDays', () => {
  it('sem violações numa escala equilibrada', () => {
    expect(
      validateShiftDays([morning('2027-01-04'), morning('2027-01-05'), off('2027-01-06')], cfg),
    ).toEqual([]);
  });

  it('detecta descanso insuficiente entre noite e manhã seguinte (turno atravessa a meia-noite)', () => {
    // Noite 04→05 termina às 06:00 de dia 5; manhã de dia 5 começa às 06:00 → 0 h de descanso.
    const v = validateShiftDays([night('2027-01-04'), morning('2027-01-05')], cfg);
    expect(v.map(x => x.rule)).toContain('MIN_REST');
    expect(v[0].date).toBe('2027-01-05');
  });

  it('detecta mais de 6 dias consecutivos', () => {
    const days = ['04', '05', '06', '07', '08', '09', '10'].map(d => morning(`2027-01-${d}`));
    const v = validateShiftDays(days, cfg);
    expect(v.filter(x => x.rule === 'MAX_CONSECUTIVE')).toHaveLength(1);
  });

  it('detecta horas semanais acima do limite configurado', () => {
    const long = (d: string): ShiftDay => ({
      date: d,
      start: '07:00',
      end: '19:00',
      breakMinutes: 60,
      kind: 'MORNING',
    });
    const days = ['04', '05', '06', '07', '08'].map(d => long(`2027-01-${d}`)); // 5 × 11 h = 55 h
    const v = validateShiftDays(days, cfg);
    expect(v.some(x => x.rule === 'WEEKLY_HOURS')).toBe(true);
  });
});
