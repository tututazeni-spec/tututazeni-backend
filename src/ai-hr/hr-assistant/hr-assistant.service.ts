// src/ai-hr/hr-assistant/hr-assistant.service.ts
// 16.1 AI HR Assistant. Todas as chamadas à IA passam pelo AiGatewayService (privacidade, quota,
// prompts versionados, auditoria, interruptor). As consultas usam ferramentas internas só de
// leitura com as permissões de quem pergunta; as acções são propostas (AiSuggestion) que o
// utilizador confirma — o assistente nunca executa nada.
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
import { AI_ADMIN_ROLES } from '../core/ai-hr.constants';
import { AssistantChatDto, AssistantMode } from './hr-assistant.dto';
import {
  ASSISTANT_ACTION_KINDS,
  ASSISTANT_PROMPT_KEYS,
  ASSISTANT_PROMPT_SEEDS,
  ASSISTANT_ROUTER_KEY,
  AssistantActionKind,
  DEFAULT_MINUTES_PER_TASK,
  FORBIDDEN_TOPIC_HINTS,
  HISTORY_CHARS,
  HISTORY_MESSAGES,
  HR_ASSISTANT_FEATURE,
  KPI_WINDOW_DAYS,
} from './hr-assistant.constants';
import { clampDays, HrAssistantToolsService } from './hr-assistant.tools';

interface RouterOut {
  tool: string;
  days?: number;
}

interface AnswerOut {
  answer: string;
  confidence: number;
  sources: string[];
  action?: { kind: AssistantActionKind; title: string; description: string };
}

const ANSWER_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    answer: { type: 'string', maxLength: 6000 },
    confidence: { type: 'number', min: 0, max: 1 },
    sources: { type: 'array', items: { type: 'string', maxLength: 120 }, maxItems: 10 },
    action: {
      type: 'object',
      props: {
        kind: { type: 'string', enum: ASSISTANT_ACTION_KINDS },
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string', maxLength: 1000 },
      },
    },
  },
  optional: ['action', 'sources'],
};

export type AssistantChatResult =
  | {
      ok: true;
      conversationId: string;
      message: {
        id: string;
        role: 'assistant';
        content: string;
        sources: string[];
        confidence: number;
        createdAt: Date;
      };
      action: AiSuggestion | null;
    }
  | { ok: false; status: AiRunFailure; message: string };

/** Temas que nunca saem para o fornecedor (1.3.3), detectados no pedido. */
export function detectForbiddenCategories(text: string): string[] {
  return FORBIDDEN_TOPIC_HINTS.filter(h => h.re.test(text)).map(h => h.category);
}

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;

