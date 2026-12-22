// src/administration/lib/form-schema.ts
// Formulários personalizados (§20.7): validação do esquema e das respostas no servidor.
// Esquema: { sections: [{ title, fields: [{ key, type, label, required?, options?, min?, max?,
//            showIf?: { field, equals } }] }] }. Lógica pura.

export type FormFieldType = 'TEXT' | 'LONG_TEXT' | 'NUMBER' | 'DATE' | 'LIST' | 'BOOLEAN';

export interface FormField {
  key: string;
  type: FormFieldType;
  label: string;
  required?: boolean;
  options?: string[];
  min?: number;
  max?: number;
  showIf?: { field: string; equals: string | number | boolean };
}
export interface FormSection {
  title: string;
  fields: FormField[];
}
export interface FormSchema {
  sections: FormSection[];
}

const KEY = /^[a-z][a-zA-Z0-9_]{0,63}$/;
const TYPES: readonly FormFieldType[] = ['TEXT', 'LONG_TEXT', 'NUMBER', 'DATE', 'LIST', 'BOOLEAN'];
const MAX_FIELDS = 100;
const MAX_TEXT = 5000;

export function allFields(schema: FormSchema): FormField[] {
  return schema.sections.flatMap(s => s.fields);
}

/** Erros do esquema (vazio = válido). */
export function validateSchema(raw: unknown): string[] {
  const errs: string[] = [];
  const schema = raw as Partial<FormSchema> | null;
  if (!schema || !Array.isArray(schema.sections) || schema.sections.length === 0) {
    return ['O formulário precisa de pelo menos uma secção.'];
  }
  const keys = new Set<string>();
  let count = 0;
  for (const [si, sec] of schema.sections.entries()) {
    if (!sec || typeof sec.title !== 'string' || !sec.title.trim()) {
      errs.push(`Secção ${si + 1}: falta o título.`);
    }
    if (!Array.isArray(sec?.fields)) {
      errs.push(`Secção ${si + 1}: falta a lista de campos.`);
      continue;
    }
    for (const f of sec.fields) {
      count++;
      if (!f || typeof f.key !== 'string' || !KEY.test(f.key)) {
        errs.push(
          `Campo «${String(f?.key ?? '')}»: identificador inválido (use letras e números, começando por letra).`,
        );
        continue;
      }
      if (keys.has(f.key)) errs.push(`Campo «${f.key}» repetido.`);
      keys.add(f.key);
      if (!TYPES.includes(f.type)) errs.push(`Campo «${f.key}»: tipo inválido.`);
      if (typeof f.label !== 'string' || !f.label.trim())
        errs.push(`Campo «${f.key}»: falta o rótulo.`);
      if (f.type === 'LIST' && (!Array.isArray(f.options) || f.options.length === 0)) {
        errs.push(`Campo «${f.key}»: a lista precisa de opções.`);
      }
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) {
        errs.push(`Campo «${f.key}»: o mínimo é maior que o máximo.`);
      }
    }
  }
  if (count === 0) errs.push('O formulário precisa de pelo menos um campo.');
  if (count > MAX_FIELDS) errs.push(`Máximo de ${MAX_FIELDS} campos por formulário.`);
  // showIf deve apontar para um campo existente (e anterior, para evitar dependências circulares).
  if (errs.length === 0) {
    const seen = new Set<string>();
    for (const f of allFields(schema as FormSchema)) {
      if (f.showIf && !seen.has(f.showIf.field)) {
        errs.push(
          `Campo «${f.key}»: a condição aponta para «${f.showIf.field}», que não existe antes dele.`,
        );
      }
      seen.add(f.key);
    }
  }
  return errs;
}

export function isVisible(field: FormField, answers: Readonly<Record<string, unknown>>): boolean {
  if (!field.showIf) return true;
  return answers[field.showIf.field] === field.showIf.equals;
}

export interface AnswerError {
  field: string;
  message: string;
}

/** Valida e normaliza respostas; ignora campos ocultos e chaves desconhecidas. */
export function validateAnswers(
  schema: FormSchema,
  answers: Readonly<Record<string, unknown>>,
): { clean: Record<string, unknown>; errors: AnswerError[] } {
  const clean: Record<string, unknown> = {};
  const errors: AnswerError[] = [];
  for (const f of allFields(schema)) {
    if (!isVisible(f, clean)) continue;
    const v = answers[f.key];
    const empty = v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    if (empty) {
      if (f.required) errors.push({ field: f.key, message: `«${f.label}» é obrigatório.` });
      continue;
    }
    switch (f.type) {
      case 'TEXT':
      case 'LONG_TEXT': {
        if (typeof v !== 'string') {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser texto.` });
          break;
        }
        if (v.length > MAX_TEXT) {
          errors.push({ field: f.key, message: `«${f.label}» excede ${MAX_TEXT} caracteres.` });
          break;
        }
        if (f.min !== undefined && v.length < f.min) {
          errors.push({
            field: f.key,
            message: `«${f.label}» precisa de pelo menos ${f.min} caracteres.`,
          });
          break;
        }
        if (f.max !== undefined && v.length > f.max) {
          errors.push({
            field: f.key,
            message: `«${f.label}» aceita no máximo ${f.max} caracteres.`,
          });
          break;
        }
        clean[f.key] = v.trim();
        break;
      }
      case 'NUMBER': {
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(n)) {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser um número.` });
          break;
        }
        if (f.min !== undefined && n < f.min) {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser pelo menos ${f.min}.` });
          break;
        }
        if (f.max !== undefined && n > f.max) {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser no máximo ${f.max}.` });
          break;
        }
        clean[f.key] = n;
        break;
      }
      case 'DATE': {
        const ok =
          typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v));
        if (!ok) {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser uma data válida.` });
          break;
        }
        clean[f.key] = v.slice(0, 10);
        break;
      }
      case 'LIST': {
        if (typeof v !== 'string' || !(f.options ?? []).includes(v)) {
          errors.push({
            field: f.key,
            message: `«${f.label}»: escolha uma das opções disponíveis.`,
          });
          break;
        }
        clean[f.key] = v;
        break;
      }
      case 'BOOLEAN': {
        if (typeof v !== 'boolean') {
          errors.push({ field: f.key, message: `«${f.label}» tem de ser sim ou não.` });
          break;
        }
        clean[f.key] = v;
        break;
      }
    }
  }
  return { clean, errors };
}
