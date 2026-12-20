// src/ai-hr/core/ai-suggestions.service.ts
// Validação humana (1.3.5): toda a saída que possa afectar uma pessoa é guardada como sugestão
// PROPOSED → ACCEPTED / EDITED / REJECTED / EXPIRED. Nada é aplicado automaticamente: aceitar
// só regista a decisão; quem aplica no módulo de origem é a aba, a pedido do humano.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AiFeature, AiSuggestion, AiSuggestionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AI_AUDIT, AI_DEFAULTS } from './ai-hr.constants';
import { AiSettingsService } from './ai-settings.service';
import { SuggestionQueryDto } from './ai-hr.dto';

export interface CreateSuggestionInput {
  feature: AiFeature;
  kind: string;
  title: string;
  payload: Prisma.InputJsonValue;
  /** Justificação em linguagem simples (explicabilidade, 1.3.6). */
  rationale: string;
  confidence: number;
  dataCategories: readonly string[];
  limitations?: string;
  subjectUserId?: number;
  createdById: number;
  targetType?: string;
  targetId?: string;
  requestLogId?: string;
  ttlDays?: number;
}

/** Tipos de sugestão da 16.4 que dizem respeito a uma pessoa concreta (ver performance-insights). */
const INDIVIDUAL_PERFORMANCE_KINDS = [
  'performance_feedback_summary',
  'performance_conversation_guide',
] as const;
const GLOBAL_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.AUDITOR];
const LEADER_ROLES: readonly string[] = [Role.DIRECTOR, Role.GESTOR, Role.LIDER];