@Injectable()
export class HrAssistantService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly tools: HrAssistantToolsService,
    private readonly audit: AuditService,
  ) {}

  /** Auditor tem acesso de leitura aos registos de IA, não ao chat. */
  private assertCanChat(user: CurrentUserData): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException('O perfil de auditoria não pode usar o assistente.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    for (const seed of ASSISTANT_PROMPT_SEEDS) await this.prompts.ensureDefault(tenantId, seed);
    this.seeded.add(tenantId);
  }

  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(HR_ASSISTANT_FEATURE, tenantId),
    ]);
    const canChat = (user.role?.name ?? '') !== Role.AUDITOR;
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canChat,
      canGovern: GLOBAL_ROLES.includes(user.role?.name ?? ''),
      conversationRetentionDays: s.conversationRetentionDays,
      modes: Object.values(AssistantMode),
      tools: this.tools.available(user),
      kpis: await this.kpis(user, tenantId),
    };
  }

  async chat(user: CurrentUserData, dto: AssistantChatDto): Promise<AssistantChatResult> {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);

    const conversation = dto.conversationId
      ? await this.ownConversation(user, tenantId, dto.conversationId)
      : null;
    const history = conversation
      ? await this.prisma.aiConversationMessage.findMany({
          where: { conversationId: conversation.id },
          orderBy: { createdAt: 'desc' },
          take: HISTORY_MESSAGES,
        })
      : [];
    const historico = history
      .reverse()
      .map(
        m =>
          `${m.role === 'user' ? 'Utilizador' : 'Assistente'}: ${m.content.slice(0, HISTORY_CHARS)}`,
      )
      .join('\n');

    const me = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { fullName: true },
    });
    const knownNames = me?.fullName ? [me.fullName] : [];
    const forbidden = detectForbiddenCategories(dto.message);
    const baseCategories = ['question', ...forbidden];

    // 1. Consultas assistidas: o router escolhe uma ferramenta; o backend aplica as permissões.
    let dataJson = 'nenhum';
    let toolSource: string | null = null;
    if (dto.mode === AssistantMode.ASK && forbidden.length === 0) {
      const available = this.tools.available(user);
      if (available.length > 0) {
        const names = available.map(t => t.name);
        const route = await this.gateway.run<RouterOut>({
          user,
          feature: HR_ASSISTANT_FEATURE,
          purpose: 'Escolher ferramenta de consulta do assistente de RH',
          promptKey: ASSISTANT_ROUTER_KEY,
          vars: {
            ferramentas: available.map(t => `- ${t.name}: ${t.description}`).join('\n'),
            pergunta: dto.message,
          },
          dataClass: AiDataClass.PSEUDONYMIZED,
          dataCategories: baseCategories,
          knownNames,
          schema: {
            type: 'object',
            props: {
              tool: { type: 'string', enum: [...names, 'none'] },
              days: { type: 'number', min: 1, max: 365 },
            },
            optional: ['days'],
          },
          maxTokens: 120,
          temperature: 0,
        });
        if (aiFailed(route) && (route.status === 'BLOCKED' || route.status === 'QUOTA')) {
          return { ok: false, status: route.status, message: route.message };
        }
        if (!aiFailed(route) && route.data.tool !== 'none') {
          const result = await this.tools.run(user, tenantId, route.data.tool, {
            days: clampDays(route.data.days),
          });
          if (result) {
            dataJson = JSON.stringify(result.data);
            toolSource = result.source;
          }
        }
      }
    }

    // 2. Resposta final.
    const out = await this.gateway.run<AnswerOut>({
      user,
      feature: HR_ASSISTANT_FEATURE,
      purpose: `Assistente de RH (${dto.mode})`,
      promptKey: ASSISTANT_PROMPT_KEYS[dto.mode],
      vars: { pergunta: dto.message, historico: historico || 'nenhuma', dados: dataJson },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: toolSource ? [...baseCategories, 'aggregated_hr_metrics'] : baseCategories,
      knownNames,
      schema: ANSWER_SCHEMA,
      maxTokens: dto.mode === AssistantMode.DRAFT ? 1800 : 1000,
      temperature: dto.mode === AssistantMode.DRAFT ? 0.5 : 0.2,
    });
    if (aiFailed(out)) {
      const message =
        out.status === 'BLOCKED' && forbidden.length > 0
          ? 'Este pedido envolve dados que nunca são enviados a IA (clínicos, denúncias, disciplinares, sindicais ou credenciais). Trate-o manualmente.'
          : out.message;
      return { ok: false, status: out.status, message };
    }

    // 3. Persistência (conversa privada do utilizador) e proposta de acção.
    const sources = [
      ...new Set([...(toolSource ? [toolSource] : []), ...(out.data.sources ?? [])]),
    ];
    const convo =
      conversation ??
      (await this.prisma.aiConversation.create({
        data: {
          tenantId,
          userId: user.id,
          feature: HR_ASSISTANT_FEATURE,
          title: dto.message.replace(/\s+/g, ' ').trim().slice(0, 60),
        },
      }));
    await this.prisma.aiConversationMessage.create({
      data: { conversationId: convo.id, role: 'user', content: dto.message },
    });
    const reply = await this.prisma.aiConversationMessage.create({
      data: {
        conversationId: convo.id,
        role: 'assistant',
        content: out.data.answer,
        sources,
      },
    });
    await this.prisma.aiConversation.update({
      where: { id: convo.id },
      data: { updatedAt: new Date() },
    });

    let action: AiSuggestion | null = null;
    const a = out.data.action;
    if (a && ASSISTANT_ACTION_KINDS.includes(a.kind)) {
      action = await this.suggestions.create({
        feature: HR_ASSISTANT_FEATURE,
        kind: `assistant.${a.kind}`,
        title: a.title,
        payload: { kind: a.kind, title: a.title, description: a.description },
        rationale:
          'Preparado pelo assistente a pedido do utilizador. Só é aplicado se o confirmar; o assistente nunca executa acções sozinho.',
        confidence: out.data.confidence,
        dataCategories: ['question'],
        limitations: 'Proposta gerada por IA: reveja o conteúdo antes de a usar.',
        createdById: user.id,
        requestLogId: out.requestLogId,
      });
    }

    return {
      ok: true,
      conversationId: convo.id,
      message: {
        id: reply.id,
        role: 'assistant',
        content: out.data.answer,
        sources,
        confidence: out.data.confidence,
        createdAt: reply.createdAt,
      },
      action,
    };
  }

  // ── Histórico privado ───────────────────────────────────────────────────────
  private async ownConversation(user: CurrentUserData, tenantId: string, id: string) {
    const row = await this.prisma.aiConversation.findFirst({
      where: { id, tenantId, userId: user.id, feature: HR_ASSISTANT_FEATURE },
    });
    if (!row) throw new NotFoundException('Conversa não encontrada.');
    return row;
  }

  async listConversations(user: CurrentUserData) {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiConversation.findMany({
      where: { tenantId, userId: user.id, feature: HR_ASSISTANT_FEATURE },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: { id: true, title: true, updatedAt: true, _count: { select: { messages: true } } },
    });
  }

  async getConversation(user: CurrentUserData, id: string) {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    const convo = await this.ownConversation(user, tenantId, id);
    const messages = await this.prisma.aiConversationMessage.findMany({
      where: { conversationId: convo.id },
      orderBy: { createdAt: 'asc' },
    });
    return { id: convo.id, title: convo.title, messages };
  }

  async deleteConversation(user: CurrentUserData, id: string) {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    const convo = await this.ownConversation(user, tenantId, id);
    await this.prisma.aiConversation.delete({ where: { id: convo.id } });
    await this.audit.logEntity(user.id, 'DELETE', 'AiConversation', convo.id, {});
    return { deleted: 1 };
  }

  async deleteAllConversations(user: CurrentUserData) {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    const res = await this.prisma.aiConversation.deleteMany({
      where: { tenantId, userId: user.id, feature: HR_ASSISTANT_FEATURE },
    });
    await this.audit.logEntity(user.id, 'DELETE_ALL', 'AiConversation', String(user.id), {
      count: res.count,
    });
    return { deleted: res.count };
  }

  async messageFeedback(user: CurrentUserData, messageId: string, helpful: boolean) {
    this.assertCanChat(user);
    const tenantId = await this.settings.resolveTenantId();
    const msg = await this.prisma.aiConversationMessage.findFirst({
      where: {
        id: messageId,
        role: 'assistant',
        conversation: { tenantId, userId: user.id, feature: HR_ASSISTANT_FEATURE },
      },
    });
    if (!msg) throw new NotFoundException('Mensagem não encontrada.');
    await this.prisma.aiConversationMessage.update({ where: { id: msg.id }, data: { helpful } });
    return { id: msg.id, helpful };
  }

  // ── KPIs: conversas, tarefas assistidas, sugestões aceites, tempo poupado, satisfação ──
  async kpis(user: CurrentUserData, tenantIdIn?: string) {
    const tenantId = tenantIdIn ?? (await this.settings.resolveTenantId());
    const global = GLOBAL_ROLES.includes(user.role?.name ?? '');
    const since = new Date(Date.now() - KPI_WINDOW_DAYS * 86_400_000);
    const convoWhere: Prisma.AiConversationWhereInput = {
      tenantId,
      feature: HR_ASSISTANT_FEATURE,
      ...(global ? {} : { userId: user.id }),
    };
    const assistantMsg: Prisma.AiConversationMessageWhereInput = {
      role: 'assistant',
      createdAt: { gte: since },
      conversation: convoWhere,
    };
    const suggestionWhere: Prisma.AiSuggestionWhereInput = {
      tenantId,
      feature: HR_ASSISTANT_FEATURE,
      createdAt: { gte: since },
      ...(global ? {} : { createdById: user.id }),
    };
    const [conversations, assisted, accepted, decided, up, down, feat] = await Promise.all([
      this.prisma.aiConversation.count({ where: { ...convoWhere, updatedAt: { gte: since } } }),
      this.prisma.aiConversationMessage.count({ where: assistantMsg }),
      this.prisma.aiSuggestion.count({
        where: { ...suggestionWhere, status: { in: ['ACCEPTED', 'EDITED'] } },
      }),
      this.prisma.aiSuggestion.count({
        where: { ...suggestionWhere, status: { in: ['ACCEPTED', 'EDITED', 'REJECTED'] } },
      }),
      this.prisma.aiConversationMessage.count({ where: { ...assistantMsg, helpful: true } }),
      this.prisma.aiConversationMessage.count({ where: { ...assistantMsg, helpful: false } }),
      this.settings.getFeature(HR_ASSISTANT_FEATURE, tenantId),
    ]);
    const opt = feat.options as { minutesPerTask?: unknown } | null;
    const perTask =
      typeof opt?.minutesPerTask === 'number' && opt.minutesPerTask > 0
        ? opt.minutesPerTask
        : DEFAULT_MINUTES_PER_TASK;
    const rated = up + down;
    return {
      windowDays: KPI_WINDOW_DAYS,
      scope: global ? 'organization' : 'self',
      conversations,
      assistedTasks: assisted,
      suggestionsAccepted: accepted,
      suggestionsDecided: decided,
      /** Estimativa: tarefas assistidas × minutos por tarefa (configurável em options). */
      estimatedMinutesSaved: Math.round(assisted * perTask),
      satisfactionPct: rated ? Math.round((up / rated) * 100) : null,
      ratedAnswers: rated,
    };
  }
}
