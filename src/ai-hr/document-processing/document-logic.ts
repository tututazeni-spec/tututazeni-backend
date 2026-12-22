// src/ai-hr/document-processing/document-logic.ts
// 16.9 AI Document Processing — lógica pura e local (sem BD nem fornecedor): classificação por
// regras, extracção de campos por regras, verificações e mascaramento. Os tipos sensíveis
// (identificação, atestados, contratos) são tratados SÓ aqui — nunca saem para a IA externa.

export type DocTypeCode =
  | 'ID_DOCUMENT'
  | 'CONTRACT'
  | 'MEDICAL_CERTIFICATE'
  | 'CERTIFICATE'
  | 'DIPLOMA'
  | 'CV'
  | 'PROOF_OF_ADDRESS'
  | 'LETTER'
  | 'DECLARATION'
  | 'OTHER';

export type FieldKind = 'date' | 'text' | 'id' | 'number' | 'enum';

export interface FieldSpec {
  key: string;
  label: string;
  kind: FieldKind;
  /** Mostrado mascarado por defeito (números de identificação, remuneração). */
  masked?: boolean;
  /** Rótulos (sem acentos, minúsculas) que antecedem o valor no documento. */
  labels: readonly string[];
}

export interface DocTypeSpec {
  code: DocTypeCode;
  label: string;
  /** Processado só localmente; a IA externa nunca o vê. */
  sensitive: boolean;
  /** A IA (texto já redigido) pode completar campos em falta. */
  aiAllowed: boolean;
  required: readonly string[];
  fields: readonly FieldSpec[];
}

const F = (
  key: string,
  label: string,
  kind: FieldKind,
  labels: readonly string[],
  masked = false,
): FieldSpec => ({ key, label, kind, labels, masked });

