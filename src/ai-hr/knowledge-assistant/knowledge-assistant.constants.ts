// src/ai-hr/knowledge-assistant/knowledge-assistant.constants.ts
// 16.10 AI Knowledge Assistant — fontes indexáveis, limites, prompt por omissão e exclusões.
import { AiFeature } from '@prisma/client';
import { PromptSeed } from '../core/ai-prompts.service';

export const KNOWLEDGE_FEATURE = AiFeature.KNOWLEDGE;
export const KNOWLEDGE_PROMPT_KEY = 'knowledge_assistant.answer';

/** Fontes que a 16.10 sabe indexar. Não cria repositório novo: lê o que já existe (1.5.3). */
export const KNOWLEDGE_SOURCE_TYPES = ['KNOWLEDGE_ARTICLE', 'LIBRARY', 'DOCUMENT'] as const;
export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number];

export const KNOWLEDGE_SOURCE_LABELS: Record<KnowledgeSourceType, string> = {
  KNOWLEDGE_ARTICLE: 'Base de conhecimento',
  LIBRARY: 'Biblioteca',
  DOCUMENT: 'Documentos institucionais',
};

/**
 * Por omissão só entram artigos da Base de conhecimento e da Biblioteca. Os Documentos (que têm
 * regras de acesso mais finas) ficam desligados até o administrador os activar.
 */
export const DEFAULT_SOURCES: Record<KnowledgeSourceType, boolean> = {
  KNOWLEDGE_ARTICLE: true,
  LIBRARY: true,
  DOCUMENT: false,
};

export interface KnowledgeOptions {
  sources: Record<KnowledgeSourceType, boolean>;
  /** Palavras que, no título/etiquetas, impedem a indexação (somam-se às de segurança). */
  excludeKeywords: string[];
  /** Minutos que se estima poupar por pergunta respondida (KPI «tickets evitados»). */
  minutesPerAnswer?: number;
}

export const KNOWLEDGE_LIMITS = {
  /** Tamanho alvo de cada pedaço (caracteres). */
  chunkChars: 1200,
  /** Máximo de pedaços por documento (evita OCR gigantes). */
  maxChunksPerSource: 40,
  /** Pedaços devolvidos pela pesquisa e enviados ao modelo. */
  topK: 6,
  /** Abaixo desta pontuação (ts_rank_cd) não há base suficiente. */
  minScore: 0.02,
  /** Caracteres de cada excerto enviado ao modelo. */
  excerptChars: 1100,
  /** Itens lidos por lote na indexação. */
  batch: 200,
  historyMessages: 4,
  historyChars: 600,
} as const;

/**
 * Conteúdo confidencial que nunca deve ser indexado por engano (spec 16.10): processos
 * disciplinares, denúncias, dados clínicos e pareceres jurídicos privilegiados. Aplica-se ao
 * título e às etiquetas; políticas gerais sobre estes temas (ex.: «Política do canal de
 * denúncias») não são afectadas porque o padrão procura processos/casos concretos.
 */
export const CONFIDENTIAL_TITLE_PATTERNS: readonly RegExp[] = [
  /processo\s+disciplinar\s+(n|d|de|do|da)\b/i,
  /\bnota\s+de\s+culpa\b/i,
  /\bden[uú]ncia\s+(n|d|de|do|da)\b/i,
  /\bcaso\s+de\s+den[uú]ncia\b/i,
  /\bficha\s+cl[ií]nica\b/i,
  /\batestado\s+m[eé]dico\b/i,
  /\bboletim\s+de\s+sa[uú]de\b/i,
  /\bparecer\s+jur[ií]dico\b/i,
  /\bprivilegiad[oa]\b/i,
  /\bconfidencial\b/i,
];

export const KNOWLEDGE_PROMPT_SEED: PromptSeed = {
  key: KNOWLEDGE_PROMPT_KEY,
  feature: KNOWLEDGE_FEATURE,
  description: 'Responde a perguntas usando apenas excertos numerados dos documentos internos.',
  system: [
    'És o assistente de conhecimento de RH da plataforma INNOVA. Respondes em português europeu, em linguagem simples.',
    'Respondes EXCLUSIVAMENTE com base nos excertos numerados em <dados origem="fontes">. Nunca uses conhecimento externo, nunca inventes prazos, valores, leis ou procedimentos.',
    'Se os excertos não permitirem responder com segurança, devolve "answered": false e explica em "answer" que não há informação suficiente nos documentos.',
    'Não decides sobre pessoas (contratar, avaliar, sancionar, remunerar): se a pergunta o exigir, devolve "answered": false e diz que a decisão é humana.',
    'Quando excertos se contradizem, indica a diferença e prefere o que se refere à versão mais recente.',
    'Respondes SÓ com um objecto JSON: {"answered": true ou false, "answer": texto, "used": lista dos números dos excertos que usaste, "confidence": número entre 0 e 1}.',
    '"used" só pode conter números de excertos que existam; não escrevas os números de excerto dentro de "answer".',
  ].join('\n'),
  userTemplate:
    'Conversa anterior:\n{{historico}}\n\nExcertos:\n{{fontes}}\n\nPergunta:\n{{pergunta}}',
};

export const NO_ANSWER_TEXT =
  'Não encontrei nos documentos internos informação suficiente para responder com segurança. Pode reformular a pergunta ou pedir ajuda ao atendimento de RH.';
