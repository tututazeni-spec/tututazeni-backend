// src/ai-hr/learning-recommendations/learning-logic.ts
// 16.3 — parte determinística e explicável: prioridade, correspondência com lacunas, calendário
// realista e necessidades agregadas por equipa. A IA só redige a justificação e propõe a ordem
// dentro da mesma prioridade; nunca decide obrigatoriedade. Sem atributos protegidos.

export type LearningPriority = 'MANDATORY' | 'ROLE' | 'DEVELOPMENT';
export type LearningKind = 'COURSE' | 'EVENT' | 'LIBRARY';

/** Obrigatória/regulamentar > necessária ao cargo > desenvolvimento (spec 16.3). */
export const PRIORITY_RANK: Readonly<Record<LearningPriority, number>> = {
  MANDATORY: 0,
  ROLE: 1,
  DEVELOPMENT: 2,
};

export const LEARNING_PLAN = {
  /** Horas de estudo por semana consideradas realistas para um calendário. */
  hoursPerWeek: 3,
  /** Duração assumida quando o catálogo não indica a carga horária. */
  defaultHours: 4,
  maxWeeks: 52,
} as const;

export interface RankableItem {
  priority: LearningPriority;
  deadline: string | null;
  score: number;
}

const time = (iso: string | null): number => (iso ? Date.parse(iso) : Number.POSITIVE_INFINITY);

/** Ordenação estável: prioridade, prazo mais próximo, maior correspondência. */
export function rankItems<T extends RankableItem>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      time(a.deadline) - time(b.deadline) ||
      b.score - a.score,
  );
}

export const normalize = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Competências (por nome) que o texto do catálogo menciona. */
export function matchedSkills(text: string, skillNames: readonly string[]): string[] {
  const hay = normalize(text);
  if (!hay) return [];
  return skillNames.filter(n => {
    const needle = normalize(n);
    return needle.length >= 3 && hay.includes(needle);
  });
}

export interface TimelineInput {
  key: string;
  hours: number | null;
  deadline: string | null;
  /** Eventos têm data fixa: não entram na sequência de estudo. */
  fixedDate?: string | null;
}

export interface TimelineStep {
  key: string;
  hours: number;
  startWeek: number;
  endWeek: number;
  dueDate: string | null;
  /** O calendário sequencial ultrapassa o prazo fixado pela regra da formação obrigatória. */
  atRisk: boolean;
}

export interface Timeline {
  steps: TimelineStep[];
  totalHours: number;
  totalWeeks: number;
}

const WEEK_MS = 7 * 86_400_000;

/**
 * Calendário sequencial: cada item começa quando o anterior acaba, ao ritmo de `hoursPerWeek`.
 * Itens com data fixa (eventos) contam as horas mas ficam à parte da sequência.
 */
export function buildTimeline(
  ordered: readonly TimelineInput[],
  now: Date = new Date(),
  hoursPerWeek: number = LEARNING_PLAN.hoursPerWeek,
): Timeline {
  const pace = hoursPerWeek > 0 ? hoursPerWeek : LEARNING_PLAN.hoursPerWeek;
  const steps: TimelineStep[] = [];
  let cursor = 0;
  let totalHours = 0;
  for (const it of ordered) {
    const hours = it.hours && it.hours > 0 ? it.hours : LEARNING_PLAN.defaultHours;
    totalHours += hours;
    if (it.fixedDate) {
      steps.push({
        key: it.key,
        hours,
        startWeek: 0,
        endWeek: 0,
        dueDate: it.fixedDate,
        atRisk: false,
      });
      continue;
    }
    const weeks = Math.max(1, Math.ceil(hours / pace));
    const startWeek = cursor + 1;
    const endWeek = Math.min(LEARNING_PLAN.maxWeeks, cursor + weeks);
    cursor = endWeek;
    const due = new Date(now.getTime() + endWeek * WEEK_MS).toISOString();
    steps.push({
      key: it.key,
      hours,
      startWeek,
      endWeek,
      dueDate: due,
      atRisk: it.deadline !== null && Date.parse(it.deadline) < Date.parse(due),
    });
  }
  return { steps, totalHours, totalWeeks: cursor };
}

export interface LearnerGaps {
  userId: number;
  gaps: readonly { skillId: number; name: string; gap: number }[];
}

export interface TeamNeed {
  skillId: number;
  name: string;
  people: number;
  percent: number;
  avgGap: number;
  /** Sem curso publicado no catálogo que cubra a competência. */
  catalogMissing: boolean;
}

export interface TeamNeeds {
  suppressed: boolean;
  minGroupSize: number;
  population: number;
  withGaps: number;
  needs: TeamNeed[];
}

/**
 * Necessidades agregadas: nunca devolve identidades e suprime grupos pequenos (grupo total e cada
 * competência) para não permitir deduzir a situação de uma pessoa.
 */
export function aggregateNeeds(
  learners: readonly LearnerGaps[],
  minGroupSize: number,
  coveredSkills: ReadonlySet<number>,
): TeamNeeds {
  const population = learners.length;
  const withGaps = learners.filter(l => l.gaps.length > 0).length;
  if (population < minGroupSize) {
    return { suppressed: true, minGroupSize, population: 0, withGaps: 0, needs: [] };
  }
  const bySkill = new Map<number, { name: string; people: number; gapSum: number }>();
  for (const l of learners) {
    for (const g of l.gaps) {
      const cur = bySkill.get(g.skillId) ?? { name: g.name, people: 0, gapSum: 0 };
      cur.people += 1;
      cur.gapSum += g.gap;
      bySkill.set(g.skillId, cur);
    }
  }
  const needs = [...bySkill.entries()]
    .filter(([, v]) => v.people >= minGroupSize)
    .map(([skillId, v]): TeamNeed => ({
      skillId,
      name: v.name,
      people: v.people,
      percent: Math.round((v.people / population) * 100),
      avgGap: Math.round((v.gapSum / v.people) * 10) / 10,
      catalogMissing: !coveredSkills.has(skillId),
    }))
    .sort((a, b) => b.people - a.people || b.avgGap - a.avgGap)
    .slice(0, 15);
  return { suppressed: false, minGroupSize, population, withGaps, needs };
}
