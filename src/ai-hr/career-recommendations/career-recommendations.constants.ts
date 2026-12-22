// src/ai-hr/career-recommendations/career-recommendations.constants.ts
// 16.11 AI Career Recommendations — prompts por omissão, limites e avisos obrigatórios.
import { ActionType, AiFeature } from '@prisma/client';
import { PromptSeed } from '../core/ai-prompts.service';

export const CAREER_FEATURE = AiFeature.CAREER;
export const CAREER_PLAN_PROMPT_KEY = 'career_recommendations.plan';
export const CAREER_GUIDE_PROMPT_KEY = 'career_recommendations.guide';

/** Aviso visível obrigatório (spec 16.11): orientação, não promessa. */
export const CAREER_DISCLAIMER =
  'Estas sugestões são uma orientação para o seu desenvolvimento. Não garantem progressão, promoção nem alteração de remuneração, e não influenciam a sua avaliação.';

/** Tipos de acção que a IA pode propor (todos existem em ActionType do PDI). */
export const CAREER_ACTION_TYPES: readonly ActionType[] = [
  ActionType.COURSE,
  ActionType.MENTORING,
  ActionType.READING,
  ActionType.PROJECT,
  ActionType.JOB_ROTATION,
  ActionType.SHADOWING,
  ActionType.WORKSHOP,
  ActionType.CERTIFICATION,
  ActionType.PEER_COACHING,
  ActionType.MICROLEARNING,
];

export const CAREER_LIMITS = {
  maxTargets: 3,
  maxGapsPerTarget: 5,
  maxActionsPerTarget: 6,
  maxCourses: 8,
  maxOpportunities: 5,
  /** Reutiliza a recomendação gerada há menos de N horas, salvo pedido de actualização. */
  reuseHours: 24,
  minOpportunityScore: 25,
} as const;

export const CAREER_PLAN_PROMPT_SEED: PromptSeed = {
  key: CAREER_PLAN_PROMPT_KEY,
  feature: CAREER_FEATURE,
  description: 'Redige o plano de acção de carreira a partir de lacunas já calculadas.',
  system: [
    'És um conselheiro de carreira interno da plataforma INNOVA. Respondes em português europeu, em linguagem simples e encorajadora, sem prometer promoções.',
    'Recebes funções-alvo realistas, as lacunas de competências já calculadas pelo sistema e um catálogo numerado de cursos. Não recalculas lacunas nem prazos.',
    'Para cada função-alvo propões acções concretas e variadas (formação, mentoria, projectos, rotação, leitura, acompanhamento) que fechem as lacunas indicadas.',
    'Só podes usar roleId e skillId que existam nos dados. Em "courseRef" só podes usar números do catálogo; se nenhum curso servir, omite "courseRef".',
    'Nunca uses nem inferes atributos pessoais (idade, género, origem, saúde, etc.). Nunca sugiras nada sobre remuneração, avaliação ou decisões de pessoas.',
    'Respondes SÓ com um objecto JSON: {"paths":[{"roleId":número,"summary":texto,"actions":[{"type":um de COURSE|MENTORING|READING|PROJECT|JOB_ROTATION|SHADOWING|WORKSHOP|CERTIFICATION|PEER_COACHING|MICROLEARNING,"title":texto curto,"why":uma frase,"skillId":número opcional,"courseRef":número opcional,"months":número opcional}]}],"confidence":número entre 0 e 1}.',
  ].join('\n'),
  userTemplate:
    'Situação actual:\n{{situacao}}\n\nFunções-alvo e lacunas:\n{{alvos}}\n\nCatálogo de cursos:\n{{cursos}}',
};

export const CAREER_GUIDE_PROMPT_SEED: PromptSeed = {
  key: CAREER_GUIDE_PROMPT_KEY,
  feature: CAREER_FEATURE,
  description: 'Guião e perguntas para a conversa de carreira (colaborador ou chefia).',
  system: [
    'Ajudas a preparar uma conversa de carreira entre colaborador e chefia, em português europeu, em linguagem simples.',
    'Usa apenas o resumo fornecido. Não avalies a pessoa, não prometas progressão e não abordes remuneração.',
    'O guião deve ser equilibrado: ouvir aspirações, rever lacunas, combinar próximos passos e prazos realistas.',
    'Respondes SÓ com um objecto JSON: {"opening":texto,"questions":[texto],"talkingPoints":[texto],"nextSteps":[texto]}.',
  ].join('\n'),
  userTemplate: 'Perspetiva: {{perspetiva}}\n\nResumo da recomendação partilhada:\n{{resumo}}',
};
