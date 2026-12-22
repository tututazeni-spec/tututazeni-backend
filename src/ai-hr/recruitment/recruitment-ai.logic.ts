// src/ai-hr/recruitment/recruitment-ai.logic.ts
// 16.2 AI Recruitment — lógica pura (sem BD nem fornecedor): filtro de atributos protegidos,
// duplicados, agrupamento por competências, sugestão de etiquetas/etapa e medição de enviesamento.
// Nada aqui decide sobre pessoas: só ordena, agrupa e assinala para um humano rever.
import { PROTECTED_TERMS, RECRUITMENT_LIMITS } from './recruitment-ai.constants';

/** Remove do texto as linhas que mencionam atributos protegidos (defesa em profundidade). */
export function stripProtectedLines(text: string): string {
  return text
    .split(/\r?\n/)
    .filter(line => !PROTECTED_TERMS.test(line))
    .join('\n');
}

export function mentionsProtected(text: string): boolean {
  return PROTECTED_TERMS.test(text);
}

function norm(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

// ── Duplicados ─────────────────────────────────────────────────────────────

export interface DupCandidate {
  id: string;
  fullName: string;
  email: string;
  phone: string | null;
}

export type DupReason = 'PHONE' | 'NAME';

export interface DupPair {
  a: string;
  b: string;
  reasons: DupReason[];
}

const phoneKey = (p: string | null): string | null => {
  const d = (p ?? '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : null;
};

/** Pares com o mesmo telefone ou o mesmo nome (normalizado). Só assinala; quem funde é o RH. */
export function findDuplicates(list: readonly DupCandidate[], max: number): DupPair[] {
  const byKey = new Map<string, Map<string, DupReason>>();
  const add = (key: string, id: string, reason: DupReason) => {
    const m = byKey.get(key) ?? new Map<string, DupReason>();
    m.set(id, reason);
    byKey.set(key, m);
  };
  for (const c of list) {
    const p = phoneKey(c.phone);
    if (p) add(`P:${p}`, c.id, 'PHONE');
    const n = norm(c.fullName);
    if (n.split(' ').length >= 2) add(`N:${n}`, c.id, 'NAME');
  }
  const pairs = new Map<string, DupPair>();
  for (const [key, ids] of byKey) {
    if (ids.size < 2) continue;
    const reason: DupReason = key.startsWith('P:') ? 'PHONE' : 'NAME';
    const arr = [...ids.keys()].sort();
    for (let i = 0; i < arr.length; i++) {
      for (let j = i + 1; j < arr.length; j++) {
        const id = `${arr[i]}|${arr[j]}`;
        const cur = pairs.get(id) ?? { a: arr[i], b: arr[j], reasons: [] };
        if (!cur.reasons.includes(reason)) cur.reasons.push(reason);
        pairs.set(id, cur);
      }
    }
  }
  return [...pairs.values()].sort((x, y) => y.reasons.length - x.reasons.length).slice(0, max);
}

// ── Organização ────────────────────────────────────────────────────────────

export interface OrgApplication {
  id: string;
  skills: readonly string[];
}

/** Agrupa candidaturas com competências parecidas (ligação simples por Jaccard). */
export function groupBySkills(
  apps: readonly OrgApplication[],
  min: number = RECRUITMENT_LIMITS.similarityMin,
): string[][] {
  const sets = apps.map(a => new Set(a.skills.map(norm).filter(Boolean)));
  const parent = apps.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < apps.length; i++) {
    for (let j = i + 1; j < apps.length; j++) {
      if (jaccard(sets[i], sets[j]) >= min) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, string[]>();
  apps.forEach((a, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), a.id]);
  });
  return [...groups.values()].filter(g => g.length > 1);
}

/** Etiquetas sugeridas: competências da vaga que o candidato tem (máx. 3) + estados úteis. */
export function suggestTags(
  vacancySkills: readonly string[],
  candidateSkills: readonly string[],
  hasScreening: boolean,
): string[] {
  const mine = new Set(candidateSkills.map(norm));
  const tags = vacancySkills.filter(s => mine.has(norm(s))).slice(0, 3);
  if (!hasScreening) tags.push('CV por analisar');
  return tags;
}

