// src/labour-relations/disciplinary/lr-disciplinary.rules.ts
// Regras PURAS do procedimento disciplinar (11.2): transições de estado e cálculo de prazos.
// Nenhum número legal está aqui: os prazos vêm de LrSettings (configuração por tenant).
import { LrDeadlineMode, LrDisciplinaryStatus as S } from '@prisma/client';

const DAY_MS = 86_400_000;

/** Mapa de transições válidas. A anulação (VOIDED) é tratada à parte, a partir de qualquer estado aberto. */
const TRANSITIONS: Record<S, readonly S[]> = {
  [S.OPEN]: [S.PRELIMINARY, S.ARCHIVED],
  [S.PRELIMINARY]: [S.INSTRUCTION, S.ARCHIVED],
  [S.INSTRUCTION]: [S.CHARGE_ISSUED, S.ARCHIVED],
  [S.CHARGE_ISSUED]: [S.DEFENSE],
  [S.DEFENSE]: [S.DECISION],
  [S.DECISION]: [S.DECIDED, S.ARCHIVED],
  [S.DECIDED]: [S.APPEAL, S.CLOSED],
  [S.APPEAL]: [S.CLOSED],
  [S.CLOSED]: [],
  [S.ARCHIVED]: [],
  [S.VOIDED]: [],
};

export const TERMINAL_STATUSES: readonly S[] = [S.CLOSED, S.ARCHIVED, S.VOIDED];

export function canTransition(from: S, to: S): boolean {
  if (to === S.VOIDED) return !TERMINAL_STATUSES.includes(from);
  return TRANSITIONS[from].includes(to);
}

export function isTerminal(status: S): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Dia civil em UTC no formato AAAA-MM-DD (chave dos feriados). */
export const ymdUtc = (d: Date): string => d.toISOString().slice(0, 10);

/**
 * Soma `days` a `from` em dias corridos ou úteis (seg–sex, em UTC). Em dias úteis, os dias
 * do conjunto `holidays` (AAAA-MM-DD, vindos do cadastro de feriados) também não contam.
 */
export function addDays(
  from: Date,
  days: number,
  mode: LrDeadlineMode,
  holidays: ReadonlySet<string> = new Set(),
): Date {
  if (!Number.isInteger(days) || days < 0) throw new RangeError('Número de dias inválido.');
  if (mode === LrDeadlineMode.CALENDAR_DAYS) return new Date(from.getTime() + days * DAY_MS);
  const out = new Date(from.getTime());
  let left = days;
  while (left > 0) {
    out.setUTCDate(out.getUTCDate() + 1);
    const dow = out.getUTCDay();
    if (dow !== 0 && dow !== 6 && !holidays.has(ymdUtc(out))) left--;
  }
  return out;
}

/**
 * Expande feriados (alguns recorrentes: repetem mês-dia todos os anos) para o conjunto de dias
 * AAAA-MM-DD do intervalo [from, to].
 */
export function expandHolidays(
  rows: { date: Date; recurring: boolean }[],
  from: Date,
  to: Date,
): Set<string> {
  const out = new Set<string>();
  const lo = ymdUtc(from);
  const hi = ymdUtc(to);
  for (const h of rows) {
    const ymd = ymdUtc(h.date);
    if (!h.recurring) {
      if (ymd >= lo && ymd <= hi) out.add(ymd);
      continue;
    }
    for (let y = from.getUTCFullYear(); y <= to.getUTCFullYear(); y++) {
      const day = `${y}-${ymd.slice(5)}`;
      if (day >= lo && day <= hi) out.add(day);
    }
  }
  return out;
}

export type DeadlineRisk = 'DONE' | 'PAUSED' | 'OVERDUE' | 'AT_RISK' | 'ON_TRACK';

/** Estado de um prazo; `reminderDays` vem de LrSettings.reminderDaysBeforeDue. */
export function deadlineRisk(
  d: { dueAt: Date; doneAt: Date | null; pausedAt: Date | null },
  now: Date,
  reminderDays: number,
): DeadlineRisk {
  if (d.doneAt) return 'DONE';
  if (d.pausedAt) return 'PAUSED';
  if (d.dueAt.getTime() < now.getTime()) return 'OVERDUE';
  if (d.dueAt.getTime() - now.getTime() <= reminderDays * DAY_MS) return 'AT_RISK';
  return 'ON_TRACK';
}

/** Ao retomar um prazo pausado, o tempo parado é devolvido ao prazo. */
export function resumeDueAt(dueAt: Date, pausedAt: Date, now: Date): Date {
  return new Date(dueAt.getTime() + Math.max(0, now.getTime() - pausedAt.getTime()));
}

/** Data de prescrição: conhecimento dos factos + dias (tipo de infração, senão definição geral). */
export function prescriptionDate(
  knowledgeAt: Date,
  typeDays: number | null | undefined,
  defaultDays: number | null | undefined,
): Date | null {
  const days = typeDays ?? defaultDays;
  return days == null ? null : new Date(knowledgeAt.getTime() + days * DAY_MS);
}

/** O prazo de defesa acabou (ou foi prorrogado e já passou)? */
export function responsePeriodElapsed(responseDueAt: Date | null, now: Date): boolean {
  return responseDueAt != null && responseDueAt.getTime() < now.getTime();
}