@Injectable()
export class AiSuggestionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly audit: AuditService,
  ) {}

  async create(input: CreateSuggestionInput): Promise<AiSuggestion> {
    const tenantId = await this.settings.resolveTenantId();
    const days = input.ttlDays ?? AI_DEFAULTS.suggestionTtlDays;
    const row = await this.prisma.aiSuggestion.create({
      data: {
        tenantId,
        feature: input.feature,
        kind: input.kind,
        title: input.title.slice(0, 200),
        payload: input.payload,
        rationale: input.rationale,
        confidence: clamp01(input.confidence),
        dataCategories: [...input.dataCategories],
        limitations: input.limitations,
        subjectUserId: input.subjectUserId,
        createdById: input.createdById,
        targetType: input.targetType,
        targetId: input.targetId,
        requestLogId: input.requestLogId || undefined,
        expiresAt: new Date(Date.now() + days * 86_400_000),
      },
    });
    if (input.requestLogId) {
      await this.prisma.aiRequestLog
        .update({ where: { id: input.requestLogId }, data: { suggestionId: row.id } })
        .catch((): void => undefined);
    }
    return row;
  }

  /** Âmbito de visibilidade: global (RH/Admin/Auditor), chefia (equipa directa) ou o próprio. */
  private async scopeWhere(
    user: CurrentUserData,
    tenantId: string,
  ): Promise<Prisma.AiSuggestionWhereInput> {
    const role = user.role?.name ?? '';
    // 16.11: recomendações de carreira são do próprio colaborador (autosserviço, opt-in); a chefia
    // vê só o que ele partilha, pelo módulo próprio — nunca por esta listagem genérica.
    const notOthersCareer: Prisma.AiSuggestionWhereInput = {
      NOT: {
        feature: { in: [AiFeature.CAREER, AiFeature.LEARNING, AiFeature.SKILLS] },
        createdById: { not: user.id },
      },
    };
    // 16.4: resumos de feedback e guias de conversa são rascunhos individuais para quem avalia;
    // a auditoria lê configuração e relatórios agregados, nunca o conteúdo sobre pessoas concretas.
    if (role === Role.AUDITOR) {
      return {
        AND: [
          { tenantId },
          notOthersCareer,
          {
            NOT: {
              feature: AiFeature.PERFORMANCE,
              kind: { in: [...INDIVIDUAL_PERFORMANCE_KINDS] },
            },
          },
        ],
      };
    }
    if (GLOBAL_ROLES.includes(role)) return { tenantId, ...notOthersCareer };
    const or: Prisma.AiSuggestionWhereInput[] = [
      { createdById: user.id },
      { subjectUserId: user.id },
    ];
    if (LEADER_ROLES.includes(role)) {
      const team = await this.prisma.user.findMany({
        where: { managerId: user.id },
        select: { id: true },
      });
      if (team.length) or.push({ subjectUserId: { in: team.map(t => t.id) } });
    }
    return { tenantId, OR: or, ...notOthersCareer };
  }

  async list(user: CurrentUserData, q: SuggestionQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 20));
    const where: Prisma.AiSuggestionWhereInput = {
      AND: [await this.scopeWhere(user, tenantId), { feature: q.feature, status: q.status }],
    };
    const [items, total] = await Promise.all([
      this.prisma.aiSuggestion.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.aiSuggestion.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  /** Regra 14: o ownership é verificado por método. */
  async getVisible(user: CurrentUserData, id: string): Promise<AiSuggestion> {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { AND: [{ id }, await this.scopeWhere(user, tenantId)] },
    });
    if (!row) throw new NotFoundException('Sugestão não encontrada.');
    return row;
  }

  private assertDecidable(user: CurrentUserData, row: AiSuggestion): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException('O perfil de auditoria só tem acesso de leitura.');
    }
    // O colaborador visado só decide sobre sugestões pessoais que ele próprio pediu.
    if (row.subjectUserId === user.id && row.createdById !== user.id) {
      const role = user.role?.name ?? '';
      if (!GLOBAL_ROLES.includes(role) && !LEADER_ROLES.includes(role)) {
        throw new ForbiddenException('Só pode decidir sobre sugestões que pediu.');
      }
    }
    if (row.status !== AiSuggestionStatus.PROPOSED) {
      throw new BadRequestException('Esta sugestão já foi decidida ou expirou.');
    }
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Esta sugestão expirou.');
    }
  }

  private async decide(
    user: CurrentUserData,
    id: string,
    status: AiSuggestionStatus,
    reason?: string,
    editedPayload?: Prisma.InputJsonValue,
  ): Promise<AiSuggestion> {
    const row = await this.getVisible(user, id);
    this.assertDecidable(user, row);
    // updateMany com estado PROPOSED: duas decisões em simultâneo não se sobrepõem.
    const res = await this.prisma.aiSuggestion.updateMany({
      where: { id, status: AiSuggestionStatus.PROPOSED },
      data: {
        status,
        decidedById: user.id,
        decidedAt: new Date(),
        decisionReason: reason,
        editedPayload,
      },
    });
    if (res.count === 0) throw new BadRequestException('Esta sugestão já foi decidida.');
    await this.audit.logEntity(user.id, `AI_SUGGESTION_${status}`, AI_AUDIT.SUGGESTION, id, {
      feature: row.feature,
      kind: row.kind,
      hasReason: Boolean(reason),
    });
    return this.prisma.aiSuggestion.findUniqueOrThrow({ where: { id } });
  }

  accept(user: CurrentUserData, id: string, reason?: string) {
    return this.decide(user, id, AiSuggestionStatus.ACCEPTED, reason);
  }

  edit(user: CurrentUserData, id: string, payload: Record<string, unknown>, reason?: string) {
    return this.decide(
      user,
      id,
      AiSuggestionStatus.EDITED,
      reason,
      payload as Prisma.InputJsonValue,
    );
  }

  reject(user: CurrentUserData, id: string, reason?: string) {
    return this.decide(user, id, AiSuggestionStatus.REJECTED, reason);
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    await this.getVisible(user, id);
    return this.prisma.aiSuggestionFeedback.upsert({
      where: { suggestionId_userId: { suggestionId: id, userId: user.id } },
      update: { helpful, comment },
      create: { suggestionId: id, userId: user.id, helpful, comment },
    });
  }

  /** Marca como EXPIRED as propostas vencidas (chamado por job). */
  async expireDue(now: Date = new Date()): Promise<number> {
    const res = await this.prisma.aiSuggestion.updateMany({
      where: { status: AiSuggestionStatus.PROPOSED, expiresAt: { lt: now } },
      data: { status: AiSuggestionStatus.EXPIRED },
    });
    return res.count;
  }

  /** Taxa de aceitação para o painel «IA em RH» (por funcionalidade). */
  async acceptanceStats(tenantId: string) {
    const rows = await this.prisma.aiSuggestion.groupBy({
      by: ['feature', 'status'],
      where: { tenantId },
      _count: { _all: true },
    });
    const out = new Map<AiFeature, Record<string, number>>();
    for (const r of rows) {
      const m = out.get(r.feature) ?? {};
      m[r.status] = r._count._all;
      out.set(r.feature, m);
    }
    return [...out.entries()].map(([feature, counts]) => {
      const decided = (counts.ACCEPTED ?? 0) + (counts.EDITED ?? 0) + (counts.REJECTED ?? 0);
      const accepted = (counts.ACCEPTED ?? 0) + (counts.EDITED ?? 0);
      return {
        feature,
        counts,
        acceptanceRate: decided ? Math.round((accepted / decided) * 100) : null,
      };
    });
  }
}

function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
}
