// src/attendance/core/ta-entries.ts
// Lógica pura sobre marcações brutas (AttTimeEntry). As marcações são IMUTÁVEIS: uma correcção
// cria uma nova entrada que aponta para a original (`correctsId`); `isVoid` anula sem apagar.
import { AttEntryType } from '@prisma/client';

export interface EntryLike {
  id: string;
  type: AttEntryType;
  occurredAt: Date;
  localDate?: Date;
  correctsId: string | null;
  isVoid: boolean;
}

export type ClockState = 'OUT' | 'WORKING' | 'BREAK';

/** Janela máxima de uma sessão aberta antes de ser considerada esquecida (marcação em falta). */
export const MAX_OPEN_SESSION_MINUTES = 20 * 60;

/** Entradas efectivas: sem as que foram corrigidas/anuladas e sem as próprias anulações. */
export function effectiveEntries<T extends EntryLike>(entries: readonly T[]): T[] {
  const replaced = new Set(entries.map(e => e.correctsId).filter((v): v is string => !!v));
  return entries
    .filter(e => !e.isVoid && !replaced.has(e.id))
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}

/** Estado a partir da última marcação efectiva (uma sessão aberta há demasiado tempo conta como OUT). */
export function stateAt(entries: readonly EntryLike[], at: Date = new Date()): ClockState {
  const eff = effectiveEntries(entries).filter(e => e.occurredAt.getTime() <= at.getTime());
  const last = eff[eff.length - 1];
  if (!last || last.type === 'CLOCK_OUT') return 'OUT';
  const openMin = (at.getTime() - last.occurredAt.getTime()) / 60_000;
  if (openMin > MAX_OPEN_SESSION_MINUTES) return 'OUT';
  return last.type === 'BREAK_START' ? 'BREAK' : 'WORKING';
}

/** Próximas acções válidas para o estado. */
export function nextValidTypes(state: ClockState): AttEntryType[] {
  if (state === 'OUT') return ['CLOCK_IN'];
  if (state === 'WORKING') return ['BREAK_START', 'CLOCK_OUT'];
  return ['BREAK_END'];
}

/** Próxima marcação esperada (para inferir o tipo em importações sem tipo). */
export function inferNextType(state: ClockState): AttEntryType {
  return nextValidTypes(state)[state === 'WORKING' ? 1 : 0];
}

export interface Session {
  start: Date;
  end: Date | null;
  breaks: Array<{ start: Date; end: Date | null }>;
}

/**
 * Agrupa as marcações efectivas em sessões (entrada → saída) com os seus intervalos.
 * Marcações fora de sequência não se perdem: ficam em `anomalies` (apuramento → «Incompleto»).
 */
export function buildSessions(entries: readonly EntryLike[]): {
  sessions: Session[];
  anomalies: number;
} {
  const sessions: Session[] = [];
  let current: Session | null = null;
  let anomalies = 0;
  for (const e of effectiveEntries(entries)) {
    switch (e.type) {
      case 'CLOCK_IN':
        if (current) {
          anomalies++; // entrada sem saída anterior
          sessions.push(current);
        }
        current = { start: e.occurredAt, end: null, breaks: [] };
        break;
      case 'BREAK_START':
        if (!current) anomalies++;
        else if (current.breaks.length && !current.breaks[current.breaks.length - 1].end)
          anomalies++;
        else current.breaks.push({ start: e.occurredAt, end: null });
        break;
      case 'BREAK_END': {
        const open = current?.breaks[current.breaks.length - 1];
        if (!current || !open || open.end) anomalies++;
        else open.end = e.occurredAt;
        break;
      }
      case 'CLOCK_OUT':
        if (!current) anomalies++;
        else {
          current.end = e.occurredAt;
          sessions.push(current);
          current = null;
        }
        break;
    }
  }
  if (current) sessions.push(current);
  return { sessions, anomalies };
}

/** Minutos trabalhados nas sessões (sem os intervalos); uma sessão aberta conta até `now`. */
export function workedMinutesOf(sessions: readonly Session[], now: Date = new Date()): number {
  let total = 0;
  for (const s of sessions) {
    const cap = s.start.getTime() + MAX_OPEN_SESSION_MINUTES * 60_000;
    const end = s.end ?? new Date(Math.min(now.getTime(), cap));
    let ms = Math.max(0, end.getTime() - s.start.getTime());
    for (const b of s.breaks) {
      const bEnd = b.end ?? end;
      ms -= Math.max(0, Math.min(bEnd.getTime(), end.getTime()) - b.start.getTime());
    }
    total += Math.max(0, ms);
  }
  return Math.round(total / 60_000);
}

/** Minutos de intervalo registados nas sessões. */
export function breakMinutesOf(sessions: readonly Session[], now: Date = new Date()): number {
  let ms = 0;
  for (const s of sessions) {
    for (const b of s.breaks)
      ms += Math.max(0, (b.end ?? s.end ?? now).getTime() - b.start.getTime());
  }
  return Math.round(ms / 60_000);
}
