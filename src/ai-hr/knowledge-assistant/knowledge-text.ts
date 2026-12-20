// src/ai-hr/knowledge-assistant/knowledge-text.ts
// Funções puras do 16.10: limpeza, divisão em pedaços, consulta de texto integral e exclusões.
import { createHash } from 'node:crypto';
import { CONFIDENTIAL_TITLE_PATTERNS, KNOWLEDGE_LIMITS } from './knowledge-assistant.constants';

const ACCENTS_FROM = 'áàâãäéèêëíìîïóòôõöúùûüç';
const ACCENTS_TO = 'aaaaaeeeeiiiiooooouuuuc';

/** Minúsculas e sem acentos — igual ao `translate()` usado na consulta SQL. */
export function fold(text: string): string {
  let out = '';
  for (const ch of text.toLowerCase()) {
    const i = ACCENTS_FROM.indexOf(ch);
    out += i >= 0 ? ACCENTS_TO[i] : ch;
  }
  return out;
}

const STOPWORDS = new Set(
  (
    'a o as os um uma uns umas de do da dos das em no na nos nas por para com sem sobre entre ate ' +
    'e ou mas que se como qual quais quando onde quem quanto quantos quantas ha foi ser sao esta ' +
    'estao tem tenho posso pode podem preciso devo isso isto esse essa este esta meu minha seu sua ' +
    'ao aos aquele aquela ja mais muito me te lhe nos eu tu ele ela eles elas'
  ).split(' '),
);

/** Palavras úteis da pergunta (sem acentos, sem stopwords, sem duplicados). */
export function tokenize(question: string): string[] {
  const words = fold(question)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !STOPWORDS.has(w));
  return [...new Set(words)].slice(0, 12);
}

/** Expressão `to_tsquery` com OR entre os termos; vazia se não houver termos úteis. */
export function buildTsQuery(question: string): string {
  return tokenize(question)
    .map(t => `${t}:*`)
    .join(' | ');
}

export function stripHtml(input: string): string {
  return input
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface TextChunk {
  section: string;
  content: string;
}

/**
 * Divide o texto por títulos (# markdown) ou parágrafos em pedaços de ~chunkChars. O nome da
 * secção é sempre único dentro do documento («1. Introdução», «2. Introdução (cont.)»), porque
 * faz parte da chave única de AiKnowledgeChunk.
 */
export function chunkText(
  raw: string,
  chunkChars: number = KNOWLEDGE_LIMITS.chunkChars,
): TextChunk[] {
  const text = stripHtml(raw);
  if (!text) return [];
  const blocks: { heading: string; body: string[] }[] = [{ heading: 'Texto', body: [] }];
  for (const line of text.split('\n')) {
    const h = /^#{1,4}\s+(.+)$/.exec(line.trim());
    if (h) blocks.push({ heading: h[1].trim().slice(0, 80), body: [] });
    else if (line.trim()) blocks[blocks.length - 1].body.push(line.trim());
  }
  const out: TextChunk[] = [];
  for (const b of blocks) {
    if (b.body.length === 0) continue;
    let current = '';
    let part = 0;
    const flush = (): void => {
      if (!current.trim()) return;
      part += 1;
      out.push({
        section: `${out.length + 1}. ${b.heading}${part > 1 ? ' (cont.)' : ''}`,
        content: current.trim(),
      });
      current = '';
    };
    for (const para of b.body) {
      // Parágrafo gigante: parte-o por frases/limite duro.
      const pieces =
        para.length > chunkChars
          ? (para.match(new RegExp(`.{1,${chunkChars}}`, 'g')) ?? [])
          : [para];
      for (const p of pieces) {
        if (current && current.length + p.length + 1 > chunkChars) flush();
        current += (current ? '\n' : '') + p;
      }
    }
    flush();
  }
  return out.slice(0, KNOWLEDGE_LIMITS.maxChunksPerSource);
}

export function hashContent(parts: readonly (string | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map(p => p ?? '').join('\u0001'))
    .digest('hex');
}

/** Título/etiquetas que indicam conteúdo confidencial ou que o administrador excluiu. */
export function isExcluded(
  title: string,
  tags: readonly string[],
  extraKeywords: readonly string[] = [],
): boolean {
  const hay = [title, ...tags].join(' \n ');
  if (CONFIDENTIAL_TITLE_PATTERNS.some(re => re.test(hay))) return true;
  const folded = fold(hay);
  return extraKeywords.map(k => fold(k.trim())).some(k => k.length > 1 && folded.includes(k));
}

/** Excerto curto e limpo para enviar ao modelo / mostrar na citação. */
export function excerpt(text: string, max: number = KNOWLEDGE_LIMITS.excerptChars): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1)}…`;
}
