// src/ai-hr/knowledge-assistant/knowledge-assistant.service.ts
// 16.10 AI Knowledge Assistant (RAG com ACL). Fluxo: pesquisa filtrada pelas permissões do
// utilizador → confirmação de que a fonte continua vigente → modelo (só vê excertos a que o
// utilizador já tinha acesso) → citações construídas pelo servidor a partir dos excertos usados
// (nunca texto do modelo) → "não sei" quando não há base suficiente, alimentando as lacunas
// da Base de conhecimento. Nunca executa acções: o ticket é uma proposta que o utilizador decide.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AiDataClass, AiSuggestion, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AiGatewayService, aiFailed, AiRunFailure } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { AiSuggestionsService } from '../core/ai-suggestions.service';
import { JsonSchema } from '../core/ai-output';
import { AI_ADMIN_ROLES, AI_AUDIT } from '../core/ai-hr.constants';
import { detectForbiddenCategories } from '../hr-assistant/hr-assistant.service';
import {
  KNOWLEDGE_FEATURE,
  KNOWLEDGE_LIMITS,
  KNOWLEDGE_PROMPT_KEY,
  KNOWLEDGE_PROMPT_SEED,
  KNOWLEDGE_SOURCE_LABELS,
  KnowledgeSourceType,
  NO_ANSWER_TEXT,
} from './knowledge-assistant.constants';
import { KnowledgeAskDto, UpdateKnowledgeSourcesDto } from './knowledge-assistant.dto';
import { KnowledgeIndexService, readOptions } from './knowledge-index.service';
import { KnowledgeHit, KnowledgeRetriever, KnowledgeViewer } from './knowledge-retriever';
import { excerpt } from './knowledge-text';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const KPI_WINDOW_DAYS = 30;
const DEFAULT_MINUTES_PER_ANSWER = 10;

interface AnswerOut {
  answered: boolean;
  answer: string;
  used: number[];
  confidence: number;
}

const ANSWER_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    answered: { type: 'boolean' },
    answer: { type: 'string', maxLength: 5000 },
    used: { type: 'array', items: { type: 'number', min: 1, max: 20 }, maxItems: 10 },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

export interface KnowledgeCitation {
  n: number;
  sourceType: KnowledgeSourceType;
  sourceId: string;
  sourceLabel: string;
  title: string;
  section: string | null;
  version: string | null;
  link: string;
  excerpt: string;
  /** Fonte com revisão em atraso: a resposta pode estar desactualizada. */
  outdated: boolean;
}

/** Metadados guardados em AiConversationMessage.sources para as respostas do assistente. */
export interface KnowledgeMessageMeta {
  answered: boolean;
  citations: KnowledgeCitation[];
  question: string;
}

export type KnowledgeAskResult =
  | {
      ok: true;
      conversationId: string;
      message: {
        id: string;
        role: 'assistant';
        content: string;
        answered: boolean;
        confidence: number;
        citations: KnowledgeCitation[];
        createdAt: Date;
      };
    }
  | { ok: false; status: AiRunFailure; message: string };

export function sourceLink(type: KnowledgeSourceType, id: string): string {
  if (type === 'KNOWLEDGE_ARTICLE') return `/knowledge?article=${id}`;
  if (type === 'LIBRARY') return `/library/${id}`;
  return '/documents';
}

/** Constrói as citações a partir dos números que o modelo diz ter usado (ignora os inválidos). */
export function buildCitations(
  live: readonly { hit: KnowledgeHit; outdated: boolean }[],
  usedRaw: readonly number[],
): KnowledgeCitation[] {
  const used = [...new Set(usedRaw)].filter(n => Number.isInteger(n) && n >= 1 && n <= live.length);
  return used.map((n, i) => {
    const h = live[n - 1];
    const type = h.hit.sourceType as KnowledgeSourceType;
    return {
      n: i + 1,
      sourceType: type,
      sourceId: h.hit.sourceId,
      sourceLabel: KNOWLEDGE_SOURCE_LABELS[type] ?? h.hit.sourceType,
      title: h.hit.title,
      section: h.hit.section,
      version: h.hit.version,
      link: sourceLink(type, h.hit.sourceId),
      excerpt: excerpt(h.hit.content, 280),
      outdated: h.outdated,
    };
  });
}

