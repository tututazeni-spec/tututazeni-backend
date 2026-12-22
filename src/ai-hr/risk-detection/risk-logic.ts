// src/ai-hr/risk-detection/risk-logic.ts
// 16.12 — lógica pura: limiares, severidade, estados de revisão e aprendizagem com falsos positivos.
// Sinais descrevem situações e processos, nunca «perfis» de pessoas.
import { AiRiskStatus } from '@prisma/client';

export type RiskCategory = 'CONFORMIDADE' | 'PESSOAS' | 'PROCESSOS' | 'DADOS';
export type RiskSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const RISK_TYPES = [
  'DOC_EXPIRY',
  'ABSENTEEISM_SPIKE',
  'OVERTIME_EXCESS',
  'REST_VIOLATION',
  'ABNORMAL_EXITS',
  'CRITICAL_WITHOUT_SUCCESSOR',
  'DATA_INCONSISTENCY',
  'SLA_AT_RISK',
  'PAYROLL_ANOMALY',
  'UNUSUAL_ACCESS',
] as const;
export type RiskType = (typeof RISK_TYPES)[number];

export const RISK_CATEGORY: Record<RiskType, RiskCategory> = {
  DOC_EXPIRY: 'CONFORMIDADE',
  ABSENTEEISM_SPIKE: 'PESSOAS',
  OVERTIME_EXCESS: 'PESSOAS',
  REST_VIOLATION: 'PESSOAS',
  ABNORMAL_EXITS: 'PESSOAS',
  CRITICAL_WITHOUT_SUCCESSOR: 'PESSOAS',
  DATA_INCONSISTENCY: 'DADOS',
  SLA_AT_RISK: 'PROCESSOS',
  PAYROLL_ANOMALY: 'PROCESSOS',
  UNUSUAL_ACCESS: 'DADOS',
};

export const RISK_TYPE_LABEL: Record<RiskType, string> = {
  DOC_EXPIRY: 'Documentos a vencer ou vencidos',
  ABSENTEEISM_SPIKE: 'Pico de absentismo',
  OVERTIME_EXCESS: 'Excesso de horas extra',
  REST_VIOLATION: 'Dias de trabalho demasiado longos',
  ABNORMAL_EXITS: 'Saídas acima do habitual',
  CRITICAL_WITHOUT_SUCCESSOR: 'Posição crítica sem sucessor suficiente',
  DATA_INCONSISTENCY: 'Inconsistências de cadastro',
  SLA_AT_RISK: 'Pedidos de suporte fora do prazo de resposta',
  PAYROLL_ANOMALY: 'Anomalias na folha de pagamento',
  UNUSUAL_ACCESS: 'Acessos incomuns a dados sensíveis',
};

/** Limiares por omissão (afináveis por tenant em AiFeatureConfig.options.thresholds). */
export const DEFAULT_THRESHOLDS: Record<string, number> = {
  /** Dias para considerar um documento «a vencer». */
  docExpiryDays: 30,
  /** Subida (pontos percentuais) do absentismo dos últimos 30 dias sobre a média dos 90 anteriores. */
  absenteeismRisePoints: 3,
  /** Horas extra médias por pessoa, por mês, a partir das quais há excesso. */
  overtimeHoursPerPerson: 20,
  /** Minutos de trabalho num dia a partir dos quais se considera dia demasiado longo. */
  longDayMinutes: 720,
  /** Dias demasiado longos, por grupo, nos últimos 30 dias. */
  longDaysPerGroup: 5,
  /** Desvios-padrão acima da média mensal de saídas. */
  exitsSd: 2,
  /** Variação (%) do total bruto de uma folha face à anterior. */
  payrollVariationPct: 25,
  /** Recibos de terceiros consultados por um mesmo utilizador num dia. */
  accessPayslipsPerDay: 30,
  /** Horas até ao fim do prazo de 1.ª resposta para contar como «em risco». */
  slaWarningHours: 2,
};

export type Sensitivity = 'LOW' | 'NORMAL' | 'HIGH';
export const SENSITIVITY_FACTOR: Record<Sensitivity, number> = { LOW: 1.5, NORMAL: 1, HIGH: 0.7 };

export interface RiskConfig {
  sensitivity: Partial<Record<RiskType, Sensitivity>>;
  thresholds: Record<string, number>;
  disabled: RiskType[];
}

