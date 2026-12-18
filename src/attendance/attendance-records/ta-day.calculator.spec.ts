import { AttEntryType } from '@prisma/client';
import { EntryLike } from '../core/ta-entries';
import { ResolvedScheduleDay } from '../schedules/ta-schedule.resolver';
import { DayCalcInput, calculateDay } from './ta-day.calculator';

const tz = 'Africa/Luanda'; // UTC+1: 08:00 local = 07:00Z
let seq = 0;
const at = (type: AttEntryType, hhmmUtc: string, date = '2027-01-04'): EntryLike => ({
  id: `x${++seq}`,
  type,
  occurredAt: new Date(`${date}T${hhmmUtc}:00Z`),
  correctsId: null,
  isVoid: false,
});

const fixed: ResolvedScheduleDay = {
  scheduleId: 's',
  scheduleName: 'Fixo',
  type: 'FIXED',
  assignmentId: 'a',
  scope: 'COMPANY',
  weekday: 1,
  isWorkday: true,
  startTime: '08:00',
  endTime: '17:00',
  crossesMidnight: false,
  breakMinutes: 60,
  breakPaid: false,
  expectedMinutes: 480,
  toleranceMinutes: 10,
  roundingMinutes: null,
  breakDeductionMode: 'NONE',
  minDailyMinutes: null,
  minWeeklyMinutes: null,
  flexStartFrom: null,
  flexStartTo: null,
};

function input(over: Partial<DayCalcInput>): DayCalcInput {
  return {
    date: '2027-01-04',
    today: '2027-01-10',
    now: new Date('2027-01-10T12:00:00Z'),
    settings: {
      timezone: tz,
      lateToleranceMinutes: 10,
      earlyLeaveToleranceMin: 0,
      roundingMinutes: 0,
    },
    schedule: fixed,
    shift: null,
    isHoliday: false,
    leave: null,
    validatedAbsence: false,
    entries: [],
    justification: null,
    ...over,
  };
}

const fullDay = [
  at('CLOCK_IN', '07:00'),
  at('BREAK_START', '11:00'),
  at('BREAK_END', '12:00'),
  at('CLOCK_OUT', '16:00'),
];

describe('calculateDay', () => {
  it('dia completo → presente, 8h trabalhadas, saldo 0', () => {
    const r = calculateDay(input({ entries: fullDay }))!;
    expect(r.status).toBe('PRESENT');
    expect(r.workedMinutes).toBe(480);
    expect(r.balanceMinutes).toBe(0);
  });

  it('respeita a tolerância e conta o atraso para lá dela', () => {
    const within = calculateDay(
      input({ entries: [at('CLOCK_IN', '07:08'), at('CLOCK_OUT', '16:08')] }),
    )!;
    expect(within.lateMinutes).toBe(0);
    const late = calculateDay(
      input({ entries: [at('CLOCK_IN', '07:30'), at('CLOCK_OUT', '16:30')] }),
    )!;
    expect(late.status).toBe('LATE');
    expect(late.lateMinutes).toBe(30);
  });

  it('saída antecipada', () => {
    const r = calculateDay(
      input({ entries: [at('CLOCK_IN', '07:00'), at('CLOCK_OUT', '15:00')] }),
    )!;
    expect(r.status).toBe('EARLY_LEAVE');
    expect(r.earlyLeaveMinutes).toBe(60);
  });

  it('sem marcações num dia útil passado → falta injustificada (com desconto); justificada sem desconto se paga', () => {
    const f = calculateDay(input({}))!;
    expect(f.status).toBe('UNJUSTIFIED_ABSENCE');
    expect(f.unpaidAbsence).toBe(true);
    const paid = calculateDay(input({ justification: { id: 'j', kind: 'ABSENCE', paid: true } }))!;
    expect(paid.status).toBe('JUSTIFIED_ABSENCE');
    expect(paid.unpaidAbsence).toBe(false);
    const unpaid = calculateDay(
      input({ justification: { id: 'j', kind: 'ABSENCE', paid: false } }),
    )!;
    expect(unpaid.unpaidAbsence).toBe(true);
  });

  it('o dia de hoje só vira falta depois do fim do período previsto', () => {
    const early = calculateDay(
      input({ date: '2027-01-10', today: '2027-01-10', now: new Date('2027-01-10T08:00:00Z') }),
    );
    expect(early).toBeNull();
    const after = calculateDay(
      input({ date: '2027-01-10', today: '2027-01-10', now: new Date('2027-01-10T17:00:00Z') }),
    )!;
    expect(after.status).toBe('UNJUSTIFIED_ABSENCE');
  });

  it('feriado, folga e licença não geram falta; trabalhar em feriado gera extra', () => {
    expect(calculateDay(input({ isHoliday: true }))!.status).toBe('HOLIDAY');
    expect(calculateDay(input({ schedule: { ...fixed, isWorkday: false } }))!.status).toBe(
      'DAY_OFF',
    );
    expect(calculateDay(input({ leave: { factor: 1 } }))!.status).toBe('LEAVE');
    const worked = calculateDay(input({ isHoliday: true, entries: fullDay }))!;
    expect(worked.overtimeMinutes).toBe(480);
    expect(worked.dayType).toBe('HOLIDAY');
  });

  it('horas extra acima do previsto e saída em falta → incompleto', () => {
    const extra = calculateDay(
      input({ entries: [at('CLOCK_IN', '07:00'), at('CLOCK_OUT', '18:00')] }),
    )!;
    expect(extra.overtimeMinutes).toBe(660 - 480);
    const inc = calculateDay(input({ entries: [at('CLOCK_IN', '07:00')] }))!;
    expect(inc.status).toBe('INCOMPLETE');
    expect(inc.hasPending).toBe(true);
  });

  it('turno nocturno que atravessa a meia-noite', () => {
    const r = calculateDay(
      input({
        schedule: { ...fixed, startTime: null, endTime: null },
        shift: { kind: 'NIGHT', startTime: '22:00', endTime: '06:00', breakMinutes: 60 },
        entries: [at('CLOCK_IN', '21:00'), at('CLOCK_OUT', '05:00', '2027-01-05')],
      }),
    )!;
    expect(r.status).toBe('PRESENT');
    expect(r.workedMinutes).toBe(480);
    expect(r.expectedMinutes).toBe(420);
  });
});