@Injectable()
export class KnowledgeAssistantService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly retriever: KnowledgeRetriever,
    private readonly index: KnowledgeIndexService,
    private readonly audit: AuditService,
  ) {}

  private assertCanUse(user: CurrentUserData): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException('O perfil de auditoria não pode usar o assistente.');
    }
  }

  private assertCanGovern(user: CurrentUserData): void {
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) {
      throw new ForbiddenException('Só Administração e RH gerem as fontes indexadas.');
    }
  }

  private async viewer(user: CurrentUserData): Promise<KnowledgeViewer> {
    const row = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { departmentId: true },
    });
    const roleName = user.role?.name ?? '';
    return {
      roleName,
      departmentId: row?.departmentId ?? null,
      global: GLOBAL_ROLES.includes(roleName),
    };
  }

  private async ensurePrompt(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, KNOWLEDGE_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId),
    ]);
    const canGovern = GLOBAL_ROLES.includes(user.role?.name ?? '');
    const opts = readOptions(feat.options);
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: (user.role?.name ?? '') !== Role.AUDITOR,
      canGovern,
      sources: (Object.keys(opts.sources) as KnowledgeSourceType[]).map(type => ({
        type,
        label: KNOWLEDGE_SOURCE_LABELS[type],
        enabled: opts.sources[type],
      })),
      kpis: await this.kpis(user, tenantId),
    };
  }

  // ── Perguntar ──────────────────────────────────────────────────────────────
  async ask(user: CurrentUserData, dto: KnowledgeAskDto): Promise<KnowledgeAskResult> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompt(tenantId);
    const question = dto.question.replace(/\s+/g, ' ').trim();

    const conversation = dto.conversationId
      ? await this.ownConversation(user, tenantId, dto.conversationId)
      : null;
    const forbidden = detectForbiddenCategories(question);
    const viewer = await this.viewer(user);

    // 1. Pesquisa já filtrada pelas permissões; depois confirma que a fonte continua vigente.
    const raw =
      forbidden.length > 0
        ? []
        : await this.retriever.search(tenantId, question, viewer, KNOWLEDGE_LIMITS.topK);
    const live = await this.keepLive(tenantId, raw);

    let answered = false;
    let content = NO_ANSWER_TEXT;
    let confidence = 0;
    let citations: KnowledgeCitation[] = [];

    if (forbidden.length > 0) {
      content =
        'Este pedido envolve dados que nunca são enviados a IA (clínicos, denúncias, disciplinares, sindicais ou credenciais). Consulte directamente o atendimento de RH.';
    } else if (live.length > 0) {
      const history = conversation ? await this.history(conversation.id) : '';
      const me = await this.prisma.user.findUnique({
        where: { id: user.id },
        select: { fullName: true },
      });
      const out = await this.gateway.run<AnswerOut>({
        user,
        feature: KNOWLEDGE_FEATURE,
        purpose: 'Responder a uma pergunta com base nos documentos internos',
        promptKey: KNOWLEDGE_PROMPT_KEY,
        vars: {
          pergunta: question,
          historico: history || 'nenhuma',
          fontes: live
            .map(
              (h, i) =>
                `[${i + 1}] ${h.hit.title}${h.hit.section ? ` — ${h.hit.section}` : ''}${h.hit.version ? ` (${h.hit.version})` : ''}${h.outdated ? ' [REVISÃO EM ATRASO]' : ''}\n${excerpt(h.hit.content)}`,
            )
            .join('\n\n'),
        },
        dataClass: AiDataClass.PSEUDONYMIZED,
        dataCategories: ['question', 'internal_documents'],
        knownNames: me?.fullName ? [me.fullName] : [],
        schema: ANSWER_SCHEMA,
        maxTokens: 900,
        temperature: 0.1,
      });
      if (aiFailed(out)) return { ok: false, status: out.status, message: out.message };
      const cites = buildCitations(live, out.data.used);
      if (out.data.answered && cites.length > 0) {
        answered = true;
        content = out.data.answer;
        confidence = out.data.confidence;
        citations = cites;
      } else if (!out.data.answered && out.data.answer) {
        content = out.data.answer;
      }
    }

    // 2. Registo da pergunta (lacuna se ficou sem resposta) e persistência privada.
    await this.prisma.knowledgeSearchLog
      .create({
        data: {
          query: question.slice(0, 200),
          userId: user.id,
          resultsCount: answered ? citations.length : 0,
        },
      })
      .catch((): void => undefined);

    const convo =
      conversation ??
      (await this.prisma.aiConversation.create({
        data: {
          tenantId,
          userId: user.id,
          feature: KNOWLEDGE_FEATURE,
          title: question.slice(0, 60),
        },
      }));
    await this.prisma.aiConversationMessage.create({
      data: { conversationId: convo.id, role: 'user', content: question },
    });
    const meta: KnowledgeMessageMeta = { answered, citations, question };
    const reply = await this.prisma.aiConversationMessage.create({
      data: {
        conversationId: convo.id,
        role: 'assistant',
        content,
        sources: meta as unknown as Prisma.InputJsonValue,
      },
    });
    await this.prisma.aiConversation.update({
      where: { id: convo.id },
      data: { updatedAt: new Date() },
    });

    return {
      ok: true,
      conversationId: convo.id,
      message: {
        id: reply.id,
        role: 'assistant',
        content,
        answered,
        confidence,
        citations,
        createdAt: reply.createdAt,
      },
    };
  }

  private async history(conversationId: string): Promise<string> {
    const rows = await this.prisma.aiConversationMessage.findMany({
      where: { conversationId },
      orderBy: { createdAt: 'desc' },
      take: KNOWLEDGE_LIMITS.historyMessages,
    });
    return rows
      .reverse()
      .map(
        m =>
          `${m.role === 'user' ? 'Utilizador' : 'Assistente'}: ${m.content.slice(0, KNOWLEDGE_LIMITS.historyChars)}`,
      )
      .join('\n');
  }

  /**
   * Confirma na fonte que o documento continua vigente (publicado, aprovado, não arquivado nem
   * apagado). O que já não é elegível sai do índice nesse instante, sem esperar pela indexação.
   */
  private async keepLive(
    tenantId: string,
    hits: KnowledgeHit[],
  ): Promise<{ hit: KnowledgeHit; outdated: boolean }[]> {
    if (hits.length === 0) return [];
    const now = new Date();
    const ids = (t: KnowledgeSourceType): string[] =>
      hits.filter(h => h.sourceType === t).map(h => h.sourceId);
    const nums = (t: KnowledgeSourceType): number[] =>
      ids(t)
        .map(Number)
        .filter(n => Number.isInteger(n));
    const [articles, library, docs] = await Promise.all([
      ids('KNOWLEDGE_ARTICLE').length
        ? this.prisma.knowledgeArticle.findMany({
            where: {
              id: { in: nums('KNOWLEDGE_ARTICLE') },
              status: 'PUBLISHED',
              accessLevel: { not: 'CONFIDENTIAL' },
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
            select: { id: true },
          })
        : [],
      ids('LIBRARY').length
        ? this.prisma.libraryItem.findMany({
            where: {
              id: { in: ids('LIBRARY') },
              deletedAt: null,
              isApproved: true,
              OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
            },
            select: { id: true },
          })
        : [],
      ids('DOCUMENT').length
        ? this.prisma.document.findMany({
            where: {
              id: { in: nums('DOCUMENT') },
              status: 'ACTIVE',
              deletedAt: null,
              archivedAt: null,
            },
            select: { id: true, reviewAt: true },
          })
        : [],
    ]);
    const aliveArticles = new Set(articles.map(a => String(a.id)));
    const aliveLibrary = new Set(library.map(l => l.id));
    const reviewByDoc = new Map(docs.map(d => [String(d.id), d.reviewAt] as const));
    const out: { hit: KnowledgeHit; outdated: boolean }[] = [];
    const dead = new Map<string, Set<string>>();
    for (const hit of hits) {
      let ok = false;
      let outdated = false;
      if (hit.sourceType === 'KNOWLEDGE_ARTICLE') ok = aliveArticles.has(hit.sourceId);
      else if (hit.sourceType === 'LIBRARY') ok = aliveLibrary.has(hit.sourceId);
      else if (hit.sourceType === 'DOCUMENT') {
        ok = reviewByDoc.has(hit.sourceId);
        const review = reviewByDoc.get(hit.sourceId);
        outdated = !!review && review < now;
      }
      if (ok) {
        out.push({ hit, outdated });
      } else {
        const set = dead.get(hit.sourceType) ?? new Set<string>();
        set.add(hit.sourceId);
        dead.set(hit.sourceType, set);
      }
    }
    for (const [type, set] of dead) {
      await this.prisma.aiKnowledgeChunk
        .deleteMany({ where: { tenantId, sourceType: type, sourceId: { in: [...set] } } })
        .catch((): void => undefined);
    }
    return out;
  }

  // ── Histórico privado ──────────────────────────────────────────────────────
  private async ownConversation(user: CurrentUserData, tenantId: string, id: string) {
    const row = await this.prisma.aiConversation.findFirst({
      where: { id, tenantId, userId: user.id, feature: KNOWLEDGE_FEATURE },
    });
    if (!row) throw new NotFoundException('Conversa não encontrada.');
    return row;
  }

  async listConversations(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiConversation.findMany({
      where: { tenantId, userId: user.id, feature: KNOWLEDGE_FEATURE },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
    });
  }

  async getConversation(user: CurrentUserData, id: string) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const convo = await this.ownConversation(user, tenantId, id);
    const messages = await this.prisma.aiConversationMessage.findMany({
      where: { conversationId: convo.id },
      orderBy: { createdAt: 'asc' },
    });
    return { id: convo.id, title: convo.title, messages };
  }

  async deleteConversation(user: CurrentUserData, id: string) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const convo = await this.ownConversation(user, tenantId, id);
    await this.prisma.aiConversation.delete({ where: { id: convo.id } });
    await this.audit.logEntity(user.id, 'DELETE', 'AiConversation', convo.id, {});
    return { deleted: 1 };
  }

  private async findOwnAnswer(user: CurrentUserData, tenantId: string, messageId: string) {
    const msg = await this.prisma.aiConversationMessage.findFirst({
      where: {
        id: messageId,
        role: 'assistant',
        conversation: { tenantId, userId: user.id, feature: KNOWLEDGE_FEATURE },
      },
    });
    if (!msg) throw new NotFoundException('Mensagem não encontrada.');
    return msg;
  }

  async feedback(user: CurrentUserData, messageId: string, helpful: boolean) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const msg = await this.findOwnAnswer(user, tenantId, messageId);
    await this.prisma.aiConversationMessage.update({ where: { id: msg.id }, data: { helpful } });
    return { id: msg.id, helpful };
  }

  /**
   * Integração com o atendimento (13): quando a resposta não resolve, prepara um pedido de
   * atendimento com o contexto da pergunta. É uma PROPOSTA (AiSuggestion) que o utilizador
   * confirma; o módulo de atendimento de RH ainda não existe no código, por isso a criação do
   * ticket em si fica para quando se ligar ao destino.
   */
  async proposeTicket(user: CurrentUserData, messageId: string): Promise<AiSuggestion> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const msg = await this.findOwnAnswer(user, tenantId, messageId);
    const meta = (msg.sources ?? {}) as Partial<KnowledgeMessageMeta>;
    const question = meta.question ?? 'Pergunta sem texto registado';
    return this.suggestions.create({
      feature: KNOWLEDGE_FEATURE,
      kind: 'knowledge.OPEN_TICKET',
      title: `Pedido ao atendimento de RH: ${question.slice(0, 120)}`,
      payload: {
        kind: 'OPEN_TICKET',
        subject: question.slice(0, 200),
        description: `Pergunta feita ao assistente de conhecimento sem resposta suficiente nos documentos internos:\n${question}`,
        answered: meta.answered ?? false,
        sources: (meta.citations ?? []).map(c => ({ title: c.title, version: c.version })),
      },
      rationale:
        'O assistente não encontrou base suficiente nos documentos internos. Só é criado um pedido se o confirmar.',
      confidence: 1,
      dataCategories: ['question'],
      limitations: 'Proposta gerada a pedido do utilizador; reveja o texto antes de aceitar.',
      createdById: user.id,
    });
  }

  // ── Governação das fontes ──────────────────────────────────────────────────
  async sources(user: CurrentUserData) {
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const feat = await this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId);
    const opts = readOptions(feat.options);
    const stats = await this.index.stats(tenantId);
    return {
      excludeKeywords: opts.excludeKeywords,
      sources: stats.map(s => ({
        ...s,
        label: KNOWLEDGE_SOURCE_LABELS[s.type],
        enabled: opts.sources[s.type],
      })),
    };
  }

  async updateSources(user: CurrentUserData, dto: UpdateKnowledgeSourcesDto) {
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const feat = await this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId);
    const current = readOptions(feat.options);
    const next = {
      ...((feat.options as Record<string, unknown> | null) ?? {}),
      sources: { ...current.sources, ...(dto.sources ?? {}) },
      excludeKeywords: dto.excludeKeywords ?? current.excludeKeywords,
      ...(dto.minutesPerAnswer ? { minutesPerAnswer: dto.minutesPerAnswer } : {}),
    };
    await this.settings.updateFeature(user, KNOWLEDGE_FEATURE, { options: next });
    await this.audit.logEntity(user.id, 'UPDATE', AI_AUDIT.FEATURE, KNOWLEDGE_FEATURE, {
      knowledgeSources: next.sources,
      excludeKeywordsCount: next.excludeKeywords.length,
    });
    // Aplica já: fontes desligadas saem do índice e as ligadas entram.
    return { stats: await this.index.syncAll(tenantId) };
  }

  async reindex(user: CurrentUserData) {
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const stats = await this.index.syncAll(tenantId);
    await this.audit.logEntity(user.id, 'REINDEX', AI_AUDIT.FEATURE, KNOWLEDGE_FEATURE, { stats });
    return { stats };
  }

  /** Perguntas sem resposta (lacunas, partilhadas com a pesquisa da Base de conhecimento 13.5). */
  async gaps(user: CurrentUserData) {
    this.assertCanGovern(user);
    const since = new Date(Date.now() - 90 * 86_400_000);
    const rows = await this.prisma.knowledgeSearchLog.groupBy({
      by: ['query'],
      where: { resultsCount: 0, createdAt: { gte: since } },
      _count: { _all: true },
      _max: { createdAt: true },
      orderBy: { _count: { query: 'desc' } },
      take: 50,
    });
    return rows.map(r => ({
      question: r.query,
      times: r._count._all,
      lastAskedAt: r._max.createdAt,
    }));
  }

  // ── KPIs: perguntas respondidas, «útil», sem resposta, tickets evitados ────
  async kpis(user: CurrentUserData, tenantIdIn?: string) {
    const tenantId = tenantIdIn ?? (await this.settings.resolveTenantId());
    const global = GLOBAL_ROLES.includes(user.role?.name ?? '');
    const since = new Date(Date.now() - KPI_WINDOW_DAYS * 86_400_000);
    const base: Prisma.AiConversationMessageWhereInput = {
      role: 'assistant',
      createdAt: { gte: since },
      conversation: {
        tenantId,
        feature: KNOWLEDGE_FEATURE,
        ...(global ? {} : { userId: user.id }),
      },
    };
    const flag = (v: boolean): Prisma.AiConversationMessageWhereInput => ({
      ...base,
      sources: { path: ['answered'], equals: v },
    });
    const [answered, unanswered, up, down, feat] = await Promise.all([
      this.prisma.aiConversationMessage.count({ where: flag(true) }),
      this.prisma.aiConversationMessage.count({ where: flag(false) }),
      this.prisma.aiConversationMessage.count({ where: { ...flag(true), helpful: true } }),
      this.prisma.aiConversationMessage.count({ where: { ...flag(true), helpful: false } }),
      this.settings.getFeature(KNOWLEDGE_FEATURE, tenantId),
    ]);
    const opts = readOptions(feat.options);
    const rated = up + down;
    return {
      windowDays: KPI_WINDOW_DAYS,
      scope: global ? 'organization' : 'self',
      answered,
      unanswered,
      helpfulPct: rated ? Math.round((up / rated) * 100) : null,
      ratedAnswers: rated,
      /** Estimativa: respostas marcadas «úteis» que podiam ter virado pedido ao atendimento. */
      ticketsAvoided: up,
      estimatedMinutesSaved: Math.round(up * (opts.minutesPerAnswer ?? DEFAULT_MINUTES_PER_ANSWER)),
    };
  }
}