export function parseRiskConfig(raw: unknown): RiskConfig {
  const o = (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}) as Record<
    string,
    unknown
  >;
  const sens: Partial<Record<RiskType, Sensitivity>> = {};
  const rs =
    o.sensitivity && typeof o.sensitivity === 'object'
      ? (o.sensitivity as Record<string, unknown>)
      : {};
  for (const t of RISK_TYPES) {
    const v = rs[t];
    if (v === 'LOW' || v === 'NORMAL' || v === 'HIGH') sens[t] = v;
  }
  const th: Record<string, number> = { ...DEFAULT_THRESHOLDS };
  const rt =
    o.thresholds && typeof o.thresholds === 'object'
      ? (o.thresholds as Record<string, unknown>)
      : {};
  for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
    const v = rt[k];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) th[k] = v;
  }
  const disabled = (Array.isArray(o.disabled) ? o.disabled : []).filter((t): t is RiskType =>
    (RISK_TYPES as readonly string[]).includes(t as string),
  );
  return { sensitivity: sens, thresholds: th, disabled };
}

/** Multiplicador final do limiar: sensibilidade configurada × aprendizagem com falsos positivos. */
export function thresholdFactor(type: RiskType, cfg: RiskConfig, learning: number): number {
  return SENSITIVITY_FACTOR[cfg.sensitivity[type] ?? 'NORMAL'] * learning;
}

export interface TypeFeedback {
  confirmed: number;
  falsePositive: number;
  resolved: number;
}

/**
 * Falsos positivos reduzem alertas semelhantes: com ≥ 3 decisões e ≥ 60% de falsos positivos,
 * o limiar sobe 25–50% (nunca desliga o tipo; a desactivação é decisão humana).
 */
export function learningFactor(fb: TypeFeedback): number {
  const decided = fb.confirmed + fb.falsePositive + fb.resolved;
  if (decided < 3) return 1;
  const rate = fb.falsePositive / decided;
  if (rate >= 0.8) return 1.5;
  if (rate >= 0.6) return 1.25;
  return 1;
}

export function severityByRatio(ratio: number): RiskSeverity {
  if (ratio >= 2.5) return 'CRITICAL';
  if (ratio >= 1.75) return 'HIGH';
  if (ratio >= 1.25) return 'MEDIUM';
  return 'LOW';
}

export const SEVERITY_RANK: Record<RiskSeverity, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

/** Transições permitidas (Novo → Em análise → Confirmado / Falso positivo / Resolvido). */
const TRANSITIONS: Record<AiRiskStatus, AiRiskStatus[]> = {
  NEW: ['IN_REVIEW'],
  IN_REVIEW: ['CONFIRMED', 'FALSE_POSITIVE', 'RESOLVED'],
  CONFIRMED: ['RESOLVED'],
  FALSE_POSITIVE: [],
  RESOLVED: [],
};

export function canTransition(from: AiRiskStatus, to: AiRiskStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Decisões finais exigem comentário (rastreabilidade). */
export function needsComment(to: AiRiskStatus): boolean {
  return to === 'CONFIRMED' || to === 'FALSE_POSITIVE' || to === 'RESOLVED';
}

/** Chave estável: o mesmo sinal não se duplica; muda com o período/valor-âncora. */
export function dedupeKey(type: RiskType, anchor: string): string {
  return `${type}:${anchor}`.slice(0, 160);
}

export interface PrecisionRow {
  type: string;
  generated: number;
  confirmed: number;
  falsePositive: number;
  resolved: number;
  pending: number;
  /** confirmados+resolvidos ÷ decididos (0–100), null sem decisões. */
  precision: number | null;
}

export function precisionOf(
  confirmed: number,
  resolved: number,
  falsePositive: number,
): number | null {
  const decided = confirmed + resolved + falsePositive;
  return decided === 0 ? null : Math.round(((confirmed + resolved) / decided) * 100);
}

/** Marcadores de conteúdo proibido como entrada (clínico, denúncias, disciplinar). */
const FORBIDDEN_WORDS =
  /diagn[oó]stic|doen[cç]a|baixa m[eé]dica|den[uú]ncia|disciplinar|processo disciplinar/i;
export function containsForbidden(text: string): boolean {
  return FORBIDDEN_WORDS.test(text);
}
