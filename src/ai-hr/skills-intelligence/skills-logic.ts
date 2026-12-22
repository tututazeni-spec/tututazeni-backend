// src/ai-hr/skills-intelligence/skills-logic.ts
// 16.5 AI Skills Intelligence — parte determinística e explicável: normalização de sinónimos
// (português de Angola e de Portugal), correspondência com o catálogo `Skill` (nunca um catálogo
// paralelo), nível e confiança por evidência, mapa agregado da organização e competências
// emergentes. A IA só redige justificações e propõe nomes que não existam no catálogo; nada aqui
// usa atributos protegidos.

export type EvidenceSource = 'PROFILE' | 'ROLE' | 'TRAINING' | 'DOCUMENT' | 'TEXT';

export interface Evidence {
  source: EvidenceSource;
  /** Texto curto mostrado ao colaborador («Curso concluído: Excel Avançado»). */
  label: string;
  /** Nível sugerido por esta evidência (1–5). */
  level: number;
}

export interface EvidenceText {
  source: EvidenceSource;
  label: string;
  text: string;
  /** Carga horária, quando é uma formação (reforça o nível). */
  hours?: number | null;
}

export interface CatalogSkill {
  id: number;
  name: string;
  tags: readonly string[];
  maxLevel: number;
  category: string | null;
}

export const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+#./\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Variantes → forma canónica. Aplicado ao texto E aos termos do catálogo, por isso «Excel
 * avançado» e «Microsoft Excel» chegam ao mesmo sítio. As expressões já estão sem acentos.
 */
const CANON_RULES: readonly (readonly [RegExp, string])[] = [
  [/\b(?:microsoft|ms)\s+excel\b/g, 'excel'],
  [/\b(?:microsoft|ms)\s+word\b/g, 'word'],
  [/\b(?:microsoft|ms)\s+(?:power\s?point)\b|\bpower\s+point\b/g, 'powerpoint'],
  [/\b(?:microsoft\s+)?power\s?bi\b/g, 'power bi'],
  [/\bfolhas?\s+de\s+calculo\b/g, 'excel'],
  [/\btrabalho\s+(?:em|de)\s+(?:equipa|equipe|grupo)\b|\bteam\s?work\b/g, 'trabalho em equipa'],
  [/\bequipes?\b/g, 'equipa'],
  [
    /\b(?:gestao|gerenciamento|gerencia|administracao)\s+de\s+proje[ck]?tos?\b|\bproject\s+management\b/g,
    'gestao de projetos',
  ],
  [/\bproje[ck]?tos?\b/g, 'projeto'],
  [
    /\b(?:atendimento|servico|apoio)\s+(?:ao|do|de)\s+(?:cliente|publico|utente)s?\b|\bcustomer\s+(?:service|support)\b/g,
    'atendimento ao cliente',
  ],
  [/\bcomunicacao\s+(?:eficaz|assertiva|efetiva|efectiva)\b/g, 'comunicacao eficaz'],
  [/\blideranca\s+de\s+equipas?\b|\bteam\s+leadership\b/g, 'lideranca'],
  [/\b(?:gestao|gerenciamento)\s+do\s+tempo\b|\btime\s+management\b/g, 'gestao do tempo'],
  [/\b(?:lingua\s+)?(?:inglesa|english)\b|\bingles\b/g, 'ingles'],
  [/\b(?:lingua\s+)?(?:francesa|french)\b|\bfrances\b/g, 'frances'],
  [/\b(?:lingua\s+)?portuguesa\b/g, 'portugues'],
  [/\bnegociacao\s+(?:comercial|de\s+vendas)\b/g, 'negociacao'],
  [/\b(?:optimizacao|otimizacao)\b/g, 'otimizacao'],
  [/\bactividades?\b/g, 'atividade'],
  [/\bcontactos?\b/g, 'contato'],
  [/\bsecretariado\b|\bsecretaria\s+executiva\b/g, 'secretariado'],
];

