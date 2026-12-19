// ============================================================
// INNOVA — MATRIZ 9 BOX — MOTOR DE CÁLCULO (funções puras)
// Performance (0-100) e Potencial (0-100) a partir de indicadores reais,
// classificação em Baixo/Médio/Alto e posição na matriz. Sem acesso à base
// de dados: o serviço (nine-box-matrix.service.ts) reúne os indicadores e
// chama estas funções. Pesos e limiares entram por `NineBoxConfig` para a
// fase B (configuração pelo administrador) não exigir alterar este ficheiro.
// ============================================================

export type Level = 'LOW' | 'MID' | 'HIGH';
/** Chave de posição: `${performance}_${potential}`. */
export type BoxKey = `${Level}_${Level}`;

export interface NineBoxConfig {
  performanceWeights: {
    formal: number;
    objectives: number;
    productivity: number;
    competencies: number;
  };
  potentialWeights: {
    learning: number;
    adaptability: number;
    leadership: number;
    futureRoles: number;
    competencyEvolution: number;
  };
  /** Limites inferiores: abaixo de `mid` = baixo; a partir de `high` = alto. */
  thresholds: { mid: number; high: number };
}

export const DEFAULT_NINE_BOX_CONFIG: NineBoxConfig = {
  performanceWeights: { formal: 0.4, objectives: 0.3, productivity: 0.15, competencies: 0.15 },
  potentialWeights: {
    learning: 0.25,
    adaptability: 0.2,
    leadership: 0.2,
    futureRoles: 0.2,
    competencyEvolution: 0.15,
  },
  thresholds: { mid: 60, high: 80 },
};

/** Indicadores já normalizados 0-100; `null` = não existe fonte real. */
export interface PerformanceIndicators {
  formal: number | null;
  objectives: number | null;
  productivity: number | null;
  competencies: number | null;
}

export interface PotentialIndicators {
  learning: number | null;
  adaptability: number | null;
  leadership: number | null;
  futureRoles: number | null;
  competencyEvolution: number | null;
  /** Nota global de potencial (0-100), só usada se não houver nenhum factor. */
  overall?: number | null;
}

export interface ScoreResult {
  score: number;
  /** Indicadores que contribuíram (os ausentes não recebem valor fictício). */
  sources: string[];
}

/**
 * Média ponderada só dos indicadores existentes: o peso dos ausentes é
 * redistribuído pelos presentes (nunca se inventa um valor para o que falta).
 */
function weightedAvailable(
  values: Record<string, number | null | undefined>,
  weights: Record<string, number>,
): ScoreResult | null {
  let total = 0;
  let weightSum = 0;
  const sources: string[] = [];
  for (const [key, weight] of Object.entries(weights)) {
    const v = values[key];
    if (v === null || v === undefined || Number.isNaN(v) || weight <= 0) continue;
    total += clamp(v) * weight;
    weightSum += weight;
    sources.push(key);
  }
  if (weightSum === 0) return null;
  return { score: round1(total / weightSum), sources };
}

export function computePerformance(
  ind: PerformanceIndicators,
  config: NineBoxConfig = DEFAULT_NINE_BOX_CONFIG,
): ScoreResult | null {
  // A avaliação formal aprovada é obrigatória (sem ela não há classificação).
  if (ind.formal === null) return null;
  return weightedAvailable({ ...ind }, config.performanceWeights);
}

export function computePotential(
  ind: PotentialIndicators,
  config: NineBoxConfig = DEFAULT_NINE_BOX_CONFIG,
): ScoreResult | null {
  const { overall, ...factors } = ind;
  const fromFactors = weightedAvailable({ ...factors }, config.potentialWeights);
  if (fromFactors) return fromFactors;
  // Sem factores: só a nota global de potencial atribuída na avaliação.
  if (overall !== null && overall !== undefined)
    return { score: round1(clamp(overall)), sources: ['overall'] };
  return null;
}

export function levelOf(score: number, config: NineBoxConfig = DEFAULT_NINE_BOX_CONFIG): Level {
  if (score >= config.thresholds.high) return 'HIGH';
  if (score >= config.thresholds.mid) return 'MID';
  return 'LOW';
}

export const BOX_LABELS: Record<BoxKey, string> = {
  HIGH_HIGH: 'Alto Potencial',
  HIGH_MID: 'Colaborador de Alto Desempenho',
  HIGH_LOW: 'Especialista',
  MID_HIGH: 'Talento Emergente',
  MID_MID: 'Contribuidor Essencial',
  MID_LOW: 'Necessita Orientação',
  LOW_HIGH: 'Diamante em Bruto',
  LOW_MID: 'Em Desenvolvimento',
  LOW_LOW: 'Acção Imediata',
};

export const ALL_BOXES: BoxKey[] = (['HIGH', 'MID', 'LOW'] as Level[]).flatMap(potential =>
  (['LOW', 'MID', 'HIGH'] as Level[]).map(performance => `${performance}_${potential}` as BoxKey),
);

export interface Classification {
  performance: number;
  potential: number;
  performanceLevel: Level;
  potentialLevel: Level;
  box: BoxKey;
  label: string;
  performanceSources: string[];
  potentialSources: string[];
}

export function classify(
  perf: ScoreResult,
  pot: ScoreResult,
  config: NineBoxConfig = DEFAULT_NINE_BOX_CONFIG,
): Classification {
  const performanceLevel = levelOf(perf.score, config);
  const potentialLevel = levelOf(pot.score, config);
  const box = `${performanceLevel}_${potentialLevel}` as BoxKey;
  return {
    performance: perf.score,
    potential: pot.score,
    performanceLevel,
    potentialLevel,
    box,
    label: BOX_LABELS[box],
    performanceSources: perf.sources,
    potentialSources: pot.sources,
  };
}

export type InsufficientReason =
  'NO_REVIEW' | 'REVIEW_NOT_APPROVED' | 'NO_POTENTIAL_DATA' | 'NO_PERFORMANCE_DATA';

export const INSUFFICIENT_REASON_LABEL: Record<InsufficientReason, string> = {
  NO_REVIEW: 'Sem avaliação de desempenho no período',
  REVIEW_NOT_APPROVED: 'Avaliação de desempenho ainda não aprovada',
  NO_POTENTIAL_DATA: 'Sem avaliação de potencial',
  NO_PERFORMANCE_DATA: 'Dados de desempenho insuficientes',
};

function clamp(v: number): number {
  return Math.min(100, Math.max(0, v));
}
function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