export const DOC_TYPES: Readonly<Record<DocTypeCode, DocTypeSpec>> = {
  ID_DOCUMENT: {
    code: 'ID_DOCUMENT',
    label: 'BI / passaporte',
    sensitive: true,
    aiAllowed: false,
    required: ['fullName', 'documentNumber'],
    fields: [
      F('fullName', 'Nome', 'text', ['nome completo', 'nome']),
      F(
        'documentNumber',
        'Número do documento',
        'id',
        ['numero do documento', 'n.o', 'bi n'],
        true,
      ),
      F('birthDate', 'Data de nascimento', 'date', [
        'data de nascimento',
        'nascimento',
        'nascido em',
      ]),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'emissao']),
      F('expiryDate', 'Validade', 'date', ['data de validade', 'valido ate', 'validade']),
    ],
  },
  CONTRACT: {
    code: 'CONTRACT',
    label: 'Contrato',
    sensitive: true,
    aiAllowed: false,
    required: ['employer', 'employee', 'startDate'],
    fields: [
      F('employer', 'Entidade empregadora', 'text', [
        'entidade empregadora',
        'empregador',
        'primeiro outorgante',
      ]),
      F('employee', 'Trabalhador', 'text', ['trabalhador', 'segundo outorgante']),
      F('position', 'Cargo / função', 'text', ['categoria profissional', 'funcao', 'cargo']),
      F('startDate', 'Data de início', 'date', ['data de inicio', 'inicio', 'a partir de']),
      F('endDate', 'Data de termo', 'date', ['data de termo', 'termo', 'termina em', 'ate']),
      F(
        'salary',
        'Remuneração',
        'number',
        ['remuneracao base', 'remuneracao', 'salario', 'vencimento'],
        true,
      ),
    ],
  },
  MEDICAL_CERTIFICATE: {
    code: 'MEDICAL_CERTIFICATE',
    label: 'Atestado / ficha de aptidão',
    sensitive: true,
    aiAllowed: false,
    required: ['fitness', 'validUntil'],
    fields: [
      F('holderName', 'Nome', 'text', ['colaborador', 'trabalhador', 'nome']),
      F('fitness', 'Aptidão', 'enum', []),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'data']),
      F('validUntil', 'Válido até', 'date', ['valido ate', 'valida ate', 'validade']),
    ],
  },
  CERTIFICATE: {
    code: 'CERTIFICATE',
    label: 'Certificado de formação',
    sensitive: false,
    aiAllowed: true,
    required: ['holderName', 'title'],
    fields: [
      F('holderName', 'Nome', 'text', ['certifica-se que', 'certificamos que', 'nome']),
      F('title', 'Formação', 'text', ['curso de', 'curso', 'formacao em', 'formacao', 'workshop']),
      F('issuer', 'Entidade formadora', 'text', [
        'entidade formadora',
        'emitido por',
        'organizado por',
      ]),
      F('hours', 'Carga horária (h)', 'number', ['carga horaria', 'duracao']),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'data']),
      F('validUntil', 'Válido até', 'date', ['valido ate', 'validade']),
    ],
  },
  DIPLOMA: {
    code: 'DIPLOMA',
    label: 'Diploma',
    sensitive: false,
    aiAllowed: true,
    required: ['holderName', 'degree'],
    fields: [
      F('holderName', 'Nome', 'text', ['confere a', 'conferido a', 'nome']),
      F('degree', 'Grau / curso', 'text', [
        'licenciatura em',
        'mestrado em',
        'bacharelato em',
        'doutoramento em',
        'grau de',
        'curso de',
      ]),
      F('institution', 'Instituição', 'text', ['universidade', 'instituto', 'faculdade', 'escola']),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'data']),
    ],
  },
  CV: {
    code: 'CV',
    label: 'Currículo (CV)',
    sensitive: false,
    aiAllowed: true,
    required: ['holderName'],
    fields: [
      F('holderName', 'Nome', 'text', ['nome completo', 'nome']),
      F('headline', 'Função / área', 'text', [
        'cargo atual',
        'cargo actual',
        'profissao',
        'funcao',
        'objetivo profissional',
        'objectivo profissional',
        'perfil profissional',
      ]),
      F('skills', 'Competências', 'text', [
        'competencias',
        'aptidoes',
        'conhecimentos',
        'skills',
        'ferramentas',
      ]),
      F('education', 'Habilitações', 'text', [
        'habilitacoes literarias',
        'habilitacoes',
        'formacao academica',
        'educacao',
        'escolaridade',
      ]),
      F('experience', 'Experiência profissional', 'text', [
        'experiencia profissional',
        'experiencia',
      ]),
      F('languages', 'Idiomas', 'text', ['idiomas', 'linguas', 'linguagens']),
    ],
  },
  PROOF_OF_ADDRESS: {
    code: 'PROOF_OF_ADDRESS',
    label: 'Comprovativo de morada',
    sensitive: false,
    aiAllowed: false,
    required: ['address'],
    fields: [
      F('holderName', 'Titular', 'text', ['titular', 'cliente', 'nome']),
      F('address', 'Morada', 'text', ['morada', 'endereco', 'residente em', 'residencia']),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'data']),
    ],
  },
  LETTER: {
    code: 'LETTER',
    label: 'Carta',
    sensitive: false,
    aiAllowed: false,
    required: [],
    fields: [
      F('subject', 'Assunto', 'text', ['assunto']),
      F('issueDate', 'Data', 'date', ['data']),
    ],
  },
  DECLARATION: {
    code: 'DECLARATION',
    label: 'Declaração / justificação',
    sensitive: false,
    aiAllowed: false,
    required: [],
    fields: [
      F('subject', 'Motivo / assunto', 'text', ['assunto', 'motivo']),
      F('periodStart', 'Início do período', 'date', ['a partir de', 'desde', 'no dia']),
      F('periodEnd', 'Fim do período', 'date', ['ate', 'ate ao dia']),
      F('issueDate', 'Data de emissão', 'date', ['data de emissao', 'emitido em', 'data']),
    ],
  },
  OTHER: {
    code: 'OTHER',
    label: 'Outro documento',
    sensitive: false,
    aiAllowed: false,
    required: [],
    fields: [F('issueDate', 'Data', 'date', ['data de emissao', 'emitido em', 'data'])],
  },
};

