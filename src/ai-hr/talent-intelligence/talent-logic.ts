// src/ai-hr/talent-intelligence/talent-logic.ts
// 16.6 AI Talent Intelligence — lógica pura e determinística. A aderência, os factores, as
// lacunas, o talento oculto e os grupos de desenvolvimento são calculados aqui; a IA só redige a
// justificação. Nenhum atributo protegido (idade, género, origem, etc.) entra nestas funções.
import { TALENT_LIMITS, TALENT_WEIGHTS } from './talent-intelligence.constants';

export type FactorKey = keyof typeof TALENT_WEIGHTS;
export type FitBand = 'STRONG' | 'PARTIAL' | 'EARLY';
export type PoolPurpose = 'MENTORING' | 'DEVELOPMENT' | 'ROTATION';

export interface Requirement {
  skillId: number;
  name: string;
  requiredLevel: number;
  weight: number;
  mandatory: boolean;
}

export interface HeldSkill {
  skillId: number;
  level: number;
  validated: boolean;
}

export interface PersonFacts {
  userId: number;
  skills: readonly HeldSkill[];
  /** Média normalizada (0–100) das avaliações formais do gestor; null sem avaliações. */
  performance: number | null;
  performanceCycles: number;
  /** Formações concluídas nos últimos 24 meses. */
  trainingCount: number;
  tenureMonths: number | null;
  /** Interesse de carreira declarado no plano: o cargo-alvo, a mesma família ou nenhum. */
  interest: 'TARGET' | 'FAMILY' | null;
  openToMobility: boolean | null;
}

export interface Factor {
  key: FactorKey;
  label: string;
  /** 0–100; null quando não há dados (o factor sai do cálculo). */
  value: number | null;
  weight: number;
  detail: string;
}

export interface SkillMatch {
  skillId: number;
  name: string;
  level: number;
  requiredLevel: number;
  mandatory: boolean;
  validated: boolean;
}

export interface Evaluation {
  userId: number;
  fit: number;
  band: FitBand;
  coverage: number;
  factors: Factor[];
  strengths: SkillMatch[];
  gaps: SkillMatch[];
  mandatoryMissing: number;
}

const clamp = (n: number, lo = 0, hi = 100): number => Math.max(lo, Math.min(hi, n));
const round = (n: number): number => Math.round(n);

export function bandOf(fit: number): FitBand {
  return fit >= 75 ? 'STRONG' : fit >= 50 ? 'PARTIAL' : 'EARLY';
}

/** Cobertura ponderada das competências exigidas (um nível acima do exigido não compensa lacunas). */
export function skillsCoverage(
  reqs: readonly Requirement[],
  held: readonly HeldSkill[],
): { value: number | null; strengths: SkillMatch[]; gaps: SkillMatch[] } {
  if (reqs.length === 0) return { value: null, strengths: [], gaps: [] };
  const byId = new Map(held.map(h => [h.skillId, h]));
  let total = 0;
  let got = 0;
  const strengths: SkillMatch[] = [];
  const gaps: SkillMatch[] = [];
  for (const r of reqs) {
    const w = r.weight > 0 ? r.weight : 1;
    const h = byId.get(r.skillId);
    const level = h?.level ?? 0;
    const need = Math.max(1, r.requiredLevel);
    total += w;
    got += w * Math.min(level / need, 1);
    const m: SkillMatch = {
      skillId: r.skillId,
      name: r.name,
      level,
      requiredLevel: r.requiredLevel,
      mandatory: r.mandatory,
      validated: h?.validated ?? false,
    };
    (level >= need ? strengths : gaps).push(m);
  }
  return { value: total > 0 ? round((got / total) * 100) : null, strengths, gaps };
}

/** 5 ou mais formações concluídas em 24 meses = 100. */
export function trainingValue(count: number): number {
  return clamp(round((Math.max(0, count) / 5) * 100));
}

/** Tempo na organização, limitado a 5 anos (para não premiar antiguidade sem limite). */
export function experienceValue(months: number | null): number | null {
  if (months === null || months < 0) return null;
  return clamp(round((Math.min(months, 60) / 60) * 100));
}

export function interestValue(
  interest: PersonFacts['interest'],
  openToMobility: boolean | null,
): number | null {
  if (interest === 'TARGET') return 100;
  if (interest === 'FAMILY') return openToMobility ? 70 : 50;
  if (openToMobility === true) return 40;
  return null;
}

