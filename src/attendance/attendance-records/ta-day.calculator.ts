// src/attendance/attendance-records/ta-day.calculator.ts
// Apuramento diário (puro, sem BD): transforma horário + marcações + ausências num AttDay.
// Todos os limites vêm do horário atribuído e das definições do tenant — nada fixo no código.
import { AttDayStatus, AttShiftKind } from '@prisma/client';
import { EntryLike, buildSessions, effectiveEntries, workedMinutesOf } from '../core/ta-entries';
import {
  Ymd,
  addDays,
  hhmmToMin,
  minutesBetween,
  roundMinutes,
  spanMinutes,
  zonedToUtc,
} from '../core/ta-time.util';
import { ResolvedScheduleDay } from '../schedules/ta-schedule.resolver';

export interface CalcSettings {
  timezone: string;
  lateToleranceMinutes: number;
  earlyLeaveToleranceMin: number;
  roundingMinutes: number;
}

/** Turno atribuído para o dia (substitui o horário-base quando existir). */
export interface ShiftInfo {
  kind: AttShiftKind;
  startTime: string;
  endTime: string;
  breakMinutes: number;
}

export interface DayCalcInput {
  date: Ymd;
  today: Ymd;
  now: Date;
  settings: CalcSettings;
  schedule: ResolvedScheduleDay | null;
  shift: ShiftInfo | null;
  isHoliday: boolean;
  /** Férias/licença aprovada (vinda do AbsenceProvider). `factor` 1 = dia completo, 0.5 = meio dia. */
  leave: { factor: number } | null;
  /** Falta já validada no módulo de Ausências (conta como justificada). */
  validatedAbsence: boolean;
  entries: readonly EntryLike[];
  /** Justificação aprovada neste módulo (com ou sem impacto remuneratório). */
  justification: { id: string; kind: string; paid: boolean } | null;
}

export interface DayCalcResult {
  status: AttDayStatus;
  expectedMinutes: number;
  workedMinutes: number;
  breakMinutes: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  overtimeMinutes: number;
  balanceMinutes: number;
  firstIn: Date | null;
  lastOut: Date | null;
  hasPending: boolean;
  unpaidAbsence: boolean;
  justificationId: string | null;
  /** Tipo do dia para classificar horas extra (fase 8.8). */
  dayType: 'WORKDAY' | 'REST_DAY' | 'HOLIDAY';
}

const EMPTY: Omit<DayCalcResult, 'status' | 'dayType'> = {
  expectedMinutes: 0,
  workedMinutes: 0,
  breakMinutes: 0,
  lateMinutes: 0,
  earlyLeaveMinutes: 0,
  overtimeMinutes: 0,
  balanceMinutes: 0,
  firstIn: null,
  lastOut: null,
  hasPending: false,
  unpaidAbsence: false,
  justificationId: null,
};

/** Janela prevista do dia (instantes UTC) — fim no dia seguinte quando o turno atravessa a meia-noite. */
export function plannedWindow(
  date: Ymd,
  startTime: string,
  endTime: string,
  tz: string,
): { start: Date; end: Date } {
  const startMin = hhmmToMin(startTime);
  const start = zonedToUtc(date, startMin, tz);
  const end = zonedToUtc(date, startMin + spanMinutes(startTime, endTime), tz);
  return { start, end };
}

