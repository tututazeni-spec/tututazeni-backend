// src/ai-hr/performance-insights/performance-logic.ts
// 16.4 AI Performance Insights — lógica pura (sem BD nem fornecedor). Calcula padrões agregados,
// sinais de enviesamento de avaliadores, relação desempenho × factores e alertas de equipa.
// Regras do módulo: nada aqui atribui notas a pessoas — as notas de entrada são as que os
// avaliadores humanos já deram, normalizadas para 0–100 só para se poderem comparar ciclos.
// Todos os agregados respeitam um número mínimo de pessoas; abaixo disso ficam suprimidos.
import { BIAS_THRESHOLDS, PERFORMANCE_LIMITS, TEAM_ALERT } from './performance-insights.constants';
import { classifyByRules, THEME_LABELS, ThemeCode } from '../sentiment/sentiment-logic';

export const round = (n: number, d = 1): number => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

export function mean(values: readonly number[]): number {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

/** Desvio-padrão populacional. */
export function stdev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map(v => (v - m) ** 2)));
}

/** Converte uma nota na escala do ciclo (ex.: 1–5) para 0–100. */
export function normalizeScore(score: number, scale: number): number {
  const s = scale > 0 ? scale : 5;
  return Math.max(0, Math.min(100, (score / s) * 100));
}

export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    dx += (xs[i] - mx) ** 2;
    dy += (ys[i] - my) ** 2;
  }
  if (dx === 0 || dy === 0) return null;
  return num / Math.sqrt(dx * dy);
}

// ── Padrões agregados por ciclo ──────────────────────────────────────────────

export interface CycleRef {
  id: number;
  name: string;
}

export interface ScoreRow {
  userId: number;
  groupKey: string;
  groupLabel: string;
  cycleId: number;
  /** 0–100 */
  score: number;
}

export interface TrendPoint {
  cycleId: number;
  cycleName: string;
  people: number;
  avg: number;
}

export type TrendDirection = 'UP' | 'DOWN' | 'STABLE';

export interface GroupTrend {
  key: string;
  label: string;
  points: TrendPoint[];
  /** Diferença entre o último e o penúltimo ciclo com dados (null se só houver um). */
  delta: number | null;
  direction: TrendDirection;
}

export const STABLE_BAND = 2;

function direction(delta: number | null): TrendDirection {
  if (delta === null || Math.abs(delta) < STABLE_BAND) return 'STABLE';
  return delta > 0 ? 'UP' : 'DOWN';
}

/** `cycles` vem do mais antigo para o mais recente. */
export function buildTrends(
  rows: readonly ScoreRow[],
  cycles: readonly CycleRef[],
  minGroup: number,
): { overall: GroupTrend; groups: GroupTrend[]; suppressedGroups: number } {
  const series = (subset: readonly ScoreRow[], key: string, label: string): GroupTrend | null => {
    const points: TrendPoint[] = [];
    for (const c of cycles) {
      const inCycle = subset.filter(r => r.cycleId === c.id);
      const people = new Set(inCycle.map(r => r.userId)).size;
      if (people < minGroup) continue;
      points.push({
        cycleId: c.id,
        cycleName: c.name,
        people,
        avg: round(mean(inCycle.map(r => r.score))),
      });
    }
    if (points.length === 0) return null;
    const delta =
      points.length >= 2
        ? round(points[points.length - 1].avg - points[points.length - 2].avg)
        : null;
    return { key, label, points, delta, direction: direction(delta) };
  };

  const overall = series(rows, 'all', 'Organização') ?? {
    key: 'all',
    label: 'Organização',
    points: [],
    delta: null,
    direction: 'STABLE',
  };
  const keys = new Map<string, string>();
  rows.forEach(r => keys.set(r.groupKey, r.groupLabel));
  const groups: GroupTrend[] = [];
  let suppressed = 0;
  for (const [key, label] of keys) {
    const s = series(
      rows.filter(r => r.groupKey === key),
      key,
      label,
    );
    if (s) groups.push(s);
    else suppressed += 1;
  }
  groups.sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0));
  return { overall, groups, suppressedGroups: suppressed };
}

