// src/labour-relations/disciplinary/lr-document-templates.ts
// Modelos de documentos do procedimento disciplinar (nota de culpa, ata, decisão): variáveis
// permitidas por tipo, textos por omissão e substituição. Funções PURAS.
// Os textos por omissão são neutros e NÃO citam artigos nem prazos da lei: cada tenant deve
// configurar o seu modelo, validado por um jurista (docs/relacoes-laborais-disciplinar.md §0.3.8).
import { LrDocumentKind } from '@prisma/client';

const COMMON = [
  'company.name',
  'case.reference',
  'case.today',
  'employee.fullName',
  'employee.department',
  'instructor.fullName',
] as const;

/** Variáveis aceites em cada tipo de modelo (qualquer outra é recusada ao gravar o modelo). */
export const DOCUMENT_VARIABLES: Record<LrDocumentKind, readonly string[]> = {
  CHARGE: [...COMMON, 'charge.facts', 'charge.rules', 'charge.issuedAt', 'charge.responseDueAt'],
  MINUTES: [
    ...COMMON,
    'hearing.scheduledAt',
    'hearing.location',
    'hearing.participants',
    'hearing.minutes',
  ],
  DECISION: [
    ...COMMON,
    'decision.outcome',
    'decision.justification',
    'decision.date',
    'decision.sanction',
    'decision.durationDays',
    'decision.appealDueAt',
    'decidedBy.fullName',
  ],
};

export interface DefaultTemplate {
  title: string;
  body: string;
  signatures: string[];
}

export const DEFAULT_TEMPLATES: Record<LrDocumentKind, DefaultTemplate> = {
  CHARGE: {
    title: 'Nota de culpa',
    signatures: ['{{instructor.fullName}} (Instrutor do processo)'],
    body: `{{company.name}}

Ao(À) colaborador(a) {{employee.fullName}} ({{employee.department}}).

Processo disciplinar {{case.reference}}, emitido em {{charge.issuedAt}}.

## Factos imputados
{{charge.facts}}

## Normas que se consideram violadas
{{charge.rules}}

## Direito de defesa
Pode apresentar a sua defesa por escrito, juntar documentos e indicar as provas que entender necessárias, até {{charge.responseDueAt}}.

O presente documento não constitui decisão: o processo prossegue de acordo com o procedimento interno em vigor.`,
  },
  MINUTES: {
    title: 'Ata de audiência',
    signatures: [
      '{{instructor.fullName}} (Instrutor do processo)',
      '{{employee.fullName}} (Colaborador)',
    ],
    body: `{{company.name}}

Processo disciplinar {{case.reference}} — audiência realizada em {{hearing.scheduledAt}}, em {{hearing.location}}.

## Participantes
{{hearing.participants}}

## Registo da audiência
{{hearing.minutes}}`,
  },
  DECISION: {
    title: 'Decisão do processo disciplinar',
    signatures: ['{{decidedBy.fullName}} (Decisor)'],
    body: `{{company.name}}

Ao(À) colaborador(a) {{employee.fullName}} ({{employee.department}}).

Processo disciplinar {{case.reference}}, decisão de {{decision.date}}.

## Decisão
{{decision.outcome}}

## Sanção
{{decision.sanction}}
Duração: {{decision.durationDays}}

## Fundamentação
{{decision.justification}}

## Recurso
Pode recorrer desta decisão até {{decision.appealDueAt}}, nos termos do procedimento interno em vigor.`,
  },
};

const PLACEHOLDER = /\{\{\s*([A-Za-z]+(?:\.[A-Za-z]+)*)\s*\}\}/g;

/** Nomes das variáveis usadas num texto, sem repetições. */
export function extractVariables(body: string): string[] {
  return [...new Set([...body.matchAll(PLACEHOLDER)].map(m => m[1]))];
}

/** Variáveis do texto que o tipo não permite (lista vazia = modelo válido). */
export function unknownVariables(kind: LrDocumentKind, body: string): string[] {
  const allowed = new Set(DOCUMENT_VARIABLES[kind]);
  return extractVariables(body).filter(v => !allowed.has(v));
}

/**
 * Substitui as variáveis. Uma variável sem valor é um erro (nunca se emite um documento com
 * lacunas): quem chama deve fornecer todas as que o modelo usa.
 */
export function renderTemplate(body: string, values: Record<string, string>): string {
  const missing = extractVariables(body).filter(v => values[v] === undefined);
  if (missing.length) {
    throw new RangeError(`Variáveis sem valor: ${missing.join(', ')}`);
  }
  return body.replace(PLACEHOLDER, (_m, name: string) => values[name]);
}

/** Data longa em pt-PT no fuso por omissão da plataforma (Africa/Luanda, como em Definições). */
export function formatDate(d: Date | null | undefined, timeZone = 'Africa/Luanda'): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long', timeZone }).format(d);
}

export function formatDateTime(d: Date | null | undefined, timeZone = 'Africa/Luanda'): string {
  if (!d) return '—';
  return new Intl.DateTimeFormat('pt-PT', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone,
  }).format(d);
}
