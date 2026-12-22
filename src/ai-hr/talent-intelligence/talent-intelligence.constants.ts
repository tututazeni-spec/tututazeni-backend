// src/ai-hr/talent-intelligence/talent-intelligence.constants.ts
// 16.6 AI Talent Intelligence — prompts por omissão, limites e avisos obrigatórios.
import { AiFeature } from '@prisma/client';
import { PromptSeed } from '../core/ai-prompts.service';

export const TALENT_FEATURE = AiFeature.TALENT;
export const TALENT_EXPLAIN_PROMPT_KEY = 'talent_intelligence.explain';
export const TALENT_CANDIDATES_KIND = 'talent_candidates';
export const TALENT_POOL_KIND = 'talent_pool';

/** Aviso visível obrigatório (spec 16.6): sugestão para revisão humana, sem rótulos secretos. */
export const TALENT_DISCLAIMER =
  'Sugestões para revisão humana, só entre pessoas que aceitaram ser consideradas. Não decidem promoções, designações nem exclusões, não são uma classificação de potencial e não ficam registadas no perfil de ninguém. Cada consulta fica registada.';

export const TALENT_LIMITS = {
  /** Máximo de candidatos devolvidos por consulta. */
  maxCandidates: 15,
  maxPool: 20,
  maxHidden: 30,
  maxSearch: 40,
  maxCompare: 4,
  /** Cobertura mínima das competências exigidas para aparecer como sugestão. */
  minCoverage: 25,
  /** Pessoas avaliadas por consulta (limite de segurança). */
  maxPopulation: 3000,
  /** Reutiliza a consulta gerada há menos de N horas, salvo pedido de actualização. */
  reuseHours: 6,
  /** Nível mínimo para uma competência contar como «forte» (descoberta de talento oculto). */
  strongLevel: 3,
  /** Mínimo de cobertura de um cargo para o sugerir na descoberta de talento oculto. */
  hiddenRoleCoverage: 60,
  /** Janela do relatório de enviesamento e dos KPIs. */
  windowDays: 90,
} as const;

/** Pesos dos factores; um factor sem dados sai e os restantes são renormalizados. */
export const TALENT_WEIGHTS = {
  SKILLS: 50,
  PERFORMANCE: 20,
  TRAINING: 10,
  INTEREST: 10,
  EXPERIENCE: 10,
} as const;

export const TALENT_EXPLAIN_PROMPT_SEED: PromptSeed = {
  key: TALENT_EXPLAIN_PROMPT_KEY,
  feature: TALENT_FEATURE,
  description:
    'Redige a justificação de cada candidato interno a partir de factores já calculados.',
  system: [
    'Ajudas a equipa de RH a rever candidatos internos, em português europeu, em linguagem simples e neutra.',
    'Recebes uma posição-alvo e uma lista numerada de candidatos anónimos, com factores já calculados pelo sistema. Não recalculas nem alteras valores.',
    'Para cada candidato escreves UMA frase que explica, só com os factores fornecidos, porque aparece na lista e o que falta desenvolver.',
    'Nunca uses nem inferes atributos pessoais (idade, género, origem, saúde, estado civil, etc.). Nunca classifiques a pessoa como "talento" ou "baixo potencial" e nunca recomendes promover ou excluir alguém.',
    'Respondes SÓ com um objecto JSON: {"summary":texto,"items":[{"ref":número,"why":texto}],"confidence":número entre 0 e 1}.',
  ].join('\n'),
  userTemplate: 'Posição-alvo:\n{{alvo}}\n\nCandidatos:\n{{candidatos}}',
};
