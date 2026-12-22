// src/health-safety/hs-risk-level.ts
// Cálculo puro do nível de risco (probabilidade × severidade). Os limiares vêm de HsSettings;
// sem configuração derivam-se proporcionalmente da escala (nunca de números legais fixos).
import { HsRiskLevel } from '@prisma/client';

export interface RiskScale {
  size: number;
  mediumFrom: number | null;
  highFrom: number | null;
  criticalFrom: number | null;
}

export function thresholds(s: RiskScale): { medium: number; high: number; critical: number } {
  const max = s.size * s.size;
  return {
    medium: s.mediumFrom ?? Math.ceil(max * 0.2),
    high: s.highFrom ?? Math.ceil(max * 0.4),
    critical: s.criticalFrom ?? Math.ceil(max * 0.64),
  };
}

export function riskScore(prob: number, sev: number): number {
  return prob * sev;
}

export function riskLevel(score: number, s: RiskScale): HsRiskLevel {
  const t = thresholds(s);
  if (score >= t.critical) return HsRiskLevel.CRITICAL;
  if (score >= t.high) return HsRiskLevel.HIGH;
  if (score >= t.medium) return HsRiskLevel.MEDIUM;
  return HsRiskLevel.LOW;
}

export const RISK_ORDER: Record<HsRiskLevel, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
  CRITICAL: 3,
};