export const DOC_TYPE_CODES = Object.keys(DOC_TYPES) as DocTypeCode[];

/** Sem acentos, minúsculas e espaços colapsados — base de todas as comparações. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[ \t\r\f\v]+/g, ' ')
    .trim();
}

// ── Classificação ──────────────────────────────────────────────────────────

const KEYWORDS: Readonly<Record<Exclude<DocTypeCode, 'OTHER'>, readonly string[]>> = {
  ID_DOCUMENT: [
    'bilhete de identidade',
    'passaporte',
    'passport',
    'cartao de identificacao',
    'filiacao',
    'naturalidade',
    'numero do documento',
  ],
  CONTRACT: [
    'contrato de trabalho',
    'entidade empregadora',
    'primeiro outorgante',
    'segundo outorgante',
    'periodo experimental',
    'clausula',
    'remuneracao',
  ],
  MEDICAL_CERTIFICATE: [
    'atestado medico',
    'ficha de aptidao',
    'aptidao para o trabalho',
    'medicina do trabalho',
    'inapto',
    'apto',
  ],
  CERTIFICATE: [
    'certificado',
    'certifica-se',
    'certificamos',
    'concluiu com aproveitamento',
    'carga horaria',
    'formacao',
  ],
  DIPLOMA: [
    'diploma',
    'licenciatura',
    'mestrado',
    'bacharelato',
    'grau academico',
    'universidade',
    'conferido o grau',
  ],
  CV: [
    'curriculum vitae',
    'curriculo',
    'experiencia profissional',
    'formacao academica',
    'habilitacoes literarias',
    'competencias',
    'idiomas',
    'objetivo profissional',
    'objectivo profissional',
    'dados pessoais',
  ],
  PROOF_OF_ADDRESS: [
    'comprovativo de morada',
    'comprovativo de residencia',
    'atestado de residencia',
    'fatura',
    'morada',
    'consumo',
  ],
  LETTER: ['exmo', 'exma', 'assunto:', 'com os melhores cumprimentos', 'cumprimentos'],
  DECLARATION: ['declaracao', 'declaro', 'para os devidos efeitos', 'justificacao', 'justifico'],
};

const BI_RE = /\b\d{9}[A-Z]{2}\d{3}\b/;

export interface Classification {
  type: DocTypeCode;
  confidence: number;
}

export function classify(text: string): Classification {
  const n = normalize(text);
  const scores: [DocTypeCode, number][] = (
    Object.keys(KEYWORDS) as Exclude<DocTypeCode, 'OTHER'>[]
  ).map(code => {
    let score = 0;
    for (const kw of KEYWORDS[code]) if (n.includes(kw)) score += 1;
    if (code === 'ID_DOCUMENT' && BI_RE.test(text)) score += 3;
    if (code === 'CV' && /curriculum vitae|curriculo/.test(n)) score += 2;
    return [code, score];
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [best, bestScore] = scores[0];
  const second = scores[1][1];
  if (bestScore < 2) return { type: 'OTHER', confidence: bestScore === 0 ? 0 : 0.3 };
  const confidence = Math.min(0.95, Math.max(0.3, 0.4 + 0.12 * bestScore - 0.1 * second));
  return { type: best, confidence: Math.round(confidence * 100) / 100 };
}

// ── Datas ──────────────────────────────────────────────────────────────────

const MONTHS: Readonly<Record<string, number>> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

/** Primeira data reconhecida no texto (dd/mm/aaaa, aaaa-mm-dd ou «12 de março de 2025») → ISO. */
export function parseDate(text: string): string | null {
  const t = normalize(text);
  let m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(t);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /\b(\d{1,2}) de ([a-z]+) de (\d{4})\b/.exec(t);
  if (m && MONTHS[m[2]]) return iso(+m[3], MONTHS[m[2]], +m[1]);
  return null;
}

