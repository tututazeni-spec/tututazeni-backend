// src/integrations/lib/files.ts
// Escrita de ficheiros delimitados para ERP/banco, com o separador configurado pelo conector e
// proteção contra injeção de fórmulas (reutiliza o saneador do módulo 20).
import { safeCell } from '../../administration/lib/csv';

export type Delimiter = ';' | ',' | '|' | '\t';

export function resolveDelimiter(raw: unknown): Delimiter {
  if (raw === 'TAB' || raw === '\t') return '\t';
  if (raw === ',' || raw === '|') return raw;
  return ';';
}

export function delimited(
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
  delimiter: Delimiter,
): string {
  const q = (v: unknown) => {
    const s = safeCell(v);
    return s.includes(delimiter) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(q).join(delimiter), ...rows.map(r => r.map(q).join(delimiter))];
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}
