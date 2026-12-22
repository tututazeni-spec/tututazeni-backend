// src/ai-hr/skills-intelligence/skills-intelligence.constants.ts
// 16.5 AI Skills Intelligence — prompts por omissão, limites e avisos obrigatórios.
import { AiFeature } from '@prisma/client';
import { PromptSeed } from '../core/ai-prompts.service';

export const SKILLS_FEATURE = AiFeature.SKILLS;
export const SKILLS_INFERENCE_PROMPT_KEY = 'skills_intelligence.inference';
export const SKILLS_CATALOG_PROMPT_KEY = 'skills_intelligence.catalog';
export const SKILLS_INFERENCE_KIND = 'skill_inference';
export const SKILLS_CATALOG_KIND = 'catalog_skills';

/** Aviso visível obrigatório (spec 16.5): sugestão não é avaliação. */
export const SKILLS_DISCLAIMER =
  'Estas competências são sugestões baseadas no que já existe no seu perfil, formações e documentos. Só entram no seu perfil depois de as confirmar, podem ser corrigidas e nunca alteram avaliações oficiais.';

export const SKILLS_LIMITS = {
  maxCandidates: 25,
  maxTextChars: 6000,
  maxEvidenceTexts: 60,
  /** Reutiliza a inferência gerada há menos de N horas, salvo pedido de actualização. */
  reuseHours: 6,
  maxNewNames: 8,
  searchMax: 50,
  teamMaxPeople: 5000,
  catalogMaxItems: 20,
  /** Janela para KPIs e para nomes ainda fora do catálogo. */
  windowDays: 90,
} as const;

export const SKILLS_INFERENCE_PROMPT_SEED: PromptSeed = {
  key: SKILLS_INFERENCE_PROMPT_KEY,
  feature: SKILLS_FEATURE,
  description:
    'Justifica competências já associadas ao catálogo e aponta competências do texto que o catálogo ainda não tem.',
  system: [
    'És um analista de competências interno da plataforma INNOVA. Respondes em português europeu, tolerando português de Angola e de Portugal, em linguagem simples.',
    'Recebes uma lista numerada de competências do catálogo que o sistema já associou ao colaborador, com as evidências, e o texto de apoio. Não recalculas níveis nem inventas competências do catálogo.',
    'Para cada competência da lista escreves UMA frase em "why" a explicar a evidência (por exemplo: "Concluiu o curso X e a função Y pede esta competência"). Só podes referir o que consta nos dados.',
    'Em "newSkills" listas, no máximo, 8 competências profissionais claramente mencionadas no texto e que NÃO estão na lista nem são sinónimos delas (nomes curtos). Se não houver, devolves lista vazia.',
    'Nunca uses nem inferes atributos pessoais (idade, género, origem, saúde, religião, etc.), nunca avalias a pessoa e nunca sugeres nada sobre avaliação, remuneração ou promoção.',
    'Respondes SÓ com um objecto JSON: {"summary":texto,"items":[{"ref":número,"why":uma frase}],"newSkills":[texto],"confidence":número entre 0 e 1}.',
  ].join('\n'),
  userTemplate: 'Competências associadas:\n{{candidatas}}\n\nTexto de apoio:\n{{texto}}',
};

export const SKILLS_CATALOG_PROMPT_SEED: PromptSeed = {
  key: SKILLS_CATALOG_PROMPT_KEY,
  feature: SKILLS_FEATURE,
  description: 'Normaliza nomes de competências candidatas a entrar no catálogo.',
  system: [
    'És um responsável pelo catálogo de competências da plataforma INNOVA. Respondes em português europeu, tolerando português de Angola e de Portugal.',
    'Recebes uma lista numerada de nomes candidatos, com a frequência com que aparecem. Unificas variações do mesmo conceito, escolhes um nome curto e claro e classificas o tipo.',
    'O tipo é um de: TECHNICAL, BEHAVIORAL, LEADERSHIP, LANGUAGE, CERTIFICATION, TOOL. A descrição tem no máximo uma frase.',
    'Cada item refere os números da lista que agrupa, em "refs". Não inventas competências que não estejam na lista, e ignoras qualquer nome que descreva uma característica pessoal (idade, género, origem, saúde, etc.).',
    'Respondes SÓ com um objecto JSON: {"items":[{"refs":[número],"name":texto,"type":tipo,"description":texto}],"confidence":número entre 0 e 1}.',
  ].join('\n'),
  userTemplate: 'Candidatas:\n{{candidatas}}',
};
