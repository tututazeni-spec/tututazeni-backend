// src/ai-hr/core/ai-output.ts
// Saídas de IA sempre validadas (0.3.6): JSON com esquema, validado no backend; nunca texto livre
// para acções. Esquema mínimo próprio (sem dependências novas).

export type JsonSchema =
  | { type: 'string'; maxLength?: number; enum?: readonly string[] }
  | { type: 'number'; min?: number; max?: number }
  | { type: 'boolean' }
  | { type: 'array'; items: JsonSchema; maxItems?: number }
  | { type: 'object'; props: Record<string, JsonSchema>; optional?: readonly string[] };

/** Extrai o primeiro objecto/array JSON, mesmo dentro de cercas ```json. */
export function extractJson(raw: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const body = (fenced ? fenced[1] : raw).trim();
  const start = body.search(/[{[]/);
  if (start < 0) throw new Error('sem JSON');
  const open = body[start];
  const close = open === '{' ? '}' : ']';
  const end = body.lastIndexOf(close);
  if (end <= start) throw new Error('JSON incompleto');
  return JSON.parse(body.slice(start, end + 1));
}

/** Devolve os erros de validação (vazio = válido). */
export function validate(value: unknown, schema: JsonSchema, path = '$'): string[] {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return [`${path}: esperado texto`];
      if (schema.maxLength !== undefined && value.length > schema.maxLength)
        return [`${path}: texto demasiado longo`];
      if (schema.enum && !schema.enum.includes(value)) return [`${path}: valor fora do permitido`];
      return [];
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return [`${path}: esperado número`];
      if (schema.min !== undefined && value < schema.min) return [`${path}: abaixo do mínimo`];
      if (schema.max !== undefined && value > schema.max) return [`${path}: acima do máximo`];
      return [];
    case 'boolean':
      return typeof value === 'boolean' ? [] : [`${path}: esperado booleano`];
    case 'array': {
      if (!Array.isArray(value)) return [`${path}: esperada lista`];
      if (schema.maxItems !== undefined && value.length > schema.maxItems)
        return [`${path}: lista demasiado longa`];
      return value.flatMap((v, i) => validate(v, schema.items, `${path}[${i}]`));
    }
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return [`${path}: esperado objecto`];
      const obj = value as Record<string, unknown>;
      const errs: string[] = [];
      for (const [k, s] of Object.entries(schema.props)) {
        if (!(k in obj) || obj[k] === undefined || obj[k] === null) {
          if (!schema.optional?.includes(k)) errs.push(`${path}.${k}: em falta`);
          continue;
        }
        errs.push(...validate(obj[k], s, `${path}.${k}`));
      }
      return errs;
    }
  }
}

export function parseAndValidate<T>(
  raw: string,
  schema: JsonSchema,
): { ok: true; value: T } | { ok: false; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = extractJson(raw);
  } catch (e) {
    return { ok: false, errors: [e instanceof Error ? e.message : 'JSON inválido'] };
  }
  const errors = validate(parsed, schema);
  return errors.length ? { ok: false, errors } : { ok: true, value: parsed as T };
}
