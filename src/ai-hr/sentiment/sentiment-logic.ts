// src/ai-hr/sentiment/sentiment-logic.ts
// 16.8 AI Sentiment Analysis — lógica pura (sem BD nem fornecedor). O servidor classifica sempre
// por regras (léxico PT-PT/PT-AO, temas, conteúdo sensível); a IA só refina sentimento e temas em
// lote, sobre texto já anonimizado, e o que devolve é validado contra os códigos permitidos.
// Nada aqui produz pontuação por pessoa: só agregados com número mínimo de respostas.

export type Sentiment = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';

export const THEME_CODES = [
  'LEADERSHIP',
  'COMPENSATION',
  'WORKLOAD',
  'COMMUNICATION',
  'CONDITIONS',
  'GROWTH',
  'RECOGNITION',
  'TEAMWORK',
  'OTHER',
] as const;
export type ThemeCode = (typeof THEME_CODES)[number];

export const THEME_LABELS: Readonly<Record<ThemeCode, string>> = {
  LEADERSHIP: 'Liderança',
  COMPENSATION: 'Remuneração e benefícios',
  WORKLOAD: 'Carga de trabalho',
  COMMUNICATION: 'Comunicação',
  CONDITIONS: 'Condições de trabalho',
  GROWTH: 'Formação e crescimento',
  RECOGNITION: 'Reconhecimento',
  TEAMWORK: 'Relação com a equipa',
  OTHER: 'Outros assuntos',
};

/** Radicais (sem acentos) que identificam cada tema. */
const THEME_STEMS: Readonly<Record<Exclude<ThemeCode, 'OTHER'>, readonly string[]>> = {
  LEADERSHIP: [
    'lider',
    'chefia',
    'chefe',
    'gestor',
    'gestao',
    'direcao',
    'diretor',
    'supervis',
    'coordena',
  ],
  COMPENSATION: [
    'salar',
    'remunera',
    'ordenado',
    'pagamento',
    'subsidio',
    'bonus',
    'premio',
    'beneficio',
    'aumento',
    'seguro',
  ],
  WORKLOAD: [
    'carga',
    'sobrecarreg',
    'horas extra',
    'horario',
    'prazo',
    'stress',
    'cansa',
    'exaust',
    'pressao',
    'trabalho a mais',
    'demasiado trabalho',
  ],
  COMMUNICATION: ['comunica', 'informa', 'transparen', 'reuniao', 'feedback', 'escuta', 'ouvid'],
  CONDITIONS: [
    'condicoes',
    'instalac',
    'equipamento',
    'computador',
    'ferramenta',
    'transporte',
    'refeit',
    'cantina',
    'escritorio',
    'ar condicionado',
    'seguranca fisica',
    'limpeza',
  ],
  GROWTH: [
    'formacao',
    'formar',
    'curso',
    'carreira',
    'promo',
    'crescer',
    'crescimento',
    'aprender',
    'aprendizagem',
    'desenvolvimento',
    'oportunidade',
  ],
  RECOGNITION: ['reconhec', 'valoriz', 'elogio', 'agradec', 'mereci', 'esforco'],
  TEAMWORK: ['equipa', 'equipe', 'colega', 'ambiente', 'colabora', 'companheir', 'conflito'],
};

const POSITIVE_STEMS: readonly string[] = [
  'bom',
  'boa',
  'otim',
  'excelente',
  'optim',
  'satisf',
  'feliz',
  'gost',
  'adoro',
  'orgulh',
  'motiva',
  'apoi',
  'ajud',
  'respeit',
  'valoriz',
  'reconhec',
  'positiv',
  'melhor',
  'melhoria',
  'agradav',
  'confian',
  'transparen',
  'justo',
  'justa',
  'flexivel',
  'excelen',
  'parabens',
  'obrigad',
  'tranquil',
  'organizad',
  'eficien',
  'bacana',
  'fixe',
  'porreiro',
  'espetacular',
  'maravilh',
];

