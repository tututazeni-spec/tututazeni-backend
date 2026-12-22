// src/administration/lib/template-render.ts
// Modelos (§20.9): só variáveis da lista permitida são renderizadas, valores escapados e HTML
// sanitizado (sem <script>, sem atributos on*, sem javascript:). Lógica pura, sem BD.

export type VariableCatalog = Readonly<Record<string, unknown>>;

const VAR = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function extractVariables(body: string): string[] {
  const out = new Set<string>();
  for (const m of body.matchAll(VAR)) out.add(m[1]);
  return [...out];
}

/** Variáveis usadas no texto que não constam da lista permitida. */
export function unknownVariables(body: string, allowed: VariableCatalog): string[] {
  return extractVariables(body).filter(v => !Object.prototype.hasOwnProperty.call(allowed, v));
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Substitui {{variavel}} por valores (escapados). Variáveis desconhecidas ficam vazias. */
export function renderTemplate(
  body: string,
  values: Readonly<Record<string, string | undefined>>,
  allowed: VariableCatalog,
): string {
  return body.replace(VAR, (_m, name: string) => {
    if (!Object.prototype.hasOwnProperty.call(allowed, name)) return '';
    return escapeHtml(values[name] ?? '');
  });
}

const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'strong',
  'b',
  'em',
  'i',
  'u',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'span',
  'div',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
  'img',
  'hr',
  'blockquote',
]);
const ALLOWED_ATTRS = new Set([
  'href',
  'src',
  'alt',
  'title',
  'class',
  'colspan',
  'rowspan',
  'align',
  'width',
  'height',
]);
const DROP_WITH_CONTENT =
  /<(script|style|iframe|object|embed|noscript|template)\b[\s\S]*?<\/\1\s*>/gi;
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;

function safeUrl(v: string): boolean {
  // eslint-disable-next-line no-control-regex -- remove espaços e caracteres de controlo usados para disfarçar «javascript:»
  const u = v.replace(/[\u0000-\u0020]/g, '').toLowerCase();
  if (u.startsWith('{{')) return true; // variável (ex.: certificate.verifyUrl) — já escapada ao renderizar
  return /^(https?:|mailto:|\/|#)/.test(u) && !u.startsWith('//');
}

/** Sanitiza HTML por lista de tags/atributos permitidos. */
export function sanitizeHtml(html: string): string {
  const stripped = html.replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_CONTENT, '');
  return stripped.replace(TAG, (_m, close: string, rawName: string, rest: string) => {
    const name = rawName.toLowerCase();
    if (!ALLOWED_TAGS.has(name)) return '';
    if (close) return `</${name}>`;
    const attrs: string[] = [];
    for (const a of rest.matchAll(ATTR)) {
      const an = a[1].toLowerCase();
      if (!ALLOWED_ATTRS.has(an)) continue;
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      if ((an === 'href' || an === 'src') && !safeUrl(val)) continue;
      attrs.push(`${an}="${val.replace(/"/g, '&quot;')}"`);
    }
    return `<${name}${attrs.length ? ' ' + attrs.join(' ') : ''}>`;
  });
}
