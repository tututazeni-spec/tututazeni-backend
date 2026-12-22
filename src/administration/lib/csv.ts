// src/administration/lib/csv.ts
// CSV mínimo e seguro para importação/exportação (§20.10 e §10): aspas, separador , ou ;,
// BOM, e proteção contra injeção de fórmulas (=, +, -, @) em ficheiros abertos no Excel.

/** Células que começam por estes caracteres são interpretadas como fórmula pelo Excel/Sheets. */
const FORMULA_START = /^[=+\-@\t\r]/;
const NUMERIC = /^[+-]?\d+([.,]\d+)?$/;

/** true se a célula pode ser executada como fórmula (números com sinal não contam). */
export function isFormulaCell(value: string): boolean {
  const v = value.trim();
  if (!v || !FORMULA_START.test(v)) return false;
  return !NUMERIC.test(v);
}

/** Neutraliza uma célula de saída: prefixa um apóstrofo quando poderia ser lida como fórmula. */
export function safeCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const s =
    value instanceof Date
      ? value.toISOString()
      : typeof value === 'string'
        ? value
        : typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : '';
  return isFormulaCell(s) ? `'${s}` : s;
}

function quote(s: string): string {
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: readonly string[], rows: readonly (readonly unknown[])[]): string {
  const lines = [headers.map(h => quote(safeCell(h))).join(',')];
  for (const r of rows) lines.push(r.map(c => quote(safeCell(c))).join(','));
  // BOM para o Excel reconhecer UTF-8 (acentos).
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** Lê CSV (separador `,` ou `;` detetado na 1.ª linha). Devolve linhas de células. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some(c => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some(c => c.trim() !== '')) rows.push(row);
  return rows;
}

/** Converte linhas de células em objetos usando a 1.ª linha como cabeçalho (minúsculas, sem espaços). */
export function rowsToObjects(rows: string[][]): {
  headers: string[];
  items: Record<string, string>[];
} {
  if (rows.length === 0) return { headers: [], items: [] };
  const headers = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, ''));
  const items = rows.slice(1).map(r => {
    const o: Record<string, string> = {};
    headers.forEach((h, i) => {
      if (h) o[h] = (r[i] ?? '').trim();
    });
    return o;
  });
  return { headers, items };
}