export function calculateDay(input: DayCalcInput): DayCalcResult | null {
  const { date, today, now, settings, schedule, shift } = input;
  if (date > today) return null;

  const eff = effectiveEntries(input.entries);
  const { sessions, anomalies } = buildSessions(eff);
  const hasEntries = eff.length > 0;
  const firstIn = eff.find(e => e.type === 'CLOCK_IN')?.occurredAt ?? null;
  const lastOut = [...eff].reverse().find(e => e.type === 'CLOCK_OUT')?.occurredAt ?? null;
  const openSession = sessions.some(s => !s.end);
  const isPast = date < today;

  // ── Janela e minutos previstos ────────────────────────────────────────────
  let startTime: string | null = schedule?.startTime ?? null;
  let endTime: string | null = schedule?.endTime ?? null;
  let expected = schedule?.isWorkday ? schedule.expectedMinutes : 0;
  let breakPaid = schedule?.breakPaid ?? false;
  let scheduledBreak = schedule?.breakMinutes ?? 0;
  let isWorkday = !!schedule?.isWorkday;
  if (shift) {
    if (shift.kind === 'OFF') {
      isWorkday = false;
      expected = 0;
    } else {
      isWorkday = true;
      startTime = shift.startTime;
      endTime = shift.endTime;
      scheduledBreak = shift.breakMinutes;
      breakPaid = false;
      expected = Math.max(0, spanMinutes(shift.startTime, shift.endTime) - shift.breakMinutes);
    }
  }
  const exempt = schedule?.type === 'EXEMPT' && !shift;
  if (exempt) expected = 0;
  if (input.leave && input.leave.factor < 1)
    expected = Math.round(expected * (1 - input.leave.factor));

  // ── Horas trabalhadas ─────────────────────────────────────────────────────
  const incomplete = hasEntries && ((openSession && isPast) || anomalies > 0);
  const closedOnly = sessions.filter(s => s.end);
  const base = isPast && openSession ? closedOnly : sessions;
  let worked = workedMinutesOf(base, now);
  let breaks = base.reduce(
    (acc, s) =>
      acc + s.breaks.reduce((a, b) => a + (b.end ? minutesBetween(b.start, b.end) : 0), 0),
    0,
  );
  if (breakPaid) worked += breaks;
  if (
    schedule?.breakDeductionMode === 'AUTO_DEDUCT' &&
    breaks === 0 &&
    worked > scheduledBreak * 2
  ) {
    worked = Math.max(0, worked - scheduledBreak);
    breaks = scheduledBreak;
  }
  worked = roundMinutes(worked, schedule?.roundingMinutes ?? settings.roundingMinutes);

  const dayType: DayCalcResult['dayType'] = input.isHoliday
    ? 'HOLIDAY'
    : isWorkday
      ? 'WORKDAY'
      : 'REST_DAY';
  const result = (status: AttDayStatus, extra: Partial<DayCalcResult> = {}): DayCalcResult => ({
    ...EMPTY,
    status,
    dayType,
    firstIn,
    lastOut,
    breakMinutes: breaks,
    workedMinutes: worked,
    justificationId: input.justification?.id ?? null,
    ...extra,
  });

  // ── Dias sem expectativa de trabalho ──────────────────────────────────────
  if (input.leave && input.leave.factor >= 1) {
    return result('LEAVE', { overtimeMinutes: 0, hasPending: incomplete });
  }
  if (input.isHoliday || !isWorkday) {
    const status: AttDayStatus = input.isHoliday ? 'HOLIDAY' : 'DAY_OFF';
    if (!hasEntries) return result(status);
    // Trabalho em feriado/descanso: tudo é trabalho extraordinário (pendente de aprovação em 8.8).
    return result('PRESENT', {
      overtimeMinutes: incomplete ? 0 : worked,
      balanceMinutes: incomplete ? 0 : worked,
      hasPending: incomplete,
    });
  }
  if (!schedule && !shift) {
    // Sem horário atribuído: regista a presença mas não há previsto nem faltas.
    return hasEntries ? result('PRESENT', { hasPending: incomplete }) : null;
  }

  // ── Dia de trabalho ───────────────────────────────────────────────────────
  const window =
    startTime && endTime ? plannedWindow(date, startTime, endTime, settings.timezone) : null;

  if (!hasEntries) {
    if (exempt) return null;
    // O dia de hoje só passa a falta depois de terminar o período previsto.
    if (!isPast && (!window || now < window.end)) return null;
    if (input.justification || input.validatedAbsence) {
      const paid = input.justification ? input.justification.paid : true;
      return result('JUSTIFIED_ABSENCE', {
        expectedMinutes: expected,
        balanceMinutes: paid ? 0 : -expected,
        unpaidAbsence: !paid,
      });
    }
    return result('UNJUSTIFIED_ABSENCE', {
      expectedMinutes: expected,
      balanceMinutes: -expected,
      unpaidAbsence: true,
    });
  }

  // Atraso / saída antecipada (horário fixo ou por turnos; o flexível só tem janela de entrada).
  const tolLate = schedule?.toleranceMinutes ?? settings.lateToleranceMinutes;
  const tolEarly = settings.earlyLeaveToleranceMin;
  let late = 0;
  let early = 0;
  if (window && firstIn && !exempt) {
    const flexible = schedule?.type === 'FLEXIBLE' && !shift;
    const limit =
      flexible && schedule?.flexStartTo
        ? zonedToUtc(date, hhmmToMin(schedule.flexStartTo), settings.timezone)
        : window.start;
    const delay = minutesBetween(limit, firstIn);
    if (delay > tolLate) late = firstIn.getTime() > limit.getTime() ? delay : 0;
    if (!flexible && lastOut && !incomplete) {
      const missing = minutesBetween(lastOut, window.end);
      if (lastOut.getTime() < window.end.getTime() && missing > tolEarly) early = missing;
    }
  }

  let balance = incomplete ? 0 : worked - expected;
  const justified = !!input.justification?.paid;
  if (justified && balance < 0) balance = 0;
  const overtime = !incomplete && !exempt && balance > settings.lateToleranceMinutes ? balance : 0;

  let status: AttDayStatus = 'PRESENT';
  if (incomplete) status = 'INCOMPLETE';
  else if (late > 0) status = 'LATE';
  else if (early > 0) status = 'EARLY_LEAVE';

  return result(status, {
    expectedMinutes: expected,
    lateMinutes: late,
    earlyLeaveMinutes: early,
    overtimeMinutes: overtime,
    balanceMinutes: balance,
    hasPending: incomplete,
  });
}

/** Dia seguinte de calendário (utilitário para quem precisa da janela noite→manhã). */
export function nextDay(d: Ymd): Ymd {
  return addDays(d, 1);
}
