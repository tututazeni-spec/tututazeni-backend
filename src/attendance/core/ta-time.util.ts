// src/attendance/core/ta-time.util.ts
// Funções puras de datas/horas. Regra do módulo: timestamps em UTC; o «dia» de trabalho é
// sempre o dia civil NO FUSO DO TENANT (nunca `new Date().getDate()` solto). Durações em minutos.

export type Ymd = string; // 'YYYY-MM-DD'

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isYmd(v: string): boolean {
  return YMD_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
}

export function isHhmm(v: string): boolean {
  return HHMM_RE.test(v);
}

/** 'HH:mm' → minutos desde a meia-noite. */
export function hhmmToMin(v: string): number {
  const [h, m] = v.split(':').map(Number);
  return h * 60 + m;
}

export function minToHhmm(min: number): string {
  const n = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/** Data de calendário (coluna @db.Date) a partir de 'YYYY-MM-DD' — sempre UTC 00:00. */
export function ymdToDate(ymd: Ymd): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

export function dateToYmd(d: Date): Ymd {
  return d.toISOString().slice(0, 10);
}

export function addDays(ymd: Ymd, days: number): Ymd {
  const d = ymdToDate(ymd);
  d.setUTCDate(d.getUTCDate() + days);
  return dateToYmd(d);
}

/** Todos os dias de [from, to] (inclusivo). */
export function eachDay(from: Ymd, to: Ymd): Ymd[] {
  const out: Ymd[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 0 = domingo … 6 = sábado, para um dia de calendário. */
export function weekdayOf(ymd: Ymd): number {
  return ymdToDate(ymd).getUTCDay();
}

/** Diferença em dias entre dois dias de calendário (b - a). */
export function diffDays(a: Ymd, b: Ymd): number {
  return Math.round((ymdToDate(b).getTime() - ymdToDate(a).getTime()) / 86_400_000);
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = formatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatterCache.set(tz, f);
  }
  return f;
}

interface ZonedParts {
  ymd: Ymd;
  minuteOfDay: number;
}

/** Dia civil e minuto do dia de um instante no fuso indicado. */
export function zonedParts(instant: Date, tz: string): ZonedParts {
  const p: Record<string, string> = {};
  for (const part of partsFormatter(tz).formatToParts(instant)) p[part.type] = part.value;
  return {
    ymd: `${p.year}-${p.month}-${p.day}`,
    minuteOfDay: Number(p.hour) * 60 + Number(p.minute),
  };
}

export function localDateOf(instant: Date, tz: string): Ymd {
  return zonedParts(instant, tz).ymd;
}

/** Desfasamento (ms) do fuso face a UTC num dado instante. */
function tzOffsetMs(instant: Date, tz: string): number {
  const p: Record<string, string> = {};
  for (const part of partsFormatter(tz).formatToParts(instant)) p[part.type] = part.value;
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Instante UTC de uma hora local ('YYYY-MM-DD' + minutos do dia) no fuso do tenant. */
export function zonedToUtc(ymd: Ymd, minuteOfDay: number, tz: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minuteOfDay, 0);
  let result = guess - tzOffsetMs(new Date(guess), tz);
  // 2.ª passagem: corrige transições de hora de verão (Africa/Luanda não tem, mas é configurável).
  result = guess - tzOffsetMs(new Date(result), tz);
  return new Date(result);
}

/** Minutos entre dois instantes (arredondados ao minuto, nunca negativos). */
export function minutesBetween(a: Date, b: Date): number {
  return Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));
}

/** Duração em minutos de um intervalo 'HH:mm'→'HH:mm' que pode atravessar a meia-noite. */
export function spanMinutes(start: string, end: string): number {
  const s = hhmmToMin(start);
  const e = hhmmToMin(end);
  return e > s ? e - s : e + 1440 - s;
}

/** true quando o fim é «no dia seguinte» (turno que atravessa a meia-noite). */
export function crossesMidnight(start: string, end: string): boolean {
  return hhmmToMin(end) <= hhmmToMin(start);
}

/** Arredonda minutos ao múltiplo indicado (0/1 = sem arredondamento). */
export function roundMinutes(min: number, step: number): number {
  if (!step || step <= 1) return min;
  return Math.round(min / step) * step;
}

/** Intersecção, em minutos, entre [aStart,aEnd) e [bStart,bEnd). */
export function overlapMinutes(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
}

/**
 * Minutos nocturnos num intervalo [startMin, endMin) do dia (endMin pode passar de 1440).
 * `nightStart`/`nightEnd` vêm da configuração (ex.: 20:00–06:00).
 */
export function nightMinutes(
  startMin: number,
  endMin: number,
  nightStart: string,
  nightEnd: string,
): number {
  const ns = hhmmToMin(nightStart);
  const ne = hhmmToMin(nightEnd);
  // Janelas nocturnas ao longo de dois dias consecutivos.
  const windows: Array<[number, number]> =
    ne > ns
      ? [
          [ns, ne],
          [ns + 1440, ne + 1440],
        ]
      : [
          [0, ne],
          [ns, ne + 1440],
          [ns + 1440, 2880],
        ];
  return windows.reduce((acc, [a, b]) => acc + overlapMinutes(startMin, endMin, a, b), 0);
}