// ── Dimensões mais fortes e mais fracas ──────────────────────────────────────

export interface DimensionRow {
  key: string;
  label: string;
  userId: number;
  /** 0–100 */
  score: number;
}

export interface DimensionStat {
  key: string;
  label: string;
  people: number;
  avg: number;
}

export function rankDimensions(
  rows: readonly DimensionRow[],
  minGroup: number,
  top = 3,
): { strongest: DimensionStat[]; weakest: DimensionStat[]; suppressed: number } {
  const byKey = new Map<string, DimensionRow[]>();
  rows.forEach(r => byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]));
  const stats: DimensionStat[] = [];
  let suppressed = 0;
  for (const [key, list] of byKey) {
    const people = new Set(list.map(r => r.userId)).size;
    if (people < minGroup) {
      suppressed += 1;
      continue;
    }
    stats.push({ key, label: list[0].label, people, avg: round(mean(list.map(r => r.score))) });
  }
  const sorted = [...stats].sort((a, b) => b.avg - a.avg);
  const strongest = sorted.slice(0, top);
  const weakest = sorted
    .slice(-top)
    .reverse()
    .filter(w => !strongest.some(s => s.key === w.key));
  return { strongest, weakest, suppressed };
}

// ── Enviesamento de avaliadores ──────────────────────────────────────────────

export type ReviewKind = 'SELF' | 'MANAGER' | 'PEER' | 'R360';

export interface ReviewInput {
  userId: number;
  cycleId: number;
  reviewerId: number | null;
  type: ReviewKind;
  /** 0–100 */
  score: number;
  /** Níveis das competências desta avaliação (escala 1–5), para o efeito de halo. */
  competencyLevels?: readonly number[];
}

export type BiasCode = 'LENIENT' | 'HARSH' | 'CENTRAL_TENDENCY' | 'HALO' | 'DISCREPANCY';

export const BIAS_LABELS: Readonly<Record<BiasCode, string>> = {
  LENIENT: 'Tendência para notas altas (indulgência)',
  HARSH: 'Tendência para notas baixas (rigor)',
  CENTRAL_TENDENCY: 'Notas muito concentradas no meio (tendência central)',
  HALO: 'Notas muito uniformes entre competências (efeito de halo)',
  DISCREPANCY: 'Diferença sistemática face a outros avaliadores da mesma pessoa',
};

export interface BiasSignal {
  code: BiasCode;
  label: string;
  detail: string;
}

export interface ReviewerFinding {
  reviewerId: number;
  reviews: number;
  mean: number;
  sd: number;
  /** Diferença à média da organização, em pontos. */
  deviation: number;
  /** Média das alterações feitas na calibração (calibrada − inicial), em pontos; null se não houver. */
  calibrationShift: number | null;
  signals: BiasSignal[];
  flagged: boolean;
}

export interface BiasAnalysis {
  orgMean: number;
  orgSd: number;
  analysedReviewers: number;
  /** Avaliadores com poucas avaliações: só se conta quantos são. */
  suppressedReviewers: number;
  flagged: number;
  findings: ReviewerFinding[];
  note: string | null;
}

/** Variação média entre competências dentro de cada avaliação (escala 1–5). */
export function withinReviewSpread(reviews: readonly ReviewInput[]): number | null {
  const spreads = reviews
    .filter(r => (r.competencyLevels?.length ?? 0) >= BIAS_THRESHOLDS.haloMinCompetencies)
    .map(r => stdev(r.competencyLevels ?? []));
  return spreads.length >= PERFORMANCE_LIMITS.minReviewsPerReviewer ? mean(spreads) : null;
}

