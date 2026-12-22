// src/integrations/lib/bio.ts
// Utilitários da integração biométrica (§19.11): hash de deduplicação, tokens de dispositivo e
// conversão da hora do relógio (fuso do dispositivo) para o dia/hora civil.
import { createHash, randomBytes } from 'crypto';

export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

export function eventHash(deviceId: string, deviceUserId: string, occurredAt: Date): string {
  // Ao segundo: relógios que reenviam a mesma marcação com milissegundos diferentes não duplicam.
  const sec = Math.floor(occurredAt.getTime() / 1000);
  return sha256(`${deviceId}|${deviceUserId}|${sec}`);
}

export function newToken(prefix: string): { raw: string; hash: string; preview: string } {
  const raw = `${prefix}_${randomBytes(24).toString('base64url')}`;
  return { raw, hash: sha256(raw), preview: raw.slice(0, prefix.length + 5) };
}

export interface LocalParts {
  ymd: string;
  hhmm: string;
  minutes: number;
}

export function localParts(date: Date, timeZone: string): LocalParts {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
  } catch {
    tz = 'Africa/Luanda';
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (t: string) => parts.find(p => p.type === t)?.value ?? '00';
  const hh = get('hour');
  const mm = get('minute');
  return {
    ymd: `${get('year')}-${get('month')}-${get('day')}`,
    hhmm: `${hh}:${mm}`,
    minutes: Number(hh) * 60 + Number(mm),
  };
}
