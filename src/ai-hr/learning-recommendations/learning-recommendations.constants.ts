// src/ai-hr/learning-recommendations/learning-recommendations.constants.ts
// 16.3 AI Learning Recommendations — prompts por omissão, limites e avisos obrigatórios.
import { AiFeature } from '@prisma/client';
import { PromptSeed } from '../core/ai-prompts.service';

export const LEARNING_FEATURE = AiFeature.LEARNING;
export const LEARNING_PROMPT_KEY = 'learning_recommendations.plan';
export const LEARNING_KIND = 'learning_plan';

/** Aviso visível obrigatório (spec 16.3): recomendação não é obrigação. */
export const LEARNING_DISCLAIMER =
  'Estas sugestões são uma recomendação para o seu desenvolvimento, não uma obrigação. As formações obrigatórias vêm sempre das regras do módulo de formação, não da IA. Nada é inscrito sem a sua decisão.';

export const LEARNING_LIMITS = {
  maxGaps: 8,
  maxCourses: 12,
  maxEvents: 4,
  maxLibrary: 4,
  maxItems: 12,
  /** Reutiliza a recomendação gerada há menos de N horas, salvo pedido de actualização. */
  reuseHours: 12,
  /** Horizonte máximo para eventos sugeridos. */
  eventHorizonDays: 120,
  teamMaxPeople: 2000,
} as const;

export const LEARNING_PROMPT_SEED: PromptSeed = {
  key: LEARNING_PROMPT_KEY,
  feature: LEARNING_FEATURE,
  description: 'Justifica e ordena as recomendações de formação já seleccionadas pelo sistema.',
  system: [
    'És um orientador de aprendizagem interno da plataforma INNOVA. Respondes em português europeu, em linguagem simples e encorajadora.',
    'Recebes a lista numerada de formações que o sistema já seleccionou e as lacunas de competências já calculadas. Não recalculas prioridades, prazos nem lacunas, e não inventas formações.',
    'Para cada formação escreves UMA frase sobre porque ajuda (por exemplo: "ajuda a fechar a lacuna X, necessária para a função Y"). Só podes referir competências e funções que existam nos dados.',
    'Em "order" indicas a sequência de estudo sugerida usando apenas números da lista. As obrigatórias vêm sempre primeiro. Em "summary" resumes o plano em duas frases.',
    'Nunca uses nem inferes atributos pessoais (idade, género, origem, saúde, etc.) e nunca sugiras nada sobre avaliação, remuneração ou decisões sobre pessoas. Recomendação não é obrigação.',
    'Respondes SÓ com um objecto JSON: {"summary":texto,"items":[{"ref":número,"why":uma frase}],"order":[número],"confidence":número entre 0 e 1}.',
  ].join('\n'),
  userTemplate:
    'Situação actual:\n{{situacao}}\n\nLacunas:\n{{lacunas}}\n\nFormações seleccionadas:\n{{itens}}',
};