export function canonical(s: string): string {
  let out = ` ${normalize(s)} `;
  for (const [re, to] of CANON_RULES) out = out.replace(re, ` ${to} `);
  return out.replace(/\s+/g, ' ').trim();
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Procura `needle` como palavra(s) inteira(s) em `hay` (ambos já canónicos). */
function containsTerm(hay: string, needle: string): boolean {
  if (needle.length < 3) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRe(needle)}(?:$|[^a-z0-9])`).test(hay);
}

export interface CatalogIndexEntry {
  skill: CatalogSkill;
  /** Termos canónicos (nome + etiquetas), do mais longo para o mais curto. */
  terms: string[];
}

export function buildCatalogIndex(skills: readonly CatalogSkill[]): CatalogIndexEntry[] {
  return skills.map(skill => ({
    skill,
    terms: [...new Set([skill.name, ...skill.tags].map(canonical).filter(t => t.length >= 3))].sort(
      (a, b) => b.length - a.length,
    ),
  }));
}

/** Competências do catálogo mencionadas num texto (por nome ou etiqueta, já canonizados). */
export function matchCatalog(text: string, index: readonly CatalogIndexEntry[]): CatalogSkill[] {
  const hay = canonical(text);
  if (!hay) return [];
  return index.filter(e => e.terms.some(t => containsTerm(hay, t))).map(e => e.skill);
}

/** O nome já existe no catálogo (igualdade canónica, ou um contém o outro como termo inteiro)? */
export function existsInCatalog(name: string, index: readonly CatalogIndexEntry[]): boolean {
  const c = canonical(name);
  if (c.length < 3) return true;
  return index.some(e => e.terms.some(t => t === c || containsTerm(t, c) || containsTerm(c, t)));
}

// ── Nível e confiança por evidência ──────────────────────────────────────────────────────────
const LEVEL_WORDS: readonly (readonly [RegExp, number])[] = [
  [/\b(?:especialista|expert|perito|mestre)\b/, 5],
  [/\b(?:avancad[oa]|senior|proficiente|fluente|solida experiencia)\b/, 4],
  [/\b(?:intermedi[oa]|intermedio|autonomo|boa experiencia)\b/, 3],
  [/\b(?:basic[oa]|iniciante|nocoes|elementar|principiante|junior)\b/, 1],
];

/** Nível mencionado junto de uma competência («Excel avançado»); 0 quando não há indicação. */
export function levelFromWords(text: string): number {
  const hay = canonical(text);
  for (const [re, lvl] of LEVEL_WORDS) if (re.test(hay)) return lvl;
  return 0;
}

const BASE_LEVEL: Readonly<Record<EvidenceSource, number>> = {
  TRAINING: 2,
  DOCUMENT: 2,
  PROFILE: 2,
  ROLE: 2,
  TEXT: 2,
};

/** Evidências de um texto para uma competência (nível pela fonte, reforçado por palavras/horas). */
export function evidenceFor(text: EvidenceText, skill: CatalogSkill): Evidence | null {
  if (matchCatalog(text.text, buildCatalogIndex([skill])).length === 0) return null;
  let level = BASE_LEVEL[text.source];
  const words = levelFromWords(text.text);
  if (words > 0) level = words;
  else if ((text.source === 'TRAINING' || text.source === 'DOCUMENT') && (text.hours ?? 0) >= 40) {
    level = 3;
  }
  return {
    source: text.source,
    label: text.label,
    level: Math.min(Math.max(1, level), skill.maxLevel),
  };
}

export interface Candidate {
  skill: CatalogSkill;
  evidence: Evidence[];
  level: number;
  confidence: number;
}

/** Fontes distintas aumentam a confiança; só texto auto-declarado fica abaixo. */
export function scoreCandidate(skill: CatalogSkill, evidence: readonly Evidence[]): Candidate {
  const sources = new Set(evidence.map(e => e.source));
  const max = Math.max(...evidence.map(e => e.level));
  const level = Math.min(skill.maxLevel, sources.size >= 2 ? max + 1 : max);
  let conf = sources.size >= 3 ? 0.8 : sources.size === 2 ? 0.65 : 0.45;
  if (sources.has('TRAINING') || sources.has('DOCUMENT')) conf += 0.1;
  if (sources.size === 1 && sources.has('TEXT')) conf = 0.4;
  return {
    skill,
    evidence: [...evidence],
    level: Math.max(1, level),
    confidence: Math.min(0.9, Math.round(conf * 100) / 100),
  };
}

/** Agrupa as evidências por competência do catálogo e pontua. Ordem: confiança, nível, nome. */
export function buildCandidates(
  texts: readonly EvidenceText[],
  index: readonly CatalogIndexEntry[],
  exclude: ReadonlySet<number> = new Set(),
  limit = 25,
): Candidate[] {
  const bySkill = new Map<number, { skill: CatalogSkill; ev: Evidence[] }>();
  for (const t of texts) {
    for (const skill of matchCatalog(t.text, index)) {
      if (exclude.has(skill.id)) continue;
      const ev = evidenceFor(t, skill);
      if (!ev) continue;
      const cur = bySkill.get(skill.id) ?? { skill, ev: [] };
      if (!cur.ev.some(e => e.source === ev.source && e.label === ev.label)) cur.ev.push(ev);
      bySkill.set(skill.id, cur);
    }
  }
  return [...bySkill.values()]
    .map(v => scoreCandidate(v.skill, v.ev))
    .sort(
      (a, b) =>
        b.confidence - a.confidence ||
        b.level - a.level ||
        a.skill.name.localeCompare(b.skill.name, 'pt'),
    )
    .slice(0, limit);
}

// ── Nomes novos (fora do catálogo) ───────────────────────────────────────────────────────────
const NAME_BLOCKLIST: readonly string[] = [
  'idade',
  'genero',
  'sexo',
  'religiao',
  'etnia',
  'nacionalidade',
  'estado civil',
  'saude',
  'deficiencia',
  'sindicato',
  'orientacao sexual',
];

/** Limpa o nome proposto: sem atributos protegidos, sem excesso, sem lixo. */
export function cleanSkillName(raw: string): string | null {
  const name = raw
    .replace(/\s+/g, ' ')
    .replace(/^[-•*\d.)\s]+/, '')
    .trim();
  if (name.length < 3 || name.length > 60) return null;
  const c = canonical(name);
  if (NAME_BLOCKLIST.some(w => containsTerm(c, w))) return null;
  if (/[<>{}@]|https?:/i.test(name)) return null;
  return name;
}

/** Nomes ainda inexistentes no catálogo, sem repetidos (por forma canónica). */
export function newSkillNames(
  names: readonly string[],
  index: readonly CatalogIndexEntry[],
  max = 8,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = cleanSkillName(raw);
    if (!name) continue;
    const key = canonical(name);
    if (seen.has(key) || existsInCatalog(name, index)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= max) break;
  }
  return out;
}

// ── Mapa agregado da organização ─────────────────────────────────────────────────────────────
export interface HolderRow {
  userId: number;
  skillId: number;
  level: number;
  validated: boolean;
  createdAt: Date;
}

export interface RoleDemand {
  /** Cargo de cada pessoa da população (quem tem função definida). */
  roleOf: ReadonlyMap<number, number>;
  /** Exigências por cargo. */
  requirements: ReadonlyMap<number, readonly { skillId: number; requiredLevel: number }[]>;
}

export interface MapRow {
  skillId: number;
  name: string;
  holders: number;
  avgLevel: number;
  validatedPercent: number;
}

export interface GapRow {
  skillId: number;
  name: string;
  required: number;
  meeting: number;
  missing: number;
}

export interface EmergingRow {
  skillId: number;
  name: string;
  holders: number;
  recent: number;
}

export interface SkillsMap {
  suppressed: boolean;
  minGroupSize: number;
  population: number;
  /** Competências do catálogo com pelo menos uma pessoa / total de competências activas. */
  catalogCoveragePercent: number | null;
  coverage: MapRow[];
  gaps: GapRow[];
  emerging: EmergingRow[];
  /** Competências com poucas pessoas para serem mostradas (privacidade). */
  hiddenSkills: number;
}

export const EMERGING = {
  windowDays: 90,
  /** Pelo menos esta fração dos titulares é recente. */
  minRecentShare: 0.3,
} as const;

export function aggregateSkillsMap(input: {
  population: number;
  minGroupSize: number;
  catalog: readonly { id: number; name: string }[];
  holders: readonly HolderRow[];
  demand: RoleDemand;
  now?: Date;
}): SkillsMap {
  const { population, minGroupSize, catalog, holders, demand } = input;
  const base: SkillsMap = {
    suppressed: false,
    minGroupSize,
    population,
    catalogCoveragePercent: null,
    coverage: [],
    gaps: [],
    emerging: [],
    hiddenSkills: 0,
  };
  if (population < minGroupSize) return { ...base, suppressed: true, population: 0 };

  const now = input.now ?? new Date();
  const since = now.getTime() - EMERGING.windowDays * 86_400_000;
  const nameOf = new Map(catalog.map(c => [c.id, c.name]));
  const bySkill = new Map<number, HolderRow[]>();
  for (const h of holders) {
    if (!nameOf.has(h.skillId)) continue;
    const list = bySkill.get(h.skillId) ?? [];
    list.push(h);
    bySkill.set(h.skillId, list);
  }

  const coverage: MapRow[] = [];
  const emerging: EmergingRow[] = [];
  let hidden = 0;
  for (const [skillId, rows] of bySkill) {
    if (rows.length < minGroupSize) {
      hidden += 1;
      continue;
    }
    const name = nameOf.get(skillId) ?? '';
    coverage.push({
      skillId,
      name,
      holders: rows.length,
      avgLevel: Math.round((rows.reduce((s, r) => s + r.level, 0) / rows.length) * 10) / 10,
      validatedPercent: Math.round((rows.filter(r => r.validated).length / rows.length) * 100),
    });
    const recent = rows.filter(r => r.createdAt.getTime() >= since).length;
    if (recent >= minGroupSize && recent / rows.length >= EMERGING.minRecentShare) {
      emerging.push({ skillId, name, holders: rows.length, recent });
    }
  }
  coverage.sort((a, b) => b.holders - a.holders || a.name.localeCompare(b.name, 'pt'));
  emerging.sort((a, b) => b.recent - a.recent || a.name.localeCompare(b.name, 'pt'));

  // Lacunas: pessoas cujo cargo exige a competência e que ainda não a têm ao nível pedido.
  const levelOf = new Map(holders.map(h => [`${h.userId}:${h.skillId}`, h.level]));
  const need = new Map<number, { required: number; meeting: number }>();
  for (const [userId, roleId] of demand.roleOf) {
    for (const r of demand.requirements.get(roleId) ?? []) {
      const cur = need.get(r.skillId) ?? { required: 0, meeting: 0 };
      cur.required += 1;
      if ((levelOf.get(`${userId}:${r.skillId}`) ?? 0) >= r.requiredLevel) cur.meeting += 1;
      need.set(r.skillId, cur);
    }
  }
  const gaps: GapRow[] = [];
  for (const [skillId, v] of need) {
    const missing = v.required - v.meeting;
    // Só mostra quando o grupo exigente e o grupo em falta são grandes o bastante.
    if (v.required < minGroupSize || missing < minGroupSize) continue;
    gaps.push({
      skillId,
      name: nameOf.get(skillId) ?? `#${skillId}`,
      required: v.required,
      meeting: v.meeting,
      missing,
    });
  }
  gaps.sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name, 'pt'));

  return {
    ...base,
    catalogCoveragePercent: catalog.length
      ? Math.round((bySkill.size / catalog.length) * 100)
      : null,
    coverage: coverage.slice(0, 40),
    gaps: gaps.slice(0, 25),
    emerging: emerging.slice(0, 15),
    hiddenSkills: hidden,
  };
}

// ── Sugestões para o catálogo ────────────────────────────────────────────────────────────────
export interface NameCount {
  name: string;
  count: number;
  hint?: 'TECHNICAL' | 'BEHAVIORAL' | 'LANGUAGE' | 'TOOL';
}

/** Junta nomes por forma canónica, somando ocorrências; mantém a grafia mais frequente. */
export function groupNames(
  entries: readonly { name: string; hint?: NameCount['hint'] }[],
): NameCount[] {
  const groups = new Map<
    string,
    { names: Map<string, number>; count: number; hint?: NameCount['hint'] }
  >();
  for (const e of entries) {
    const name = cleanSkillName(e.name);
    if (!name) continue;
    const key = canonical(name);
    const g = groups.get(key) ?? { names: new Map<string, number>(), count: 0, hint: e.hint };
    g.names.set(name, (g.names.get(name) ?? 0) + 1);
    g.count += 1;
    g.hint = g.hint ?? e.hint;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map(g => ({
      name: [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0],
      count: g.count,
      hint: g.hint,
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'pt'));
}