export type StageHint = 'ADVANCE_REVIEW' | 'REVIEW' | 'LOW_FIT_REVIEW' | 'NO_SCORE';

/** Sugestão (nunca acção): onde o recrutador deve olhar primeiro. Não rejeita ninguém. */
export function stageHint(score: number | null): StageHint {
  if (score === null) return 'NO_SCORE';
  if (score >= RECRUITMENT_LIMITS.advanceScore) return 'ADVANCE_REVIEW';
  if (score < RECRUITMENT_LIMITS.lowScore) return 'LOW_FIT_REVIEW';
  return 'REVIEW';
}

// ── Enviesamento (agregado) ────────────────────────────────────────────────

export interface BiasRow {
  /** Dimensão medida só para monitorização — nunca entra na pontuação. */
  dimension: 'AGE_BAND' | 'NATIONALITY';
  group: string;
  n: number;
  avgScore: number;
  advanceRate: number;
  /** advanceRate / maior advanceRate entre os grupos elegíveis da mesma dimensão. */
  ratio: number | null;
  flagged: boolean;
}

export interface BiasInput {
  birthDate: Date | null;
  nationality: string | null;
  score: number;
  advanced: boolean;
}

export function ageBand(birth: Date | null, now: Date = new Date()): string {
  if (!birth) return 'Não indicada';
  const age = Math.floor((now.getTime() - birth.getTime()) / (365.25 * 86_400_000));
  if (age < 25) return 'Até 24';
  if (age < 35) return '25–34';
  if (age < 45) return '35–44';
  return '45 ou mais';
}

export function nationalityGroup(n: string | null): string {
  if (!n || !n.trim()) return 'Não indicada';
  return norm(n).startsWith('angol') ? 'Angolana' : 'Outra';
}

/**
 * Taxa de avanço e pontuação média por grupo. Grupos abaixo de `minGroup` são suprimidos (não
 * identificam ninguém); um grupo é assinalado quando a sua taxa de avanço fica abaixo de 80 % da
 * do melhor grupo (regra dos 4/5). Assinalar não é concluir: é pedir revisão humana.
 */
export function biasReport(
  input: readonly BiasInput[],
  minGroup: number,
  now: Date = new Date(),
): { rows: BiasRow[]; suppressed: number } {
  const rows: BiasRow[] = [];
  let suppressed = 0;
  const dims: [BiasRow['dimension'], (i: BiasInput) => string][] = [
    ['AGE_BAND', i => ageBand(i.birthDate, now)],
    ['NATIONALITY', i => nationalityGroup(i.nationality)],
  ];
  for (const [dimension, groupOf] of dims) {
    const buckets = new Map<string, BiasInput[]>();
    for (const i of input) {
      const g = groupOf(i);
      buckets.set(g, [...(buckets.get(g) ?? []), i]);
    }
    const eligible: BiasRow[] = [];
    for (const [group, items] of buckets) {
      if (items.length < minGroup) {
        suppressed++;
        continue;
      }
      eligible.push({
        dimension,
        group,
        n: items.length,
        avgScore: Math.round(items.reduce((s, x) => s + x.score, 0) / items.length),
        advanceRate: Math.round((items.filter(x => x.advanced).length / items.length) * 100) / 100,
        ratio: null,
        flagged: false,
      });
    }
    const best = Math.max(0, ...eligible.map(r => r.advanceRate));
    for (const r of eligible) {
      r.ratio = best > 0 ? Math.round((r.advanceRate / best) * 100) / 100 : null;
      r.flagged = eligible.length > 1 && r.ratio !== null && r.ratio < RECRUITMENT_LIMITS.biasRatio;
      rows.push(r);
    }
  }
  return { rows, suppressed };
}