export function evaluatePerson(reqs: readonly Requirement[], p: PersonFacts): Evaluation {
  const cov = skillsCoverage(reqs, p.skills);
  const factors: Factor[] = [
    {
      key: 'SKILLS',
      label: 'Competências exigidas',
      value: cov.value,
      weight: TALENT_WEIGHTS.SKILLS,
      detail: reqs.length
        ? `${cov.strengths.length} de ${reqs.length} competências ao nível exigido.`
        : 'A posição não tem competências exigidas definidas.',
    },
    {
      key: 'PERFORMANCE',
      label: 'Desempenho nos ciclos formais',
      value: p.performance === null ? null : round(p.performance),
      weight: TALENT_WEIGHTS.PERFORMANCE,
      detail:
        p.performance === null
          ? 'Sem avaliação formal concluída.'
          : `Média de ${p.performanceCycles} avaliação(ões) formais do gestor.`,
    },
    {
      key: 'TRAINING',
      label: 'Formação recente',
      value: p.trainingCount > 0 ? trainingValue(p.trainingCount) : null,
      weight: TALENT_WEIGHTS.TRAINING,
      detail: p.trainingCount
        ? `${p.trainingCount} formação(ões) concluída(s) nos últimos 24 meses.`
        : 'Sem formações concluídas nos últimos 24 meses.',
    },
    {
      key: 'INTEREST',
      label: 'Interesse de carreira',
      value: interestValue(p.interest, p.openToMobility),
      weight: TALENT_WEIGHTS.INTEREST,
      detail:
        p.interest === 'TARGET'
          ? 'O plano de carreira aponta para esta função.'
          : p.interest === 'FAMILY'
            ? 'O plano de carreira aponta para a mesma família profissional.'
            : p.openToMobility
              ? 'Declarou abertura a mobilidade.'
              : 'Sem interesse declarado.',
    },
    {
      key: 'EXPERIENCE',
      label: 'Tempo na organização',
      value: experienceValue(p.tenureMonths),
      weight: TALENT_WEIGHTS.EXPERIENCE,
      detail:
        p.tenureMonths === null
          ? 'Data de admissão desconhecida.'
          : `${Math.floor(p.tenureMonths / 12)} ano(s) e ${p.tenureMonths % 12} mês(es), com tecto de 5 anos.`,
    },
  ];
  const used = factors.filter(f => f.value !== null);
  const weightSum = used.reduce((a, f) => a + f.weight, 0);
  const fit =
    weightSum > 0 ? round(used.reduce((a, f) => a + (f.value ?? 0) * f.weight, 0) / weightSum) : 0;
  return {
    userId: p.userId,
    fit,
    band: bandOf(fit),
    coverage: cov.value ?? 0,
    factors,
    strengths: cov.strengths,
    gaps: cov.gaps,
    mandatoryMissing: cov.gaps.filter(g => g.mandatory && g.level === 0).length,
  };
}

/** Ordena por aderência; desempata por cobertura e depois por identificador (estável). */
export function rankCandidates(evals: readonly Evaluation[], max: number): Evaluation[] {
  return evals
    .filter(e => e.coverage >= TALENT_LIMITS.minCoverage)
    .sort((a, b) => b.fit - a.fit || b.coverage - a.coverage || a.userId - b.userId)
    .slice(0, max);
}

/** Talento oculto: competências fortes que a função actual não exige, mas que outros cargos exigem. */
export interface RoleReqs {
  roleId: number;
  name: string;
  reqs: readonly Requirement[];
}

export interface HiddenTalent {
  userId: number;
  unusedSkills: { skillId: number; name: string; level: number }[];
  roles: { roleId: number; name: string; coverage: number }[];
}