const NEGATIVE_STEMS: readonly string[] = [
  'mau',
  'ma ',
  'pessim',
  'terrivel',
  'horrivel',
  'insatisf',
  'infeliz',
  'desmotiva',
  'frustr',
  'cansa',
  'exaust',
  'stress',
  'pressao',
  'sobrecarreg',
  'injust',
  'desrespeit',
  'ignora',
  'falta de',
  'faltam',
  'nunca',
  'nenhum',
  'pior',
  'problema',
  'dificuldade',
  'atraso',
  'atrasad',
  'confus',
  'desorganiz',
  'ineficien',
  'ma comunica',
  'insuficiente',
  'baix',
  'preocup',
  'receio',
  'medo',
  'desvaloriz',
  'ninguem',
  'impossivel',
  'queix',
  'lamento',
  'deplor',
];

const NEGATORS: ReadonlySet<string> = new Set([
  'nao',
  'nunca',
  'jamais',
  'nem',
  'sem',
  'nenhum',
  'nenhuma',
]);
const INTENSIFIERS: ReadonlySet<string> = new Set([
  'muito',
  'muita',
  'muitos',
  'muitas',
  'extremamente',
  'bastante',
  'imenso',
  'imensa',
  'totalmente',
  'demasiado',
  'demasiada',
  'super',
  'mesmo',
  'bue',
]);

/** Possíveis denúncias ou riscos: nunca analisados individualmente (spec 16.8). */
const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /\bassedi/,
  /\bassediar/,
  /\bameac/,
  /\bviolenc/,
  /\bagred/,
  /\bhumilh/,
  /\babus(o|ar|ad)/,
  /\bchantag/,
  /\bdiscrimin/,
  /\bracis/,
  /\bxenof/,
  /\bperseg/,
  /\bintimid/,
  /\bdepress/,
  /\bansiedade\b/,
  /\bburnout\b/,
  /\bsuicid/,
  /\bautomutil/,
  /\bacidente\b/,
  /\bdoenca\b/,
  /\bdoente\b/,
  /\bperigo/,
  /\bpedir ajuda\b/,
];

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isSensitive(text: string): boolean {
  const n = normalize(text);
  return SENSITIVE_PATTERNS.some(re => re.test(n));
}

export interface CommentVerdict {
  sentiment: Sentiment;
  /** -1 (muito negativo) a 1 (muito positivo). */
  score: number;
  /** 0 a 1: força da emoção, independente do sinal. */
  intensity: number;
  themes: ThemeCode[];
  /** 0 a 1. */
  confidence: number;
}

function matchesStem(token: string, stem: string): boolean {
  return stem.endsWith(' ') ? token === stem.trim() : token.startsWith(stem);
}

export function detectThemes(text: string): ThemeCode[] {
  const n = normalize(text);
  const found: ThemeCode[] = [];
  (Object.keys(THEME_STEMS) as Exclude<ThemeCode, 'OTHER'>[]).forEach(code => {
    if (THEME_STEMS[code].some(stem => n.includes(stem))) found.push(code);
  });
  return found.length ? found : ['OTHER'];
}

/** Classificação por regras: léxico com negação e intensificadores. Determinística. */
export function classifyByRules(text: string): CommentVerdict {
  const n = normalize(text);
  const tokens = n.split(' ').filter(Boolean);
  let sum = 0;
  let hits = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    let polarity = 0;
    if (POSITIVE_STEMS.some(s => matchesStem(t, s))) polarity = 1;
    else if (NEGATIVE_STEMS.some(s => matchesStem(t, s))) polarity = -1;
    if (polarity === 0) continue;
    let weight = 1;
    const window = tokens.slice(Math.max(0, i - 3), i);
    if (window.some(w => NEGATORS.has(w)) && !NEGATORS.has(t)) polarity = -polarity;
    if (window.some(w => INTENSIFIERS.has(w))) weight = 1.5;
    sum += polarity * weight;
    hits += 1;
  }
  const score = Math.max(-1, Math.min(1, Math.tanh(sum / 2.5)));
  const sentiment: Sentiment = score > 0.2 ? 'POSITIVE' : score < -0.2 ? 'NEGATIVE' : 'NEUTRAL';
  const confidence = hits === 0 ? 0.3 : Math.min(0.75, 0.4 + hits * 0.1);
  return {
    sentiment,
    score: round(score, 2),
    intensity: round(Math.abs(score), 2),
    themes: detectThemes(text),
    confidence,
  };
}