/** Todas as datas do texto, em ISO (para confirmar que um valor devolvido pela IA existe mesmo). */
export function allDates(text: string): Set<string> {
  const out = new Set<string>();
  const n = normalize(text);
  const re =
    /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2}) de ([a-z]+) de (\d{4})\b/g;
  for (const m of n.matchAll(re)) {
    const d = parseDate(m[0]);
    if (d) out.add(d);
  }
  return out;
}

// ── Extracção por regras ───────────────────────────────────────────────────

export interface ExtractedValue {
  key: string;
  label: string;
  value: string | null;
  confidence: number;
  source: 'RULE' | 'AI';
  masked: boolean;
}

function clean(v: string): string {
  return v
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;,\-–—.]+|[\s:;,\-–—.]+$/g, '')
    .slice(0, 160);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Minúsculas e sem acentos, caractere a caractere: o comprimento não muda (índices válidos no original). */
function fold(s: string): string {
  return Array.from(s)
    .map(c => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '')[0] ?? c)
    .join('')
    .toLowerCase();
}

/** Valor que se segue a um dos rótulos, na mesma linha (devolvido do texto original). */
function valueAfter(text: string, labels: readonly string[]): string | null {
  const lines = text.split(/\r?\n/);
  for (const label of labels) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRe(label)}(?![a-z0-9])\\s*[:\\-–]?\\s*(.*)$`);
    for (const line of lines) {
      const m = re.exec(fold(line));
      if (!m) continue;
      const v = clean(line.slice(m.index + m[0].length - m[1].length));
      if (v.length >= 2) return v;
    }
  }
  return null;
}

const FITNESS_LABELS: Readonly<Record<string, string>> = {
  INAPTO: 'Inapto',
  APTO_COM_RESTRICOES: 'Apto com restrições',
  APTO: 'Apto',
};

export function detectFitness(text: string): string | null {
  const n = normalize(text);
  if (/\binapto\b/.test(n)) return 'INAPTO';
  if (/\bapto com restricoes\b/.test(n)) return 'APTO_COM_RESTRICOES';
  if (/\bapto\b/.test(n)) return 'APTO';
  return null;
}

export function fitnessLabel(code: string): string {
  return FITNESS_LABELS[code] ?? code;
}

function numberFrom(v: string): string | null {
  const m = /(\d[\d.\s]*(?:,\d+)?)/.exec(v);
  if (!m) return null;
  return m[1]
    .replace(/\s/g, '')
    .replace(/\.(?=\d{3}\b)/g, '')
    .replace(',', '.');
}

function extractSpec(text: string, spec: FieldSpec, type: DocTypeCode): ExtractedValue {
  const base = {
    key: spec.key,
    label: spec.label,
    source: 'RULE' as const,
    masked: Boolean(spec.masked),
  };
  const miss: ExtractedValue = { ...base, value: null, confidence: 0 };

  if (spec.key === 'fitness') {
    const code = detectFitness(text);
    return code ? { ...base, value: code, confidence: 0.9 } : miss;
  }
  if (spec.key === 'documentNumber') {
    const bi = BI_RE.exec(text.toUpperCase());
    if (bi) return { ...base, value: bi[0], confidence: 0.95 };
    if (/passaporte|passport/i.test(text)) {
      const p = /\b[A-Z]{1,2}\d{6,8}\b/.exec(text.toUpperCase());
      if (p) return { ...base, value: p[0], confidence: 0.7 };
    }
    return miss;
  }

  const raw = valueAfter(text, spec.labels);
  if (!raw) return miss;
  if (spec.kind === 'date') {
    const d = parseDate(raw);
    return d ? { ...base, value: d, confidence: 0.85 } : miss;
  }
  if (spec.kind === 'number') {
    const num = numberFrom(raw);
    return num ? { ...base, value: num, confidence: 0.75 } : miss;
  }
  // Nomes e títulos curtos têm mais risco de apanhar ruído do que identificadores.
  const conf = type === 'OTHER' ? 0.5 : spec.kind === 'text' ? 0.7 : 0.8;
  return { ...base, value: raw, confidence: conf };
}

export function extractFields(type: DocTypeCode, text: string): ExtractedValue[] {
  return DOC_TYPES[type].fields.map(spec => extractSpec(text, spec, type));
}

// ── Verificações ───────────────────────────────────────────────────────────

export type DocWarning =
  | 'ILLEGIBLE'
  | 'EXPIRED'
  | 'INCOMPLETE'
  | 'INCONSISTENT_NAME'
  | 'INCONSISTENT_BIRTHDATE'
  | 'DUPLICATE';

export const WARNING_LABELS: Readonly<Record<DocWarning, string>> = {
  ILLEGIBLE: 'Documento ilegível ou sem texto (digitalizações em imagem não são lidas sem OCR)',
  EXPIRED: 'Documento expirado',
  INCOMPLETE: 'Faltam campos essenciais',
  INCONSISTENT_NAME: 'O nome não corresponde ao registo do colaborador',
  INCONSISTENT_BIRTHDATE: 'A data de nascimento não corresponde ao registo do colaborador',
  DUPLICATE: 'Já foi carregado um documento igual',
};

export function isLegible(text: string): boolean {
  return text.replace(/\s/g, '').length >= 40;
}

function tokens(name: string): Set<string> {
  return new Set(
    normalize(name)
      .split(/[^a-z]+/)
      .filter(t => t.length >= 2),
  );
}

/** Nomes compatíveis quando partilham pelo menos 60 % dos nomes do mais curto. */
export function namesMatch(a: string, b: string): boolean {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return true; // sem base de comparação
  const [small, big] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let hit = 0;
  for (const t of small) if (big.has(t)) hit++;
  return hit / small.size >= 0.6;
}

export interface Registry {
  fullName?: string | null;
  birthDate?: string | null; // ISO yyyy-mm-dd
}

export function buildWarnings(input: {
  type: DocTypeCode;
  text: string;
  fields: readonly ExtractedValue[];
  registry?: Registry;
  today?: Date;
}): DocWarning[] {
  const out: DocWarning[] = [];
  if (!isLegible(input.text)) {
    return ['ILLEGIBLE'];
  }
  const get = (k: string) => input.fields.find(f => f.key === k)?.value ?? null;
  const spec = DOC_TYPES[input.type];
  if (spec.required.some(k => !get(k))) out.push('INCOMPLETE');

  const today = (input.today ?? new Date()).toISOString().slice(0, 10);
  const expiry = get('expiryDate') ?? get('validUntil');
  if (expiry && expiry < today) out.push('EXPIRED');

  const name = get('fullName') ?? get('holderName') ?? get('employee');
  if (name && input.registry?.fullName && !namesMatch(name, input.registry.fullName)) {
    out.push('INCONSISTENT_NAME');
  }
  const birth = get('birthDate');
  if (birth && input.registry?.birthDate && birth !== input.registry.birthDate) {
    out.push('INCONSISTENT_BIRTHDATE');
  }
  return out;
}

// ── Mascaramento ───────────────────────────────────────────────────────────

/** Mantém só os 3 últimos caracteres; valores curtos ficam totalmente ocultos. */
export function maskValue(value: string | null): string | null {
  if (value === null) return null;
  const v = value.trim();
  if (v.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, v.length - 3))}${v.slice(-3)}`;
}

/** O valor que o revisor vê: o corrigido (se houver) e, se mascarado, sem revelar. */
export function displayValue(
  f: { value: string | null; correctedValue: string | null; masked: boolean },
  reveal: boolean,
): string | null {
  const v = f.correctedValue ?? f.value;
  return f.masked && !reveal ? maskValue(v) : v;
}

/** Garante que um valor devolvido pela IA existe mesmo no documento (nada inventado). */
export function groundedInText(value: string, kind: FieldKind, text: string): boolean {
  if (kind === 'date') {
    const d = parseDate(value);
    return d !== null && allDates(text).has(d);
  }
  if (kind === 'number') {
    const num = numberFrom(value);
    if (!num) return false;
    return normalize(text).replace(/[.\s]/g, '').replace(',', '.').includes(num);
  }
  return normalize(text).includes(normalize(value));
}
