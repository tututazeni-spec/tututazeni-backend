// src/attendance/shifts/ta-shift.rules.ts
// Validação (pura) das regras de turnos: descanso mínimo entre turnos, máximo de dias consecutivos
// e máximo de horas por semana. Os limites vêm sempre da configuração legal do tenant.
import { AttShiftKind } from '@prisma/client';
import { Ymd, addDays, diffDays, hhmmToMin, spanMinutes, weekdayOf } from '../core/ta-time.util';

export interface ShiftDay {
  date: Ymd;
  /** null = folga/sem turno de trabalho. */
  start: string | null;
  end: string | null;
  breakMinutes: number;
  kind: AttShiftKind | null;
}

export interface ShiftRuleConfig {
  minRestMinutes: number;
  maxConsecutiveDays: number;
  weeklyMaxMinutes: number;
}

export type ShiftRule = 'MIN_REST' | 'MAX_CONSECUTIVE' | 'WEEKLY_HOURS';

export interface ShiftViolation {
  date: Ymd;
  rule: ShiftRule;
  message: string;
}

const WORKING: ReadonlySet<AttShiftKind | null> = new Set([
  'MORNING',
  'AFTERNOON',
  'NIGHT',
] as AttShiftKind[]);

function isWork(d: ShiftDay): boolean {
  return !!d.start && !!d.end && d.kind !== null && WORKING.has(d.kind);
}

function workMinutes(d: ShiftDay): number {
  return d.start && d.end ? Math.max(0, spanMinutes(d.start, d.end) - d.breakMinutes) : 0;
}

/** Minutos desde o dia de referência até ao início/fim do turno (fim pode passar a meia-noite). */
function absStart(d: ShiftDay, ref: Ymd): number {
  return diffDays(ref, d.date) * 1440 + hhmmToMin(d.start as string);
}

function absEnd(d: ShiftDay, ref: Ymd): number {
  return absStart(d, ref) + spanMinutes(d.start as string, d.end as string);
}

function mondayOf(ymd: Ymd): Ymd {
  const wd = weekdayOf(ymd); // 0 = domingo
  return addDays(ymd, -((wd + 6) % 7));
}

export function validateShiftDays(
  days: readonly ShiftDay[],
  cfg: ShiftRuleConfig,
): ShiftViolation[] {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  const out: ShiftViolation[] = [];
  const work = sorted.filter(isWork);
  if (work.length === 0) return out;
  const ref = work[0].date;

  // Descanso mínimo entre turnos consecutivos.
  for (let i = 1; i < work.length; i++) {
    const gap = absStart(work[i], ref) - absEnd(work[i - 1], ref);
    if (gap < cfg.minRestMinutes) {
      out.push({
        date: work[i].date,
        rule: 'MIN_REST',
        message: `Descanso de ${Math.max(0, Math.round((gap / 60) * 10) / 10)} h entre turnos (mínimo ${Math.round((cfg.minRestMinutes / 60) * 10) / 10} h).`,
      });
    }
  }

  // Dias consecutivos de trabalho.
  let run = 1;
  for (let i = 1; i < work.length; i++) {
    run = diffDays(work[i - 1].date, work[i].date) === 1 ? run + 1 : 1;
    if (run === cfg.maxConsecutiveDays + 1) {
      out.push({
        date: work[i].date,
        rule: 'MAX_CONSECUTIVE',
        message: `Mais de ${cfg.maxConsecutiveDays} dias de trabalho seguidos.`,
      });
    }
  }

  // Horas por semana (segunda a domingo).
  const weeks = new Map<Ymd, { minutes: number; last: Ymd }>();
  for (const d of work) {
    const w = mondayOf(d.date);
    const cur = weeks.get(w) ?? { minutes: 0, last: d.date };
    cur.minutes += workMinutes(d);
    cur.last = d.date > cur.last ? d.date : cur.last;
    weeks.set(w, cur);
  }
  for (const [week, w] of weeks) {
    if (cfg.weeklyMaxMinutes > 0 && w.minutes > cfg.weeklyMaxMinutes) {
      out.push({
        date: w.last,
        rule: 'WEEKLY_HOURS',
        message: `${Math.round((w.minutes / 60) * 10) / 10} h na semana de ${week} (máximo ${Math.round((cfg.weeklyMaxMinutes / 60) * 10) / 10} h).`,
      });
    }
  }
  return out;
}