/** Junta o resultado da IA ao das regras: a IA decide sentimento/temas; o servidor valida. */
export function mergeVerdict(
  rules: CommentVerdict,
  ai: { sentiment: string; intensity: number; themes: string[] } | undefined,
): CommentVerdict {
  if (!ai) return rules;
  const sentiment = (['POSITIVE', 'NEUTRAL', 'NEGATIVE'] as const).find(s => s === ai.sentiment);
  if (!sentiment) return rules;
  const intensity = clamp01(Number(ai.intensity));
  const themes = (ai.themes ?? []).filter((t): t is ThemeCode =>
    (THEME_CODES as readonly string[]).includes(t),
  );
  const signed = sentiment === 'POSITIVE' ? intensity : sentiment === 'NEGATIVE' ? -intensity : 0;
  return {
    sentiment,
    score: round(signed, 2),
    intensity: round(intensity, 2),
    themes: themes.length ? [...new Set(themes)].slice(0, 3) : rules.themes,
    confidence: Math.max(rules.confidence, 0.7),
  };
}

// ── Anonimização do texto ────────────────────────────────────────────────────

/** Mascara sequências de nomes próprios e identificadores; o comentário nunca fica reconhecível. */
export function maskIdentifiers(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[contacto]')
    .replace(/(?:\+|00)?\d[\d ()-]{6,}\d/g, '[número]')
    .replace(
      /(?<![.!?]\s)(?<!^)\b([A-ZÀ-Ý][a-zà-ÿ]+)(?:\s+(?:d[aeo]s?\s+)?[A-ZÀ-Ý][a-zà-ÿ]+)+/g,
      '[nome]',
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasMaskedIdentity(text: string): boolean {
  return /\[(nome|contacto|número)\]/.test(text);
}

// ── Agregação ────────────────────────────────────────────────────────────────

export interface AnalyzedComment {
  /** Identificador do grupo (departamento); nunca do autor. */
  departmentId: number | null;
  /** Resposta de origem, só para contar respondentes distintos. */
  responseKey: string;
  verdict: CommentVerdict;
  sensitive: boolean;
  /** Texto já anonimizado; só entra em exemplos se o grupo for grande o bastante. */
  safeText: string;
}

export interface ThemeStat {
  theme: ThemeCode;
  label: string;
  count: number;
  index: number;
  positive: number;
  neutral: number;
  negative: number;
}

export interface DepartmentStat {
  departmentId: number | null;
  name: string;
  respondents: number;
  comments: number;
  index: number;
  topThemes: { theme: ThemeCode; label: string; count: number }[];
}

export interface SentimentExample {
  theme: ThemeCode;
  label: string;
  sentiment: Sentiment;
  text: string;
}

export interface SentimentAggregate {
  suppressed: boolean;
  respondents: number;
  comments: number;
  /** -100 a 100: (positivos − negativos) / total. */
  index: number;
  distribution: { positive: number; neutral: number; negative: number };
  averageIntensity: number;
  themes: ThemeStat[];
  departments: DepartmentStat[];
  examples: SentimentExample[];
  sensitiveCount: number;
  /** Departamentos com comentários mas abaixo do número mínimo. */
  suppressedGroups: number;
}

export const round = (n: number, d = 1): number => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};
const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0);

export function sentimentIndex(c: { positive: number; negative: number; total: number }): number {
  return c.total === 0 ? 0 : round(((c.positive - c.negative) / c.total) * 100, 1);
}

function count(verdicts: readonly CommentVerdict[]) {
  const positive = verdicts.filter(v => v.sentiment === 'POSITIVE').length;
  const negative = verdicts.filter(v => v.sentiment === 'NEGATIVE').length;
  return { positive, negative, neutral: verdicts.length - positive - negative };
}

/**
 * Agrega sem expor pessoas: abaixo de `minGroupSize` respondentes não se mostra nada; grupos,
 * temas e exemplos têm o mesmo mínimo. Comentários sensíveis só entram na contagem do alerta.
 */