export function discoverHidden(
  people: readonly { userId: number; currentRoleId: number | null; skills: readonly HeldSkill[] }[],
  roles: readonly RoleReqs[],
  skillNames: ReadonlyMap<number, string>,
  maxRolesPerPerson = 3,
): HiddenTalent[] {
  const roleById = new Map(roles.map(r => [r.roleId, r]));
  const out: HiddenTalent[] = [];
  for (const p of people) {
    if (p.currentRoleId === null) continue;
    const current = roleById.get(p.currentRoleId);
    if (!current) continue;
    const used = new Set(current.reqs.map(r => r.skillId));
    const strong = p.skills.filter(s => s.level >= TALENT_LIMITS.strongLevel);
    const unused = strong.filter(s => !used.has(s.skillId));
    if (unused.length === 0) continue;
    const unusedIds = new Set(unused.map(u => u.skillId));
    const matches = roles
      .filter(r => r.roleId !== p.currentRoleId && r.reqs.some(q => unusedIds.has(q.skillId)))
      .map(r => ({
        roleId: r.roleId,
        name: r.name,
        coverage: skillsCoverage(r.reqs, p.skills).value ?? 0,
      }))
      .filter(r => r.coverage >= TALENT_LIMITS.hiddenRoleCoverage)
      .sort((a, b) => b.coverage - a.coverage || a.roleId - b.roleId)
      .slice(0, maxRolesPerPerson);
    if (matches.length === 0) continue;
    out.push({
      userId: p.userId,
      unusedSkills: unused
        .filter(u =>
          roles.some(
            r => r.roleId !== p.currentRoleId && r.reqs.some(q => q.skillId === u.skillId),
          ),
        )
        .map(u => ({
          skillId: u.skillId,
          name: skillNames.get(u.skillId) ?? `#${u.skillId}`,
          level: u.level,
        })),
      roles: matches,
    });
  }
  return out.sort(
    (a, b) => (b.roles[0]?.coverage ?? 0) - (a.roles[0]?.coverage ?? 0) || a.userId - b.userId,
  );
}

/** Selecção para um grupo de desenvolvimento (mentoria, programa ou rotação). */
export interface PoolEntry {
  userId: number;
  reason: string;
  /** Resumo numérico mostrado ao lado (nível, desempenho ou aderência). */
  metric: { label: string; value: number };
}

export function selectPool(
  purpose: PoolPurpose,
  skillIds: readonly number[],
  minLevel: number,
  people: readonly PersonFacts[],
  max: number,
): PoolEntry[] {
  const wanted = new Set(skillIds);
  const out: (PoolEntry & { sort: number })[] = [];
  for (const p of people) {
    const mine = p.skills.filter(s => wanted.has(s.skillId));
    const best = mine.reduce((m, s) => Math.max(m, s.level), 0);
    if (purpose === 'MENTORING') {
      // Quem pode mentorar: nível alto na competência, de preferência validado pela chefia.
      const validated = mine.some(s => s.validated && s.level >= Math.max(4, minLevel));
      if (best >= Math.max(4, minLevel)) {
        out.push({
          userId: p.userId,
          reason: validated
            ? 'Nível alto, validado pela chefia, nas competências pedidas.'
            : 'Nível alto nas competências pedidas.',
          metric: { label: 'Nível', value: best },
          sort: best * 10 + (validated ? 5 : 0) + (p.performance ?? 0) / 100,
        });
      }
    } else if (purpose === 'DEVELOPMENT') {
      // Quem tem base e margem de crescimento, com desempenho formal sólido (quando existe).
      const solid = p.performance === null || p.performance >= 60;
      if (best >= 1 && best < Math.max(minLevel, 2) && solid) {
        out.push({
          userId: p.userId,
          reason: `Tem base (nível ${best}) e margem para chegar ao nível ${Math.max(minLevel, 2)}.`,
          metric: { label: 'Nível actual', value: best },
          sort: (p.performance ?? 50) + p.trainingCount * 3,
        });
      }
    } else {
      // Rotação: abertura declarada à mobilidade e base nas competências da área de destino.
      if (p.openToMobility === true && best >= 1) {
        out.push({
          userId: p.userId,
          reason: 'Declarou abertura a mobilidade e tem base nas competências da área.',
          metric: { label: 'Nível', value: best },
          sort: best * 10 + (p.performance ?? 0) / 100,
        });
      }
    }
  }
  return out
    .sort((a, b) => b.sort - a.sort || a.userId - b.userId)
    .slice(0, max)
    .map(({ sort: _sort, ...rest }) => rest);
}

/** Meses completos entre duas datas (nunca negativo). */
export function monthsBetween(from: Date | null, to: Date): number | null {
  if (!from) return null;
  const m = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  return Math.max(0, m);
}
