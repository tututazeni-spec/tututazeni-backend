// src/ai-hr/career-recommendations/career-logic.ts
// 16.11 — parte determinística e explicável: lacunas, prontidão, prazo aproximado e
// correspondência de vagas internas. A IA só redige o plano de acção por cima destes números.
// Nenhum atributo protegido entra aqui: só funções, níveis de competência e antiguidade.

export interface SkillLevel {
  skillId: number;
  name: string;
  current: number;
}

export interface RoleRequirement {
  skillId: number;
  name: string;
  requiredLevel: number;
  mandatory: boolean;
  weight: number;
}

export interface SkillGap {
  skillId: number;
  name: string;
  required: number;
  current: number;
  gap: number;
  mandatory: boolean;
}

export const CAREER_ESTIMATE = {
  /** Meses de desenvolvimento por nível de competência a subir (aproximação). */
  monthsPerLevel: 4,
  /** Lacunas desenvolvidas em paralelo. */
  parallelism: 2,
  minMonths: 3,
  maxMonths: 60,
} as const;

export function computeGaps(
  reqs: readonly RoleRequirement[],
  skills: readonly SkillLevel[],
): SkillGap[] {
  const bySkill = new Map(skills.map(s => [s.skillId, s.current]));
  return reqs
    .map(r => {
      const current = bySkill.get(r.skillId) ?? 0;
      return {
        skillId: r.skillId,
        name: r.name,
        required: r.requiredLevel,
        current,
        gap: Math.max(0, r.requiredLevel - current),
        mandatory: r.mandatory,
      };
    })
    .filter(g => g.gap > 0)
    .sort((a, b) => Number(b.mandatory) - Number(a.mandatory) || b.gap - a.gap);
}

/** Prontidão 0–100: média ponderada de min(actual, exigido)/exigido. Sem requisitos → null. */
export function computeReadiness(
  reqs: readonly RoleRequirement[],
  skills: readonly SkillLevel[],
): number | null {
  const valid = reqs.filter(r => r.requiredLevel > 0);
  if (valid.length === 0) return null;
  const bySkill = new Map(skills.map(s => [s.skillId, s.current]));
  let num = 0;
  let den = 0;
  for (const r of valid) {
    const w = r.weight > 0 ? r.weight : 1;
    num += w * (Math.min(bySkill.get(r.skillId) ?? 0, r.requiredLevel) / r.requiredLevel);
    den += w;
  }
  return Math.round((num / den) * 100);
}

/**
 * Prazo aproximado em meses: o maior entre o tempo que falta para a antiguidade mínima na função
 * e o esforço para fechar as lacunas. É uma orientação, nunca um compromisso.
 */
export function estimateMonths(input: {
  gaps: readonly SkillGap[];
  monthsInRole: number;
  minMonthsInRole?: number | null;
}): number {
  const levels = input.gaps.reduce((s, g) => s + g.gap, 0);
  const effort = Math.ceil((levels * CAREER_ESTIMATE.monthsPerLevel) / CAREER_ESTIMATE.parallelism);
  const tenureLeft = Math.max(0, (input.minMonthsInRole ?? 0) - Math.max(0, input.monthsInRole));
  const months = Math.max(effort, tenureLeft);
  return Math.min(CAREER_ESTIMATE.maxMonths, Math.max(CAREER_ESTIMATE.minMonths, months));
}

export function monthsBetween(from: Date, to: Date = new Date()): number {
  const m = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  return Math.max(0, m);
}

/** Extrai nomes de competências de um campo JSON livre (lista de textos ou de {name|title}). */
export function extractSkillNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') out.push(item);
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const v = o.name ?? o.title ?? o.skill;
      if (typeof v === 'string') out.push(v);
    }
  }
  return out.map(s => s.trim()).filter(Boolean);
}

const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

export interface VacancyMatch {
  score: number;
  matchedSkills: string[];
  missingSkills: string[];
}

/** Correspondência por competências em comum (0–100). Sem competências na vaga → score 0. */
export function matchVacancy(
  vacancySkills: readonly string[],
  mySkills: readonly SkillLevel[],
  minLevel = 2,
): VacancyMatch {
  const mine = new Set(mySkills.filter(s => s.current >= minLevel).map(s => norm(s.name)));
  const wanted = [...new Set(vacancySkills.map(norm))].filter(Boolean);
  if (wanted.length === 0) return { score: 0, matchedSkills: [], missingSkills: [] };
  const matchedKeys = wanted.filter(w => mine.has(w));
  const labels = new Map(vacancySkills.map(s => [norm(s), s]));
  return {
    score: Math.round((matchedKeys.length / wanted.length) * 100),
    matchedSkills: matchedKeys.map(k => labels.get(k) ?? k),
    missingSkills: wanted.filter(w => !mine.has(w)).map(k => labels.get(k) ?? k),
  };
}