export function aggregateSentiment(input: {
  comments: readonly AnalyzedComment[];
  minGroupSize: number;
  departmentNames: ReadonlyMap<number, string>;
  maxExamples?: number;
}): SentimentAggregate {
  const { minGroupSize, departmentNames } = input;
  const sensitiveCount = input.comments.filter(c => c.sensitive).length;
  const usable = input.comments.filter(c => !c.sensitive);
  const respondents = new Set(usable.map(c => c.responseKey)).size;
  const empty: SentimentAggregate = {
    suppressed: true,
    respondents,
    comments: usable.length,
    index: 0,
    distribution: { positive: 0, neutral: 0, negative: 0 },
    averageIntensity: 0,
    themes: [],
    departments: [],
    examples: [],
    sensitiveCount,
    suppressedGroups: 0,
  };
  if (respondents < minGroupSize) return empty;

  const dist = count(usable.map(c => c.verdict));
  const total = usable.length;

  const themeBuckets = new Map<ThemeCode, AnalyzedComment[]>();
  for (const c of usable) {
    for (const t of c.verdict.themes) {
      const list = themeBuckets.get(t) ?? [];
      list.push(c);
      themeBuckets.set(t, list);
    }
  }
  const themes: ThemeStat[] = [];
  for (const [theme, list] of themeBuckets) {
    const resp = new Set(list.map(c => c.responseKey)).size;
    if (resp < minGroupSize) continue;
    const d = count(list.map(c => c.verdict));
    themes.push({
      theme,
      label: THEME_LABELS[theme],
      count: list.length,
      index: sentimentIndex({ positive: d.positive, negative: d.negative, total: list.length }),
      ...d,
    });
  }
  themes.sort((a, b) => b.count - a.count);

  const deptBuckets = new Map<number | null, AnalyzedComment[]>();
  for (const c of usable) {
    const list = deptBuckets.get(c.departmentId) ?? [];
    list.push(c);
    deptBuckets.set(c.departmentId, list);
  }
  const departments: DepartmentStat[] = [];
  let suppressedGroups = 0;
  for (const [departmentId, list] of deptBuckets) {
    const resp = new Set(list.map(c => c.responseKey)).size;
    if (resp < minGroupSize) {
      suppressedGroups += 1;
      continue;
    }
    const d = count(list.map(c => c.verdict));
    const themeCount = new Map<ThemeCode, number>();
    for (const c of list)
      for (const t of c.verdict.themes) {
        themeCount.set(t, (themeCount.get(t) ?? 0) + 1);
      }
    departments.push({
      departmentId,
      name:
        departmentId === null
          ? 'Sem departamento'
          : (departmentNames.get(departmentId) ?? 'Departamento'),
      respondents: resp,
      comments: list.length,
      index: sentimentIndex({ positive: d.positive, negative: d.negative, total: list.length }),
      topThemes: [...themeCount.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([theme, n]) => ({ theme, label: THEME_LABELS[theme], count: n })),
    });
  }
  departments.sort((a, b) => a.index - b.index);

  // Exemplos: só de temas que já passaram o mínimo, sem nomes/contactos mascarados, curtos.
  const examples: SentimentExample[] = [];
  const maxExamples = input.maxExamples ?? 6;
  for (const t of themes) {
    if (examples.length >= maxExamples) break;
    const candidates = (themeBuckets.get(t.theme) ?? [])
      .filter(c => !hasMaskedIdentity(c.safeText) && c.safeText.length >= 25)
      .sort((a, b) => b.verdict.intensity - a.verdict.intensity);
    for (const sentiment of ['NEGATIVE', 'POSITIVE'] as const) {
      const pick = candidates.find(c => c.verdict.sentiment === sentiment);
      if (pick && examples.length < maxExamples) {
        examples.push({
          theme: t.theme,
          label: t.label,
          sentiment,
          text: pick.safeText.slice(0, 220),
        });
      }
    }
  }

  return {
    suppressed: false,
    respondents,
    comments: total,
    index: sentimentIndex({ positive: dist.positive, negative: dist.negative, total }),
    distribution: dist,
    averageIntensity: round(
      usable.reduce((s, c) => s + c.verdict.intensity, 0) / Math.max(1, total),
      2,
    ),
    themes,
    departments,
    examples,
    sensitiveCount,
    suppressedGroups,
  };
}

