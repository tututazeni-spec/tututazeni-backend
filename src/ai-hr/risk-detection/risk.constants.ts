// src/ai-hr/risk-detection/risk.constants.ts
// 16.12 AI Risk Detection — aviso obrigatório e limites.
import { AiFeature } from '@prisma/client';

export const RISK_FEATURE = AiFeature.RISK;

export const RISK_DISCLAIMER =
  'Os sinais descrevem situações e processos (documentos, horários, cadastro, posições), nunca «perfis» de pessoas, e não classificam colaboradores como risco. Nada é decidido automaticamente: cada sinal passa por revisão humana. Dados clínicos, denúncias e conteúdo disciplinar não são usados.';

export const RISK_LIMITS = {
  maxPageSize: 100,
  defaultPageSize: 25,
  /** Janela de aprendizagem com decisões anteriores. */
  learningDays: 90,
  trendWeeks: 8,
  maxSignalsPerScan: 200,
} as const;
