// src/integrations/lib/iban.ts
// Validação de IBAN (ISO 13616, módulo 97) com a regra de Angola (AO + 23 dígitos = 25 caracteres).
const LENGTHS: Record<string, number> = { AO: 25, PT: 25, MZ: 25, CV: 25, ST: 25, GW: 25 };

export function normalizeIban(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

export function isValidIban(raw: string): boolean {
  const iban = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const expected = LENGTHS[iban.slice(0, 2)];
  if (expected && iban.length !== expected) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const digits = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** AO06 0040 … → "AO06 **** **** **** **** 1234" (para listas; o IBAN completo nunca vai ao ecrã). */
export function maskIban(raw: string): string {
  const iban = normalizeIban(raw);
  if (iban.length < 8) return '••••';
  return `${iban.slice(0, 4)} •••• •••• ${iban.slice(-4)}`;
}

function mod97(numeric: string): number {
  let rem = 0;
  for (const d of numeric) rem = (rem * 10 + Number(d)) % 97;
  return rem;
}

/** NIB angolano (21 dígitos) → IBAN (AO + 2 dígitos de controlo + NIB). `null` se o NIB não tem 21 dígitos. */
export function ibanFromNib(rawNib: string): string | null {
  const nib = rawNib.replace(/[\s.-]/g, '');
  if (!/^\d{21}$/.test(nib)) return null;
  const check = 98 - mod97(`${nib}1024` + '00'); // AO → 10 24
  return `AO${String(check).padStart(2, '0')}${nib}`;
}

/** IBAN utilizável de uma conta guardada: o IBAN se válido, senão o derivado do NIB. */
export function resolveIban(
  iban: string | null | undefined,
  nib: string | null | undefined,
): string | null {
  if (iban && isValidIban(iban)) return normalizeIban(iban);
  if (nib) {
    if (isValidIban(nib)) return normalizeIban(nib);
    const derived = ibanFromNib(nib);
    if (derived && isValidIban(derived)) return derived;
  }
  return null;
}