// ── Alertas e comparação ─────────────────────────────────────────────────────

export interface SentimentAlert {
  kind: 'DEPARTMENT' | 'THEME';
  key: string;
  label: string;
  previousIndex: number;
  currentIndex: number;
  delta: number;
  severity: 'WARNING' | 'CRITICAL';
  actions: string[];
}

export const ALERT_DROP = 15;
export const ALERT_CRITICAL_DROP = 30;

function alertActions(kind: 'DEPARTMENT' | 'THEME', label: string): string[] {
  return kind === 'DEPARTMENT'
    ? [
        `Marcar uma conversa de equipa em "${label}" para ouvir o que mudou.`,
        'Lançar um inquérito de aprofundamento curto sobre os temas que mais desceram.',
        'Rever com a chefia as acções em curso e o que ainda não foi comunicado.',
      ]
    : [
        `Pedir à chefia para explicar à equipa o ponto da situação sobre "${label}".`,
        'Lançar um inquérito de aprofundamento sobre este tema.',
        'Registar uma acção de melhoria com responsável e prazo.',
      ];
}

/** Deterioração em relação à análise anterior do mesmo âmbito (só grupos já visíveis). */
export function detectAlerts(
  current: Pick<SentimentAggregate, 'departments' | 'themes' | 'suppressed'>,
  previous: Pick<SentimentAggregate, 'departments' | 'themes' | 'suppressed'> | null,
): SentimentAlert[] {
  if (!previous || current.suppressed || previous.suppressed) return [];
  const alerts: SentimentAlert[] = [];
  const severity = (delta: number): 'WARNING' | 'CRITICAL' =>
    delta <= -ALERT_CRITICAL_DROP ? 'CRITICAL' : 'WARNING';
  for (const d of current.departments) {
    const before = previous.departments.find(p => p.departmentId === d.departmentId);
    if (!before) continue;
    const delta = round(d.index - before.index, 1);
    if (delta <= -ALERT_DROP) {
      alerts.push({
        kind: 'DEPARTMENT',
        key: String(d.departmentId ?? 'none'),
        label: d.name,
        previousIndex: before.index,
        currentIndex: d.index,
        delta,
        severity: severity(delta),
        actions: alertActions('DEPARTMENT', d.name),
      });
    }
  }
  for (const t of current.themes) {
    const before = previous.themes.find(p => p.theme === t.theme);
    if (!before) continue;
    const delta = round(t.index - before.index, 1);
    if (delta <= -ALERT_DROP) {
      alerts.push({
        kind: 'THEME',
        key: t.theme,
        label: t.label,
        previousIndex: before.index,
        currentIndex: t.index,
        delta,
        severity: severity(delta),
        actions: alertActions('THEME', t.label),
      });
    }
  }
  return alerts.sort((a, b) => a.delta - b.delta);
}

export interface PeriodComparison {
  previousAt: string;
  previousIndex: number;
  currentIndex: number;
  delta: number;
  themes: {
    theme: ThemeCode;
    label: string;
    previousIndex: number;
    currentIndex: number;
    delta: number;
  }[];
}

export function comparePeriods(
  current: Pick<SentimentAggregate, 'index' | 'themes' | 'suppressed'>,
  previous: (Pick<SentimentAggregate, 'index' | 'themes' | 'suppressed'> & { at: string }) | null,
): PeriodComparison | null {
  if (!previous || current.suppressed || previous.suppressed) return null;
  const themes = current.themes
    .map(t => {
      const b = previous.themes.find(p => p.theme === t.theme);
      return b
        ? {
            theme: t.theme,
            label: t.label,
            previousIndex: b.index,
            currentIndex: t.index,
            delta: round(t.index - b.index, 1),
          }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  return {
    previousAt: previous.at,
    previousIndex: previous.index,
    currentIndex: current.index,
    delta: round(current.index - previous.index, 1),
    themes,
  };
}