export function analyseReviewerBias(
  reviews: readonly ReviewInput[],
  calibrationShiftByReviewer: ReadonlyMap<number, number> = new Map(),
  minReviews: number = PERFORMANCE_LIMITS.minReviewsPerReviewer,
): BiasAnalysis {
  const formal = reviews.filter(r => r.type === 'MANAGER' && r.reviewerId !== null);
  const orgScores = formal.map(r => r.score);
  const orgMean = mean(orgScores);
  const orgSd = stdev(orgScores);

  const byReviewer = new Map<number, ReviewInput[]>();
  formal.forEach(r => byReviewer.set(r.reviewerId, [...(byReviewer.get(r.reviewerId) ?? []), r]));

  // Pares «formal vs. restantes avaliadores da mesma pessoa e ciclo».
  const others = new Map<string, number[]>();
  reviews
    .filter(r => r.type === 'PEER' || r.type === 'R360')
    .forEach(r => {
      const k = `${r.userId}:${r.cycleId}`;
      others.set(k, [...(others.get(k) ?? []), r.score]);
    });

  const findings: ReviewerFinding[] = [];
  let suppressed = 0;
  const qualified = [...byReviewer.entries()].filter(([, list]) => list.length >= minReviews);
  const canCompare = qualified.length >= 2 && orgSd > 0;

  for (const [reviewerId, list] of byReviewer) {
    if (list.length < minReviews) {
      suppressed += 1;
      continue;
    }
    const scores = list.map(r => r.score);
    const m = mean(scores);
    const sd = stdev(scores);
    const deviation = m - orgMean;
    const signals: BiasSignal[] = [];

    if (canCompare) {
      const limit = Math.max(BIAS_THRESHOLDS.leniencySd * orgSd, BIAS_THRESHOLDS.leniencyMinPoints);
      if (deviation >= limit) {
        signals.push({
          code: 'LENIENT',
          label: BIAS_LABELS.LENIENT,
          detail: `Média ${round(m)} contra ${round(orgMean)} na organização (+${round(deviation)} pontos).`,
        });
      } else if (deviation <= -limit) {
        signals.push({
          code: 'HARSH',
          label: BIAS_LABELS.HARSH,
          detail: `Média ${round(m)} contra ${round(orgMean)} na organização (${round(deviation)} pontos).`,
        });
      }
      if (sd < BIAS_THRESHOLDS.centralSdRatio * orgSd && sd <= BIAS_THRESHOLDS.centralMaxSd) {
        signals.push({
          code: 'CENTRAL_TENDENCY',
          label: BIAS_LABELS.CENTRAL_TENDENCY,
          detail: `Variação entre pessoas de ${round(sd)} pontos, contra ${round(orgSd)} na organização.`,
        });
      }
    }

    const spread = withinReviewSpread(list);
    if (spread !== null && spread <= BIAS_THRESHOLDS.haloMaxSd) {
      signals.push({
        code: 'HALO',
        label: BIAS_LABELS.HALO,
        detail: `As competências de cada pessoa variam em média só ${round(spread, 2)} níveis.`,
      });
    }

    const gaps: number[] = [];
    list.forEach(r => {
      const o = others.get(`${r.userId}:${r.cycleId}`);
      if (o?.length) gaps.push(r.score - mean(o));
    });
    if (gaps.length >= BIAS_THRESHOLDS.discrepancyMinPairs) {
      const gap = mean(gaps);
      if (Math.abs(gap) >= BIAS_THRESHOLDS.discrepancyPoints) {
        signals.push({
          code: 'DISCREPANCY',
          label: BIAS_LABELS.DISCREPANCY,
          detail: `Em ${gaps.length} pessoas, fica em média ${round(Math.abs(gap))} pontos ${
            gap > 0 ? 'acima' : 'abaixo'
          } dos outros avaliadores.`,
        });
      }
    }

    findings.push({
      reviewerId,
      reviews: list.length,
      mean: round(m),
      sd: round(sd),
      deviation: round(deviation),
      calibrationShift: calibrationShiftByReviewer.has(reviewerId)
        ? round(calibrationShiftByReviewer.get(reviewerId))
        : null,
      signals,
      flagged: signals.length > 0,
    });
  }
  findings.sort(
    (a, b) =>
      Number(b.flagged) - Number(a.flagged) || Math.abs(b.deviation) - Math.abs(a.deviation),
  );

  return {
    orgMean: round(orgMean),
    orgSd: round(orgSd),
    analysedReviewers: findings.length,
    suppressedReviewers: suppressed,
    flagged: findings.filter(f => f.flagged).length,
    findings,
    note: canCompare
      ? null
      : 'Há menos de dois avaliadores com avaliações suficientes: não é possível comparar indulgência ou rigor.',
  };
}

