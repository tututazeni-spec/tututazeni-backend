// src/ai-hr/sentiment/sentiment.service.ts
// 16.8 AI Sentiment Analysis. Só lê texto que os colaboradores submeteram em inquéritos
// (EngagementSurvey/SurveyAnswer.comment e OnboardingSurvey.comment). O servidor classifica por
// regras; a IA refina em lote sobre texto anonimizado. Guarda-se apenas o agregado (nunca o
// comentário nem o autor) e grupos abaixo do mínimo ficam suprimidos. Comentários com possível
// conteúdo sensível não vão à IA nem aparecem: só se conta quantos existem, para o RH encaminhar
// ao canal adequado.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ActionPlanStatus, AiDataClass, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AiGatewayService, aiFailed } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { AiSuggestionsService } from '../core/ai-suggestions.service';
import { JsonSchema } from '../core/ai-output';
import { wrapUntrusted } from '../core/ai-privacy';
import { AI_ADMIN_ROLES } from '../core/ai-hr.constants';
import { AnalyzeSentimentDto, SentimentHistoryQueryDto } from './sentiment.dto';
import {
  SENSITIVE_CHANNEL,
  SENTIMENT_DISCLAIMER,
  SENTIMENT_FEATURE,
  SENTIMENT_KIND,
  SENTIMENT_LIMITS,
  SENTIMENT_PROMPT_KEY,
  SENTIMENT_PROMPT_SEED,
} from './sentiment.constants';
import {
  AnalyzedComment,
  CommentVerdict,
  PeriodComparison,
  SentimentAggregate,
  SentimentAlert,
  aggregateSentiment,
  classifyByRules,
  comparePeriods,
  detectAlerts,
  isSensitive,
  maskIdentifiers,
  mergeVerdict,
} from './sentiment-logic';

const AUDIT_ENTITY = 'AiSentimentAnalysis';
const GOVERN_ROLES: readonly string[] = AI_ADMIN_ROLES;
const ORG_WIDE_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];
const VIEW_ROLES: readonly string[] = [
  Role.ADMIN,
  Role.RH,
  Role.AUDITOR,
  Role.DIRECTOR,
  Role.GESTOR,
  Role.LIDER,
];

export interface SentimentPayload {
  generatedAt: string;
  aiAvailable: boolean;
  scopeKey: string;
  scopeLabel: string;
  days: number;
  summary: string;
  aggregate: SentimentAggregate;
  alerts: SentimentAlert[];
  comparison: PeriodComparison | null;
  /** Acções de melhoria concluídas desde a análise anterior (efeito medido). */
  completedActions: { title: string; completedAt: string }[];
  /** Só contagem: o texto nunca é guardado nem reencaminhado. */
  sensitive: { count: number; channel: string } | null;
}

interface AiBatchOut {
  items: { ref: number; sentiment: string; intensity: number; themes: string[] }[];
  confidence: number;
}

const CLASSIFY_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    items: {
      type: 'array',
      maxItems: 60,
      items: {
        type: 'object',
        props: {
          ref: { type: 'number', min: 1, max: 60 },
          sentiment: { type: 'string', maxLength: 12 },
          intensity: { type: 'number', min: 0, max: 1 },
          themes: { type: 'array', maxItems: 3, items: { type: 'string', maxLength: 20 } },
        },
      },
    },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

interface RawComment {
  key: string;
  departmentId: number | null;
  text: string;
}

