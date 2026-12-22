// src/integrations/lib/money.ts
// Valores monetários em cêntimos inteiros (nunca float): soma exata e formatação estável.
export function toCents(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Valor monetário inválido');
  return Math.round(value * 100);
}

export function centsToString(cents: number, decimal: ',' | '.' = '.'): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const s = `${Math.floor(abs / 100)}${decimal}${String(abs % 100).padStart(2, '0')}`;
  return sign + s;
}

/** Aceita "1234.56", "1234,56" ou número; devolve cêntimos ou null se inválido. */
export function parseMoneyToCents(raw: string | number): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? toCents(raw) : null;
  const s = raw.trim().replace(/\s/g, '');
  if (!/^-?\d+([.,]\d{1,2})?$/.test(s)) return null;
  return toCents(Number(s.replace(',', '.')));
}