// ── Desempenho × factores ────────────────────────────────────────────────────

export type FactorKey = 'TRAINING' | 'TENURE' | 'OVERTIME';

export const FACTOR_LABELS: Readonly<Record<FactorKey, string>> = {
  TRAINING: 'Formações concluídas',
  TENURE: 'Antiguidade (anos)',
  OVERTIME: 'Horas extra aprovadas',
};

export interface FactorPoint {
  userId: number;
  /** 0–100 */
  score: number;
  value: number;
}

export type Strength = 'NEGLIGIBLE' | 'WEAK' | 'MODERATE' | 'STRONG';

export interface FactorResult {
  factor: FactorKey;
  label: string;
  people: number;
  /** Coeficiente de Pearson, arredondado; null se não for calculável. */
  r: number | null;
  strength: Strength;
  direction: 'POSITIVE' | 'NEGATIVE' | 'NONE';
  note: string;
}

export const CAUSALITY_NOTE =
  'Correlação não implica causalidade: é um padrão do grupo, não uma explicação.';

export function strengthOf(r: number | null): Strength {
  const a = Math.abs(r ?? 0);
  if (a < 0.2) return 'NEGLIGIBLE';
  if (a < 0.4) return 'WEAK';
  if (a < 0.6) return 'MODERATE';
  return 'STRONG';
}

/** Devolve null se não houver pessoas suficientes (para não expor padrões individuais). */
export function correlateFactor(
  factor: FactorKey,
  points: readonly FactorPoint[],
  minPeople: number = PERFORMANCE_LIMITS.minPeopleForFactors,
): FactorResult | null {
  const people = new Set(points.map(p => p.userId)).size;
  if (people < minPeople) return null;
  const r = pearson(
    points.map(p => p.value),
    points.map(p => p.score),
  );
  const strength = strengthOf(r);
  return {
    factor,
    label: FACTOR_LABELS[factor],
    people,
    r: r === null ? null : round(r, 2),
    strength,
    direction: r === null || strength === 'NEGLIGIBLE' ? 'NONE' : r > 0 ? 'POSITIVE' : 'NEGATIVE',
    note: CAUSALITY_NOTE,
  };
}

// ── Alertas ao nível da equipa ───────────────────────────────────────────────

export interface TeamSnapshot {
  people: number;
  avgScore: number | null;
  goalsTotal: number;
  goalsCompleted: number;
  goalsAtRisk: number;
}

export interface TeamInput {
  key: string;
  label: string;
  current: TeamSnapshot;
  previous: TeamSnapshot | null;
}

export type TeamAlertCode = 'GOALS_DROP' | 'SCORE_DROP' | 'GOALS_AT_RISK';

export interface TeamAlert {
  key: string;
  label: string;
  code: TeamAlertCode;
  severity: 'WARNING' | 'CRITICAL';
  message: string;
}

const pct = (part: number, total: number): number => (total > 0 ? (part / total) * 100 : 0);