@Injectable()
export class SentimentService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly audit: AuditService,
  ) {}

  private role(user: CurrentUserData): string {
    return user.role?.name ?? '';
  }

  private assertCanView(user: CurrentUserData): void {
    if (!VIEW_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não tem acesso à análise de sentimento.');
    }
  }

  private assertCanGovern(user: CurrentUserData): void {
    if (!GOVERN_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('Só o RH e a administração podem gerar a análise.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, SENTIMENT_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  /** Chefias intermédias só vêem o seu departamento; as restantes vêem tudo. */
  private async scopeView(user: CurrentUserData, p: SentimentPayload): Promise<SentimentPayload> {
    const role = this.role(user);
    const base: SentimentPayload = GOVERN_ROLES.includes(role) ? p : { ...p, sensitive: null };
    if (ORG_WIDE_ROLES.includes(role)) return base;
    const me = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { departmentId: true },
    });
    const deptId = me?.departmentId ?? null;
    const departments = base.aggregate.departments.filter(d => d.departmentId === deptId);
    const alerts = base.alerts.filter(
      a => a.kind === 'DEPARTMENT' && a.key === String(deptId ?? 'none'),
    );
    const own = departments[0];
    return {
      ...base,
      summary: own
        ? `A sua equipa tem um índice de sentimento de ${own.index}, com ${own.comments} comentário(s).`
        : 'A sua equipa ainda não tem respostas suficientes para ser mostrada.',
      aggregate: {
        ...base.aggregate,
        suppressed: !own,
        respondents: own?.respondents ?? 0,
        comments: own?.comments ?? 0,
        index: own?.index ?? 0,
        distribution: { positive: 0, neutral: 0, negative: 0 },
        themes: [],
        examples: [],
        departments,
        sensitiveCount: 0,
        suppressedGroups: 0,
      },
      alerts,
      comparison: null,
      completedActions: [],
    };
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(SENTIMENT_FEATURE, tenantId),
    ]);
    const role = this.role(user);
    const latestRow = VIEW_ROLES.includes(role)
      ? await this.prisma.aiSuggestion.findFirst({
          where: { tenantId, feature: SENTIMENT_FEATURE, kind: SENTIMENT_KIND },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    const since = new Date(Date.now() - SENTIMENT_LIMITS.windowDays * 86_400_000);
    const analyses = await this.prisma.aiSuggestion.count({
      where: {
        tenantId,
        feature: SENTIMENT_FEATURE,
        kind: SENTIMENT_KIND,
        createdAt: { gt: since },
      },
    });
    let kpis: Record<string, unknown> = {
      analyses,
      comments: 0,
      index: null,
      topTheme: null,
      alerts: 0,
    };
    if (latestRow) {
      const view = await this.scopeView(user, latestRow.payload as unknown as SentimentPayload);
      kpis = {
        analyses,
        comments: view.aggregate.comments,
        index: view.aggregate.suppressed ? null : view.aggregate.index,
        topTheme: view.aggregate.themes[0]?.label ?? null,
        alerts: view.alerts.length,
      };
    }
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canView: VIEW_ROLES.includes(role),
      canGovern: GOVERN_ROLES.includes(role),
      minGroupSize: s.minGroupSize,
      disclaimer: SENTIMENT_DISCLAIMER,
      kpis,
    };
  }

  /** Inquéritos com comentários, para escolher o âmbito (só RH/Admin). */
  async surveys(user: CurrentUserData) {
    this.assertCanGovern(user);
    const rows = await this.prisma.engagementSurvey.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        title: true,
        type: true,
        _count: { select: { responses: true } },
      },
    });
    return {
      items: rows.map(r => ({
        id: r.id,
        title: r.title,
        type: r.type,
        responses: r._count.responses,
      })),
    };
  }

  // ── Recolha ────────────────────────────────────────────────────────────────
  private async gather(surveyId: number | undefined, since: Date): Promise<RawComment[]> {
    const take = SENTIMENT_LIMITS.maxComments;
    const answers = await this.prisma.surveyAnswer.findMany({
      where: {
        comment: { not: null },
        response: { createdAt: { gte: since }, ...(surveyId ? { surveyId } : {}) },
      },
      orderBy: { id: 'desc' },
      take,
      select: {
        id: true,
        comment: true,
        responseId: true,
        response: { select: { user: { select: { departmentId: true } } } },
      },
    });
    const out: RawComment[] = answers.map(a => ({
      key: `s${a.responseId}`,
      departmentId: a.response.user?.departmentId ?? null,
      text: a.comment ?? '',
    }));
    if (!surveyId) {
      const onboarding = await this.prisma.onboardingSurvey.findMany({
        where: { comment: { not: null }, createdAt: { gte: since } },
        orderBy: { id: 'desc' },
        take,
        select: {
          id: true,
          comment: true,
          plan: { select: { user: { select: { departmentId: true } } } },
        },
      });
      for (const o of onboarding) {
        out.push({
          key: `o${o.id}`,
          departmentId: o.plan.user?.departmentId ?? null,
          text: o.comment ?? '',
        });
      }
    }
    return out
      .map(c => ({ ...c, text: c.text.trim().slice(0, SENTIMENT_LIMITS.maxCommentChars) }))
      .filter(c => c.text.length >= 5)
      .slice(0, take);
  }

  /** Refina em lote com a IA; falhas deixam o resultado das regras. */
  private async refineWithAi(
    user: CurrentUserData,
    pending: { index: number; safeText: string }[],
    verdicts: CommentVerdict[],
  ): Promise<{ aiAvailable: boolean; confidence: number; requestLogId?: string }> {
    let aiAvailable = false;
    let confSum = 0;
    let confN = 0;
    let requestLogId: string | undefined;
    const size = SENTIMENT_LIMITS.aiBatchSize;
    for (let b = 0; b < SENTIMENT_LIMITS.maxAiBatches; b++) {
      const batch = pending.slice(b * size, (b + 1) * size);
      if (batch.length === 0) break;
      const out = await this.gateway.run<AiBatchOut>({
        user,
        feature: SENTIMENT_FEATURE,
        purpose: 'Classificar sentimento e temas de comentários anónimos de inquéritos',
        promptKey: SENTIMENT_PROMPT_KEY,
        vars: {
          comentarios: wrapUntrusted(
            'comentarios',
            batch.map((c, n) => `[${n + 1}] ${c.safeText}`).join('\n'),
          ),
        },
        dataClass: AiDataClass.PSEUDONYMIZED,
        dataCategories: ['survey_comments'],
        schema: CLASSIFY_SCHEMA,
        maxTokens: 2500,
        temperature: 0.1,
      });
      if (aiFailed(out)) {
        if (!aiAvailable) break; // sem IA: fica tudo por regras
        continue;
      }
      aiAvailable = true;
      requestLogId ??= out.requestLogId || undefined;
      confSum += out.data.confidence;
      confN += 1;
      for (const it of out.data.items ?? []) {
        const target = batch[Math.round(it.ref) - 1];
        if (!target) continue;
        verdicts[target.index] = mergeVerdict(verdicts[target.index], it);
      }
    }
    return { aiAvailable, confidence: confN ? confSum / confN : 0.5, requestLogId };
  }

  // ── Gerar análise ──────────────────────────────────────────────────────────
  async analyze(user: CurrentUserData, dto: AnalyzeSentimentDto) {
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(SENTIMENT_FEATURE, tenantId),
    ]);
    if (s.killSwitch || !feat.enabled) {
      return {
        ok: false as const,
        status: 'BLOCKED' as const,
        message: s.killSwitch
          ? 'A IA está desactivada pelo administrador.'
          : 'Esta funcionalidade de IA não está activa.',
      };
    }
    await this.ensurePrompts(tenantId);

    const days = Math.min(dto.days ?? SENTIMENT_LIMITS.defaultDays, SENTIMENT_LIMITS.maxDays);
    const scopeKey = dto.surveyId ? `survey:${dto.surveyId}` : 'all';

    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: SENTIMENT_FEATURE,
          kind: SENTIMENT_KIND,
          createdAt: { gt: new Date(Date.now() - SENTIMENT_LIMITS.reuseHours * 3_600_000) },
          payload: { path: ['scopeKey'], equals: scopeKey },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        return {
          ok: true as const,
          reused: true,
          suggestionId: recent.id,
          payload: await this.scopeView(user, recent.payload as unknown as SentimentPayload),
          disclaimer: SENTIMENT_DISCLAIMER,
        };
      }
    }

    let scopeLabel = 'Todos os inquéritos';
    if (dto.surveyId) {
      const survey = await this.prisma.engagementSurvey.findUnique({
        where: { id: dto.surveyId },
        select: { title: true },
      });
      if (!survey) throw new NotFoundException('Inquérito não encontrado.');
      scopeLabel = survey.title;
    }

    const since = new Date(Date.now() - days * 86_400_000);
    const raw = await this.gather(dto.surveyId, since);
    if (raw.length === 0) {
      return {
        ok: true as const,
        insufficientData: true as const,
        reason: 'Não há comentários livres neste período para analisar.',
        disclaimer: SENTIMENT_DISCLAIMER,
      };
    }

    const sensitiveFlags = raw.map(c => isSensitive(c.text));
    const safe = raw.map(c => maskIdentifiers(c.text));
    const verdicts: CommentVerdict[] = raw.map(c => classifyByRules(c.text));
    const pending = safe
      .map((safeText, index) => ({ index, safeText }))
      .filter(c => !sensitiveFlags[c.index]);
    const ai = await this.refineWithAi(user, pending, verdicts);

    const deptIds = [
      ...new Set(raw.map(c => c.departmentId).filter((v): v is number => v !== null)),
    ];
    const depts = deptIds.length
      ? await this.prisma.department.findMany({
          where: { id: { in: deptIds } },
          select: { id: true, name: true },
        })
      : [];
    const analyzed: AnalyzedComment[] = raw.map((c, i) => ({
      departmentId: c.departmentId,
      responseKey: c.key,
      verdict: verdicts[i],
      sensitive: sensitiveFlags[i],
      safeText: safe[i],
    }));
    const aggregate = aggregateSentiment({
      comments: analyzed,
      minGroupSize: s.minGroupSize,
      departmentNames: new Map(depts.map(d => [d.id, d.name])),
    });

    const prevRow = await this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: SENTIMENT_FEATURE,
        kind: SENTIMENT_KIND,
        payload: { path: ['scopeKey'], equals: scopeKey },
      },
      orderBy: { createdAt: 'desc' },
    });
    const prev = prevRow ? (prevRow.payload as unknown as SentimentPayload) : null;
    const alerts = detectAlerts(aggregate, prev?.aggregate ?? null);
    const comparison = comparePeriods(
      aggregate,
      prev ? { ...prev.aggregate, at: prev.generatedAt } : null,
    );
    const done = prev
      ? await this.prisma.engagementAction.findMany({
          where: {
            status: ActionPlanStatus.COMPLETED,
            updatedAt: { gte: new Date(prev.generatedAt) },
            ...(dto.surveyId ? { surveyId: dto.surveyId } : {}),
          },
          orderBy: { updatedAt: 'desc' },
          take: 10,
          select: { title: true, updatedAt: true },
        })
      : [];

    const summary = aggregate.suppressed
      ? `Há poucas respostas (menos de ${s.minGroupSize}) para mostrar resultados sem identificar pessoas.`
      : `${aggregate.comments} comentário(s) de ${aggregate.respondents} respondente(s): índice de sentimento ${aggregate.index}${
          aggregate.themes[0] ? `, com «${aggregate.themes[0].label}» como tema mais falado` : ''
        }${alerts.length ? `; ${alerts.length} alerta(s) de deterioração` : ''}.`;

    const payload: SentimentPayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable: ai.aiAvailable,
      scopeKey,
      scopeLabel,
      days,
      summary,
      aggregate,
      alerts,
      comparison,
      completedActions: done.map(d => ({ title: d.title, completedAt: d.updatedAt.toISOString() })),
      sensitive: aggregate.sensitiveCount
        ? { count: aggregate.sensitiveCount, channel: SENSITIVE_CHANNEL }
        : null,
    };
    const row = await this.suggestions.create({
      feature: SENTIMENT_FEATURE,
      kind: SENTIMENT_KIND,
      title: `Sentimento: ${scopeLabel}`,
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale: ai.aiAvailable
        ? 'Sentimento e temas classificados por regras e refinados por IA sobre comentários anonimizados; agregados com número mínimo de respostas.'
        : 'Sentimento e temas classificados só por regras (léxico e temas). A IA não esteve disponível.',
      confidence: ai.aiAvailable ? ai.confidence : 0.4,
      dataCategories: ['survey_comments'],
      limitations: SENTIMENT_DISCLAIMER,
      createdById: user.id,
      targetType: 'sentiment',
      targetId: scopeKey,
      requestLogId: ai.requestLogId,
    });
    await this.audit.logEntity(user.id, 'ANALYZE', AUDIT_ENTITY, row.id, {
      scopeKey,
      days,
      comments: aggregate.comments,
      aiAvailable: ai.aiAvailable,
      alerts: alerts.length,
    });
    if (aggregate.sensitiveCount > 0) {
      await this.audit.logEntity(user.id, 'SENSITIVE_FLAGGED', AUDIT_ENTITY, row.id, {
        count: aggregate.sensitiveCount,
        channel: SENSITIVE_CHANNEL,
      });
    }
    return {
      ok: true as const,
      reused: false,
      suggestionId: row.id,
      payload: await this.scopeView(user, payload),
      disclaimer: SENTIMENT_DISCLAIMER,
    };
  }

  // ── Consulta ───────────────────────────────────────────────────────────────
  async latest(user: CurrentUserData, scope?: string) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: SENTIMENT_FEATURE,
        kind: SENTIMENT_KIND,
        ...(scope ? { payload: { path: ['scopeKey'], equals: scope } } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null, disclaimer: SENTIMENT_DISCLAIMER };
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, row.id, {});
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: await this.scopeView(user, row.payload as unknown as SentimentPayload),
      },
      disclaimer: SENTIMENT_DISCLAIMER,
    };
  }

  async get(user: CurrentUserData, id: string) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id, tenantId, feature: SENTIMENT_FEATURE, kind: SENTIMENT_KIND },
    });
    if (!row) throw new NotFoundException('Análise não encontrada.');
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, row.id, {});
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: await this.scopeView(user, row.payload as unknown as SentimentPayload),
      },
      disclaimer: SENTIMENT_DISCLAIMER,
    };
  }

  async history(user: CurrentUserData, q: SentimentHistoryQueryDto) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const where: Prisma.AiSuggestionWhereInput = {
      tenantId,
      feature: SENTIMENT_FEATURE,
      kind: SENTIMENT_KIND,
    };
    if (q.day) {
      const start = new Date(`${q.day}T00:00:00.000Z`);
      if (!Number.isNaN(start.getTime())) {
        where.createdAt = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
      }
    }
    if (q.scope) where.payload = { path: ['scopeKey'], equals: q.scope };
    const rows = await this.prisma.aiSuggestion.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: SENTIMENT_LIMITS.historyMax,
    });
    const items = [];
    for (const r of rows) {
      const view = await this.scopeView(user, r.payload as unknown as SentimentPayload);
      items.push({
        id: r.id,
        createdAt: r.createdAt,
        scopeKey: view.scopeKey,
        scopeLabel: view.scopeLabel,
        comments: view.aggregate.comments,
        index: view.aggregate.suppressed ? null : view.aggregate.index,
        alerts: view.alerts.length,
      });
    }
    return { items };
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id, tenantId, feature: SENTIMENT_FEATURE, kind: SENTIMENT_KIND },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Análise não encontrada.');
    return this.prisma.aiSuggestionFeedback.upsert({
      where: { suggestionId_userId: { suggestionId: id, userId: user.id } },
      update: { helpful, comment },
      create: { suggestionId: id, userId: user.id, helpful, comment },
    });
  }
}