/** Alertas descrevem a equipa, nunca pessoas; equipas abaixo do mínimo não geram alertas. */
export function detectTeamAlerts(teams: readonly TeamInput[], minGroup: number): TeamAlert[] {
  const out: TeamAlert[] = [];
  for (const t of teams) {
    if (t.current.people < minGroup) continue;
    const cur = pct(t.current.goalsCompleted, t.current.goalsTotal);
    const risk = pct(t.current.goalsAtRisk, t.current.goalsTotal);
    if (
      t.previous &&
      t.previous.people >= minGroup &&
      t.previous.goalsTotal > 0 &&
      t.current.goalsTotal > 0
    ) {
      const drop = pct(t.previous.goalsCompleted, t.previous.goalsTotal) - cur;
      if (drop >= TEAM_ALERT.goalCompletionDrop) {
        out.push({
          key: t.key,
          label: t.label,
          code: 'GOALS_DROP',
          severity: drop >= TEAM_ALERT.goalCompletionDrop * 2 ? 'CRITICAL' : 'WARNING',
          message: `Os objectivos cumpridos desceram ${round(drop, 0)} pontos percentuais face ao ciclo anterior (${round(cur, 0)}% cumpridos).`,
        });
      }
    }
    if (
      t.previous?.avgScore != null &&
      t.current.avgScore != null &&
      t.previous.people >= minGroup
    ) {
      const drop = t.previous.avgScore - t.current.avgScore;
      if (drop >= TEAM_ALERT.scoreDrop) {
        out.push({
          key: t.key,
          label: t.label,
          code: 'SCORE_DROP',
          severity: drop >= TEAM_ALERT.scoreDrop * 2 ? 'CRITICAL' : 'WARNING',
          message: `A média das avaliações da equipa desceu ${round(drop)} pontos (de 100) face ao ciclo anterior.`,
        });
      }
    }
    if (t.current.goalsTotal >= minGroup && risk >= TEAM_ALERT.atRiskShare) {
      out.push({
        key: t.key,
        label: t.label,
        code: 'GOALS_AT_RISK',
        severity: risk >= TEAM_ALERT.atRiskShare * 1.5 ? 'CRITICAL' : 'WARNING',
        message: `${round(risk, 0)}% dos objectivos da equipa estão em risco ou fora do rumo.`,
      });
    }
  }
  return out.sort((a, b) => Number(b.severity === 'CRITICAL') - Number(a.severity === 'CRITICAL'));
}

// ── Resumo de feedback e guia de conversa (alternativa sem IA) ───────────────

export interface CommentSummary {
  themes: { label: string; summary: string; examples: string[] }[];
  strengths: string[];
  improvements: string[];
  draft: string;
}

/** Excerto curto de um texto já mascarado. */
export const excerpt = (text: string, max = 140): string =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

export function summariseByRules(comments: readonly string[]): CommentSummary {
  const stats = new Map<ThemeCode, { positive: string[]; negative: string[]; neutral: string[] }>();
  for (const c of comments) {
    const v = classifyByRules(c);
    for (const theme of v.themes) {
      const s = stats.get(theme) ?? { positive: [], negative: [], neutral: [] };
      (v.sentiment === 'POSITIVE'
        ? s.positive
        : v.sentiment === 'NEGATIVE'
          ? s.negative
          : s.neutral
      ).push(c);
      stats.set(theme, s);
    }
  }
  const ordered = [...stats.entries()].sort(
    (a, b) =>
      b[1].positive.length +
      b[1].negative.length +
      b[1].neutral.length -
      (a[1].positive.length + a[1].negative.length + a[1].neutral.length),
  );
  const themes = ordered.slice(0, 5).map(([code, s]) => {
    const total = s.positive.length + s.negative.length + s.neutral.length;
    return {
      label: THEME_LABELS[code],
      summary: `${total} comentário(s): ${s.positive.length} positivo(s), ${s.negative.length} a melhorar, ${s.neutral.length} neutro(s).`,
      examples: [...s.positive, ...s.negative, ...s.neutral].slice(0, 2).map(t => excerpt(t)),
    };
  });
  const strengths = ordered
    .filter(([, s]) => s.positive.length > s.negative.length)
    .slice(0, 3)
    .map(([code]) => THEME_LABELS[code]);
  const improvements = ordered
    .filter(([, s]) => s.negative.length > s.positive.length)
    .slice(0, 3)
    .map(([code]) => THEME_LABELS[code]);
  const draft = comments.length
    ? [
        `Foram considerados ${comments.length} comentário(s) do processo de avaliação.`,
        strengths.length ? `Pontos fortes mais referidos: ${strengths.join(', ')}.` : null,
        improvements.length
          ? `Pontos a desenvolver mais referidos: ${improvements.join(', ')}.`
          : null,
        'Rascunho gerado por regras (a IA não esteve disponível): reveja e complete com a sua observação.',
      ]
        .filter((s): s is string => Boolean(s))
        .join(' ')
    : 'Não há comentários qualitativos neste ciclo para resumir.';
  return { themes, strengths, improvements, draft };
}

export interface PersonFacts {
  cycleName: string;
  /** 0–100, nota que os avaliadores já deram. */
  score: number | null;
  previousScore: number | null;
  goals: { title: string; status: string; progress: number }[];
  strongest: string[];
  weakest: string[];
  trainingsCompleted: number;
}

export interface ConversationGuide {
  opening: string;
  discussionPoints: string[];
  questions: string[];
  language: { avoid: string; prefer: string }[];
  followUp: string[];
}

export const GOAL_STATUS_PT: Readonly<Record<string, string>> = {
  ON_TRACK: 'no rumo',
  AT_RISK: 'em risco',
  OFF_TRACK: 'fora do rumo',
  COMPLETED: 'concluído',
};

export function guideByRules(f: PersonFacts): ConversationGuide {
  const points: string[] = [];
  const done = f.goals.filter(g => g.status === 'COMPLETED');
  const risky = f.goals.filter(g => g.status === 'AT_RISK' || g.status === 'OFF_TRACK');
  if (f.goals.length) {
    points.push(
      `Objectivos: ${done.length} de ${f.goals.length} concluído(s) no ciclo «${f.cycleName}».`,
    );
  }
  risky
    .slice(0, 3)
    .forEach(g =>
      points.push(
        `Objectivo «${g.title}» ${GOAL_STATUS_PT[g.status] ?? g.status} (${g.progress}%): perceber obstáculos e apoio necessário.`,
      ),
    );
  if (f.score !== null && f.previousScore !== null) {
    const d = round(f.score - f.previousScore);
    if (Math.abs(d) >= STABLE_BAND) {
      points.push(
        `A avaliação ${d > 0 ? 'subiu' : 'desceu'} ${Math.abs(d)} pontos (de 100) face ao ciclo anterior: explorar o que mudou.`,
      );
    }
  }
  if (f.strongest.length) points.push(`Reconhecer pontos fortes: ${f.strongest.join(', ')}.`);
  if (f.weakest.length) points.push(`Conversar sobre desenvolvimento em: ${f.weakest.join(', ')}.`);
  if (f.trainingsCompleted > 0)
    points.push(`Formações concluídas no período: ${f.trainingsCompleted}.`);
  return {
    opening:
      'Comece por agradecer o trabalho feito e por explicar que a conversa serve para planear o próximo período em conjunto.',
    discussionPoints: points.length
      ? points
      : [
          'Ainda há poucos factos registados: peça à pessoa que descreva o ciclo com as suas palavras.',
        ],
    questions: [
      'O que correu melhor neste período, na sua opinião?',
      'Onde sentiu mais dificuldade e que apoio teria ajudado?',
      'Que competências quer desenvolver no próximo ciclo?',
      'O que posso fazer, como gestor, para o ajudar a atingir os objectivos?',
    ],
    language: [
      {
        avoid: 'Você é desorganizado.',
        prefer: 'Notei que dois prazos foram ultrapassados; como podemos planear melhor?',
      },
      {
        avoid: 'Nunca mostra iniciativa.',
        prefer: 'Gostaria de ver mais propostas suas nas reuniões; o que o impede?',
      },
      {
        avoid: 'O seu trabalho é fraco.',
        prefer: 'Neste objectivo o resultado ficou aquém do combinado; vamos ver o que mudar.',
      },
    ],
    followUp: [
      'Registar acordos e prazos por escrito e partilhá-los com a pessoa.',
      'Marcar uma revisão de acompanhamento a meio do próximo ciclo.',
    ],
  };
}
