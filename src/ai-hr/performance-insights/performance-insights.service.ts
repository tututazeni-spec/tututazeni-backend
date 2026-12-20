// src/ai-hr/performance-insights/performance-insights.service.ts
// 16.4 AI Performance Insights. Só usa dados do processo formal de avaliação (PerformanceReview,
// CalibrationLog, PerformanceGoal, comentários de avaliação e 360º submetidos): nunca actividade
// contínua. Os padrões e os sinais de enviesamento são calculados pelo servidor (estatística
// determinística, agregada e com mínimo de pessoas); a IA só redige rascunhos para o avaliador
// (resumo de feedback e guia de conversa). Nada aqui atribui notas nem classificações.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AiDataClass,
  CycleStatus,
  EnrollmentStatus,
  OvertimeStatus,
  Prisma,
  ReviewStatus,
} from '@prisma/client';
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
import { AI_ADMIN_ROLES, AI_AUDIT_ROLES, AI_LEADER_ROLES } from '../core/ai-hr.constants';
import { isSensitive, maskIdentifiers } from '../sentiment/sentiment-logic';
import { resolveExportBranding } from '../../common/helpers/export-branding';
import { buildCalibrationPdf, buildCalibrationXlsx } from './performance-calibration-export';
import {
  AnalyzePerformanceDto,
  PerformanceHistoryQueryDto,
  PersonCycleDto,
} from './performance-insights.dto';
import {
  PERFORMANCE_DISCLAIMER,
  PERFORMANCE_FEATURE,
  PERFORMANCE_GUIDE_PROMPT_KEY,
  PERFORMANCE_GUIDE_PROMPT_SEED,
  PERFORMANCE_KIND_GUIDE,
  PERFORMANCE_KIND_INSIGHTS,
  PERFORMANCE_KIND_SUMMARY,
  PERFORMANCE_LIMITS,
  PERFORMANCE_SUMMARY_PROMPT_KEY,
  PERFORMANCE_SUMMARY_PROMPT_SEED,
} from './performance-insights.constants';
import {
  BiasAnalysis,
  ConversationGuide,
  CommentSummary,
  CycleRef,
  DimensionRow,
  FactorKey,
  FactorPoint,
  FactorResult,
  GroupTrend,
  ReviewInput,
  ScoreRow,
  TeamAlert,
  TeamInput,
  TeamSnapshot,
  analyseReviewerBias,
  buildTrends,
  correlateFactor,
  detectTeamAlerts,
  guideByRules,
  mean,
  normalizeScore,
  rankDimensions,
  round,
  summariseByRules,
} from './performance-logic';

const AUDIT_ENTITY = 'AiPerformanceInsights';
const ORG_WIDE: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];
const GENERATE_ROLES: readonly string[] = AI_LEADER_ROLES;
const VIEW_ROLES: readonly string[] = [...AI_LEADER_ROLES, Role.AUDITOR];
const BIAS_ROLES: readonly string[] = AI_AUDIT_ROLES;
const BIAS_GENERATE_ROLES: readonly string[] = AI_ADMIN_ROLES;
const PERSON_GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const PERSON_LEADER_ROLES: readonly string[] = [Role.DIRECTOR, Role.GESTOR, Role.LIDER];
/** Avaliações já submetidas: rascunhos e pendentes não entram. */
const COUNTED_STATUS: ReviewStatus[] = [
  ReviewStatus.CALIBRATION,
  ReviewStatus.PUBLISHED,
  ReviewStatus.DISPUTE,
  ReviewStatus.FINALIZED,
];

export interface BiasPayload extends Omit<BiasAnalysis, 'findings'> {
  findings: (BiasAnalysis['findings'][number] & { reviewerName: string })[];
}

export interface PerformancePayload {
  generatedAt: string;
  scopeKey: string;
  scopeLabel: string;
  cycle: CycleRef | null;
  cycles: CycleRef[];
  people: number;
  suppressed: boolean;
  summary: string;
  overall: GroupTrend | null;
  groups: GroupTrend[];
  suppressedGroups: number;
  dimensions: { strongest: DimStat[]; weakest: DimStat[]; suppressed: number } | null;
  factors: FactorResult[];
  alerts: TeamAlert[];
  /** Só RH/Admin geram e vêem; identifica avaliadores para calibração. */
  bias: BiasPayload | null;
  biasComputed: boolean;
}

interface DimStat {
  key: string;
  label: string;
  people: number;
  avg: number;
}

interface SummaryOut {
  themes: { label: string; summary: string; examples: string[] }[];
  strengths: string[];
  improvements: string[];
  draft: string;
  confidence: number;
}

interface GuideOut extends ConversationGuide {
  confidence: number;
}

const strList = (max: number, len: number): JsonSchema => ({
  type: 'array',
  maxItems: max,
  items: { type: 'string', maxLength: len },
});

const SUMMARY_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    themes: {
      type: 'array',
      maxItems: 6,
      items: {
        type: 'object',
        props: {
          label: { type: 'string', maxLength: 80 },
          summary: { type: 'string', maxLength: 400 },
          examples: strList(3, 200),
        },
      },
    },
    strengths: strList(6, 200),
    improvements: strList(6, 200),
    draft: { type: 'string', maxLength: 2000 },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

const GUIDE_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    opening: { type: 'string', maxLength: 400 },
    discussionPoints: strList(8, 300),
    questions: strList(8, 250),
    language: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        props: {
          avoid: { type: 'string', maxLength: 200 },
          prefer: { type: 'string', maxLength: 250 },
        },
      },
    },
    followUp: strList(5, 250),
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

const clean = (list: unknown, max: number, len: number): string[] =>
  (Array.isArray(list) ? list : [])
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .slice(0, max)
    .map(s => s.trim().slice(0, len));

@Injectable()
export class PerformanceInsightsService {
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
      throw new ForbiddenException('O seu perfil não tem acesso aos insights de desempenho.');
    }
  }

  private assertCanGenerate(user: CurrentUserData): void {
    if (!GENERATE_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('O seu perfil não pode gerar insights de desempenho.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, PERFORMANCE_SUMMARY_PROMPT_SEED);
    await this.prompts.ensureDefault(tenantId, PERFORMANCE_GUIDE_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  /** Devolve a razão do bloqueio, ou null se a funcionalidade estiver activa. */
  private async blocked(tenantId: string): Promise<string | null> {
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(PERFORMANCE_FEATURE, tenantId),
    ]);
    if (s.killSwitch) return 'A IA está desactivada pelo administrador.';
    if (!feat.enabled) return 'Esta funcionalidade de IA não está activa.';
    return null;
  }

  /** Chave de âmbito que cada perfil pode ver/gerar. */
  private scopeFilter(user: CurrentUserData): Prisma.AiSuggestionWhereInput {
    const role = this.role(user);
    if (ORG_WIDE.includes(role)) {
      return { NOT: { payload: { path: ['scopeKey'], string_starts_with: 'team:' } } };
    }
    return { payload: { path: ['scopeKey'], string_starts_with: `team:${user.id}|` } };
  }

  /** Remove o que o perfil não pode ver (enviesamento de avaliadores é só RH/Admin/Auditor). */
  private view(user: CurrentUserData, p: PerformancePayload): PerformancePayload {
    return BIAS_ROLES.includes(this.role(user)) ? p : { ...p, bias: null };
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(PERFORMANCE_FEATURE, tenantId),
    ]);
    const role = this.role(user);
    const canView = VIEW_ROLES.includes(role);
    const since = new Date(Date.now() - PERFORMANCE_LIMITS.windowDays * 86_400_000);
    const base: Prisma.AiSuggestionWhereInput = {
      tenantId,
      feature: PERFORMANCE_FEATURE,
      kind: PERFORMANCE_KIND_INSIGHTS,
    };
    const [latest, analyses] = canView
      ? await Promise.all([
          this.prisma.aiSuggestion.findFirst({
            where: { ...base, ...this.scopeFilter(user) },
            orderBy: { createdAt: 'desc' },
          }),
          this.prisma.aiSuggestion.count({
            where: { ...base, ...this.scopeFilter(user), createdAt: { gt: since } },
          }),
        ])
      : [null, 0];
    const drafts = canView
      ? await this.prisma.aiSuggestion.count({
          where: {
            tenantId,
            feature: PERFORMANCE_FEATURE,
            kind: { in: [PERFORMANCE_KIND_SUMMARY, PERFORMANCE_KIND_GUIDE] },
            createdById: user.id,
            createdAt: { gt: since },
          },
        })
      : 0;
    const p = latest ? this.view(user, latest.payload as unknown as PerformancePayload) : null;
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canView,
      canGenerate: GENERATE_ROLES.includes(role),
      canSeeBias: BIAS_ROLES.includes(role),
      canGenerateBias: BIAS_GENERATE_ROLES.includes(role),
      orgWide: ORG_WIDE.includes(role),
      minGroupSize: s.minGroupSize,
      disclaimer: PERFORMANCE_DISCLAIMER,
      kpis: {
        analyses,
        cyclesAnalysed: p?.cycles.length ?? 0,
        biasFlagged: p?.bias?.flagged ?? null,
        teamsFlagged: p ? new Set(p.alerts.map(a => a.key)).size : 0,
        drafts,
      },
    };
  }

  /** Pessoas a quem se pode aplicar o resumo/guia: RH/Admin pesquisam; chefias vêem a sua equipa. */
  async people(user: CurrentUserData, q?: string) {
    this.assertCanGenerate(user);
    const term = q?.trim();
    const where: Prisma.UserWhereInput = {
      id: { not: user.id },
      ...(PERSON_GLOBAL_ROLES.includes(this.role(user))
        ? term
          ? { fullName: { contains: term, mode: 'insensitive' } }
          : { id: -1 }
        : {
            managerId: user.id,
            ...(term ? { fullName: { contains: term, mode: 'insensitive' } } : {}),
          }),
    };
    const rows = await this.prisma.user.findMany({
      where,
      orderBy: { fullName: 'asc' },
      take: 20,
      select: { id: true, fullName: true, department: { select: { name: true } } },
    });
    return {
      items: rows.map(r => ({
        id: r.id,
        fullName: r.fullName,
        department: r.department?.name ?? null,
      })),
    };
  }

  async cycles(user: CurrentUserData) {
    this.assertCanGenerate(user);
    const rows = await this.prisma.performanceCycle.findMany({
      where: { status: { not: CycleStatus.PLANNED } },
      orderBy: { startDate: 'desc' },
      take: 24,
      select: { id: true, name: true, status: true, startDate: true, endDate: true },
    });
    return { items: rows };
  }

  // ── Recolha de dados ───────────────────────────────────────────────────────
  private async pickCycles(selectedId?: number) {
    const all = await this.prisma.performanceCycle.findMany({
      where: { status: { not: CycleStatus.PLANNED } },
      orderBy: { startDate: 'desc' },
      take: 40,
      select: { id: true, name: true, startDate: true, endDate: true, scoreScale: true },
    });
    const idx = selectedId ? all.findIndex(c => c.id === selectedId) : 0;
    if (idx < 0) throw new NotFoundException('Ciclo não encontrado.');
    return all.slice(idx, idx + PERFORMANCE_LIMITS.maxCycles).reverse();
  }

  private async userScope(
    user: CurrentUserData,
    departmentId?: number,
  ): Promise<{ where: Prisma.UserWhereInput; scopeKey: string; label: string; team: boolean }> {
    if (ORG_WIDE.includes(this.role(user))) {
      if (departmentId) {
        const d = await this.prisma.department.findUnique({
          where: { id: departmentId },
          select: { name: true },
        });
        if (!d) throw new NotFoundException('Departamento não encontrado.');
        return {
          where: { departmentId },
          scopeKey: `dept:${departmentId}`,
          label: d.name,
          team: false,
        };
      }
      return { where: {}, scopeKey: 'org', label: 'Toda a organização', team: false };
    }
    return {
      where: { managerId: user.id },
      scopeKey: `team:${user.id}`,
      label: 'A minha equipa',
      team: true,
    };
  }

  // ── Gerar análise agregada ─────────────────────────────────────────────────
  async analyze(user: CurrentUserData, dto: AnalyzePerformanceDto) {
    this.assertCanGenerate(user);
    const tenantId = await this.settings.resolveTenantId();
    const block = await this.blocked(tenantId);
    if (block) return { ok: false as const, status: 'BLOCKED' as const, message: block };
    const s = await this.settings.get(tenantId);
    const role = this.role(user);
    const canBias = BIAS_GENERATE_ROLES.includes(role);

    const scope = await this.userScope(user, dto.departmentId);
    const cycles = await this.pickCycles(dto.cycleId);
    if (cycles.length === 0) {
      return {
        ok: true as const,
        insufficientData: true as const,
        reason: 'Ainda não há ciclos de avaliação para analisar.',
        disclaimer: PERFORMANCE_DISCLAIMER,
      };
    }
    const latestCycle = cycles[cycles.length - 1];
    const scopeKey = `${scope.scopeKey}|c${latestCycle.id}`;

    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: PERFORMANCE_FEATURE,
          kind: PERFORMANCE_KIND_INSIGHTS,
          createdAt: { gt: new Date(Date.now() - PERFORMANCE_LIMITS.reuseHours * 3_600_000) },
          payload: { path: ['scopeKey'], equals: scopeKey },
        },
        orderBy: { createdAt: 'desc' },
      });
      const payload = recent?.payload as unknown as PerformancePayload | undefined;
      if (recent && payload && (!canBias || payload.biasComputed)) {
        return {
          ok: true as const,
          reused: true,
          suggestionId: recent.id,
          payload: this.view(user, payload),
          disclaimer: PERFORMANCE_DISCLAIMER,
        };
      }
    }

    const payload = await this.compute(user, scope, cycles, s.minGroupSize, canBias, scopeKey);
    const row = await this.suggestions.create({
      feature: PERFORMANCE_FEATURE,
      kind: PERFORMANCE_KIND_INSIGHTS,
      title: `Insights de desempenho: ${scope.label}`,
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale:
        'Padrões calculados pelo servidor sobre avaliações já submetidas, em agregado e com número mínimo de pessoas; sinais de enviesamento comparam avaliadores entre si. Não é uma avaliação de pessoas.',
      confidence: 0.8,
      dataCategories: ['performance_reviews', 'goals'],
      limitations: PERFORMANCE_DISCLAIMER,
      createdById: user.id,
      targetType: 'performance_insights',
      targetId: scopeKey,
    });
    if (payload.bias) {
      await this.prisma.aiBiasReport.create({
        data: {
          tenantId,
          feature: PERFORMANCE_FEATURE,
          periodStart: new Date(Date.now() - 365 * 86_400_000),
          periodEnd: new Date(),
          findings: {
            cycleId: latestCycle.id,
            orgMean: payload.bias.orgMean,
            orgSd: payload.bias.orgSd,
            suppressedReviewers: payload.bias.suppressedReviewers,
            reviewers: payload.bias.findings.map(f => ({
              reviewerId: f.reviewerId,
              reviews: f.reviews,
              deviation: f.deviation,
              signals: f.signals.map(sg => sg.code),
            })),
          },
          flagged: payload.bias.flagged,
          createdById: user.id,
        },
      });
    }
    await this.audit.logEntity(user.id, 'ANALYZE', AUDIT_ENTITY, row.id, {
      scopeKey,
      cycles: cycles.map(c => c.id),
      people: payload.people,
      alerts: payload.alerts.length,
      biasFlagged: payload.bias?.flagged ?? null,
    });
    return {
      ok: true as const,
      reused: false,
      suggestionId: row.id,
      payload: this.view(user, payload),
      disclaimer: PERFORMANCE_DISCLAIMER,
    };
  }

  private async compute(
    user: CurrentUserData,
    scope: { where: Prisma.UserWhereInput; scopeKey: string; label: string; team: boolean },
    cycles: {
      id: number;
      name: string;
      startDate: Date;
      endDate: Date;
      scoreScale: number;
    }[],
    minGroup: number,
    canBias: boolean,
    scopeKey: string,
  ): Promise<PerformancePayload> {
    const cycleIds = cycles.map(c => c.id);
    const scaleOf = new Map(cycles.map(c => [c.id, c.scoreScale]));
    const latest = cycles[cycles.length - 1];
    const previous = cycles.length >= 2 ? cycles[cycles.length - 2] : null;

    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        cycleId: { in: cycleIds },
        status: { in: COUNTED_STATUS },
        score: { not: null },
        user: scope.where,
      },
      take: PERFORMANCE_LIMITS.maxReviews,
      select: {
        userId: true,
        cycleId: true,
        reviewerId: true,
        type: true,
        score: true,
        user: {
          select: { departmentId: true, hireDate: true, department: { select: { name: true } } },
        },
        competencyEvals: { select: { competencyId: true, evaluatedLevel: true } },
        calibrationLogs: { select: { previousScore: true, calibratedScore: true } },
      },
    });

    const norm = (score: number, cycleId: number): number =>
      normalizeScore(score, scaleOf.get(cycleId) ?? 5);
    const deptOf = (r: (typeof reviews)[number]): { key: string; label: string } =>
      scope.team
        ? { key: 'team', label: 'Equipa directa' }
        : r.user.departmentId
          ? { key: `d${r.user.departmentId}`, label: r.user.department?.name ?? 'Departamento' }
          : { key: 'none', label: 'Sem departamento' };

    // Competências: escala própria de cada uma (por omissão 1–5).
    const compIds = [...new Set(reviews.flatMap(r => r.competencyEvals.map(c => c.competencyId)))];
    const comps = compIds.length
      ? await this.prisma.competency.findMany({
          where: { id: { in: compIds } },
          select: { id: true, name: true, scaleMin: true, scaleMax: true },
        })
      : [];
    const compById = new Map(comps.map(c => [c.id, c]));

    // Avaliação formal (gestor): uma média por pessoa e ciclo.
    const formal = reviews.filter(r => r.type === 'MANAGER' && r.score !== null);
    const perPerson = new Map<string, ScoreRow>();
    const acc = new Map<string, number[]>();
    for (const r of formal) {
      const k = `${r.userId}:${r.cycleId}`;
      acc.set(k, [...(acc.get(k) ?? []), norm(r.score, r.cycleId)]);
      const d = deptOf(r);
      perPerson.set(k, {
        userId: r.userId,
        groupKey: d.key,
        groupLabel: d.label,
        cycleId: r.cycleId,
        score: 0,
      });
    }
    const scoreRows: ScoreRow[] = [...perPerson.entries()].map(([k, row]) => ({
      ...row,
      score: mean(acc.get(k) ?? []),
    }));

    const latestRows = scoreRows.filter(r => r.cycleId === latest.id);
    const people = new Set(latestRows.map(r => r.userId)).size;
    if (people < minGroup) {
      return {
        generatedAt: new Date().toISOString(),
        scopeKey,
        scopeLabel: scope.label,
        cycle: { id: latest.id, name: latest.name },
        cycles: cycles.map(c => ({ id: c.id, name: c.name })),
        people,
        suppressed: true,
        summary: scope.team
          ? `A sua equipa tem menos de ${minGroup} pessoas avaliadas neste ciclo: para proteger a privacidade, não se mostram padrões agregados. Use o resumo de feedback e o guia de conversa por pessoa.`
          : `Há menos de ${minGroup} avaliações neste ciclo para mostrar padrões sem identificar pessoas.`,
        overall: null,
        groups: [],
        suppressedGroups: 0,
        dimensions: null,
        factors: [],
        alerts: [],
        bias: null,
        biasComputed: canBias,
      };
    }

    const trends = buildTrends(
      scoreRows,
      cycles.map(c => ({ id: c.id, name: c.name })),
      minGroup,
    );

    const dimRows: DimensionRow[] = [];
    for (const r of formal.filter(x => x.cycleId === latest.id)) {
      for (const ce of r.competencyEvals) {
        const c = compById.get(ce.competencyId);
        if (!c) continue;
        const span = Math.max(1, c.scaleMax - c.scaleMin);
        dimRows.push({
          key: `c${c.id}`,
          label: c.name,
          userId: r.userId,
          score: Math.max(0, Math.min(100, ((ce.evaluatedLevel - c.scaleMin) / span) * 100)),
        });
      }
    }
    const dimensions = rankDimensions(dimRows, minGroup);

    // Desempenho × factores (só no ciclo mais recente; só se houver pessoas suficientes).
    const scoreByUser = new Map(latestRows.map(r => [r.userId, r.score]));
    const userIds = [...scoreByUser.keys()];
    const factors = await this.factorsFor(userIds, scoreByUser, latest, formal);

    // Alertas ao nível da equipa.
    const alerts = await this.teamAlerts(scope, [previous, latest], scoreRows, minGroup);

    // Enviesamento de avaliadores (RH/Admin).
    let bias: BiasPayload | null = null;
    if (canBias) {
      const inputs: ReviewInput[] = reviews
        .filter(r => r.score !== null)
        .map(r => ({
          userId: r.userId,
          cycleId: r.cycleId,
          reviewerId: r.reviewerId,
          type: r.type,
          score: norm(r.score, r.cycleId),
          competencyLevels: r.competencyEvals.map(ce => {
            const c = compById.get(ce.competencyId);
            const span = Math.max(1, (c?.scaleMax ?? 5) - (c?.scaleMin ?? 1));
            return 1 + ((ce.evaluatedLevel - (c?.scaleMin ?? 1)) / span) * 4;
          }),
        }));
      const shifts = new Map<number, number[]>();
      for (const r of reviews) {
        if (r.type !== 'MANAGER' || r.reviewerId === null) continue;
        for (const l of r.calibrationLogs) {
          if (l.previousScore === null) continue;
          const d = norm(l.calibratedScore, r.cycleId) - norm(l.previousScore, r.cycleId);
          shifts.set(r.reviewerId, [...(shifts.get(r.reviewerId) ?? []), d]);
        }
      }
      const shiftMap = new Map(
        [...shifts.entries()].filter(([, v]) => v.length >= 3).map(([k, v]) => [k, mean(v)]),
      );
      const analysis = analyseReviewerBias(inputs, shiftMap);
      const users = analysis.findings.length
        ? await this.prisma.user.findMany({
            where: { id: { in: analysis.findings.map(f => f.reviewerId) } },
            select: { id: true, fullName: true },
          })
        : [];
      const names = new Map(users.map(u => [u.id, u.fullName]));
      bias = {
        ...analysis,
        findings: analysis.findings.map(f => ({
          ...f,
          reviewerName: names.get(f.reviewerId) ?? 'Avaliador',
        })),
      };
    }

    const delta = trends.overall.delta;
    const summary = [
      `${people} pessoa(s) com avaliação no ciclo «${latest.name}», média ${trends.overall.points.at(-1)?.avg ?? '—'} (de 100)`,
      delta !== null
        ? `${delta > 0 ? 'mais' : delta < 0 ? 'menos' : 'igual'} ${delta === 0 ? '' : `${Math.abs(delta)} pontos `}que no ciclo anterior`.replace(
            '  ',
            ' ',
          )
        : null,
      alerts.length ? `${alerts.length} alerta(s) de equipa` : null,
      bias ? `${bias.flagged} avaliador(es) com sinais para calibração` : null,
    ]
      .filter((x): x is string => Boolean(x))
      .join('; ')
      .concat('.');

    return {
      generatedAt: new Date().toISOString(),
      scopeKey,
      scopeLabel: scope.label,
      cycle: { id: latest.id, name: latest.name },
      cycles: cycles.map(c => ({ id: c.id, name: c.name })),
      people,
      suppressed: false,
      summary,
      overall: trends.overall,
      groups: trends.groups,
      suppressedGroups: trends.suppressedGroups,
      dimensions,
      factors,
      alerts,
      bias,
      biasComputed: canBias,
    };
  }

  private async factorsFor(
    userIds: number[],
    scoreByUser: Map<number, number>,
    cycle: { startDate: Date; endDate: Date },
    formal: { userId: number; user: { hireDate: Date | null } }[],
  ): Promise<FactorResult[]> {
    if (userIds.length < PERFORMANCE_LIMITS.minPeopleForFactors) return [];
    const [trainings, overtime] = await Promise.all([
      this.prisma.enrollment.groupBy({
        by: ['userId'],
        where: {
          userId: { in: userIds },
          status: EnrollmentStatus.COMPLETED,
          completedAt: { gte: cycle.startDate, lte: cycle.endDate },
        },
        _count: { _all: true },
      }),
      this.prisma.overtimeRecord.groupBy({
        by: ['userId'],
        where: {
          userId: { in: userIds },
          status: {
            in: [OvertimeStatus.APPROVED, OvertimeStatus.COMPENSATED, OvertimeStatus.PAID],
          },
          date: { gte: cycle.startDate, lte: cycle.endDate },
        },
        _sum: { overtimeMinutes: true },
      }),
    ]);
    const tr = new Map(trainings.map(t => [t.userId, t._count._all]));
    const ot = new Map(overtime.map(o => [o.userId, (o._sum.overtimeMinutes ?? 0) / 60]));
    const hire = new Map(formal.map(f => [f.userId, f.user.hireDate]));
    const build = (
      factor: FactorKey,
      value: (id: number) => number | null,
    ): FactorResult | null => {
      const points: FactorPoint[] = [];
      for (const id of userIds) {
        const v = value(id);
        if (v !== null) points.push({ userId: id, score: scoreByUser.get(id), value: v });
      }
      return correlateFactor(factor, points);
    };
    return [
      build('TRAINING', id => tr.get(id) ?? 0),
      build('TENURE', id => {
        const h = hire.get(id);
        return h
          ? Math.max(0, (cycle.endDate.getTime() - h.getTime()) / (365.25 * 86_400_000))
          : null;
      }),
      build('OVERTIME', id => ot.get(id) ?? 0),
    ].filter((f): f is FactorResult => f !== null);
  }

  private async teamAlerts(
    scope: { where: Prisma.UserWhereInput; team: boolean },
    cycles: ({ id: number } | null)[],
    scoreRows: ScoreRow[],
    minGroup: number,
  ): Promise<TeamAlert[]> {
    const [prev, cur] = cycles;
    if (!cur) return [];
    const ids = cycles.filter((c): c is { id: number } => c !== null).map(c => c.id);
    const goals = await this.prisma.performanceGoal.findMany({
      where: { cycleId: { in: ids }, user: scope.where },
      take: PERFORMANCE_LIMITS.maxReviews,
      select: {
        userId: true,
        cycleId: true,
        status: true,
        user: { select: { departmentId: true, department: { select: { name: true } } } },
      },
    });
    const groupOf = (u: { departmentId: number | null; department: { name: string } | null }) =>
      scope.team
        ? { key: 'team', label: 'Equipa directa' }
        : u.departmentId
          ? { key: `d${u.departmentId}`, label: u.department?.name ?? 'Departamento' }
          : { key: 'none', label: 'Sem departamento' };
    const teams = new Map<
      string,
      { label: string; snaps: Map<number, TeamSnapshot & { users: Set<number> }> }
    >();
    const snap = (key: string, label: string, cycleId: number) => {
      const t = teams.get(key) ?? { label, snaps: new Map() };
      teams.set(key, t);
      const s = t.snaps.get(cycleId) ?? {
        people: 0,
        avgScore: null,
        goalsTotal: 0,
        goalsCompleted: 0,
        goalsAtRisk: 0,
        users: new Set<number>(),
      };
      t.snaps.set(cycleId, s);
      return s;
    };
    for (const g of goals) {
      const grp = groupOf(g.user);
      const s = snap(grp.key, grp.label, g.cycleId);
      s.users.add(g.userId);
      s.goalsTotal += 1;
      if (g.status === 'COMPLETED') s.goalsCompleted += 1;
      if (g.status === 'AT_RISK' || g.status === 'OFF_TRACK') s.goalsAtRisk += 1;
    }
    const scores = new Map<string, number[]>();
    for (const r of scoreRows) {
      const key = r.groupKey;
      const s = snap(key, r.groupLabel, r.cycleId);
      s.users.add(r.userId);
      const k = `${key}:${r.cycleId}`;
      scores.set(k, [...(scores.get(k) ?? []), r.score]);
    }
    const finish = (key: string, cycleId: number): TeamSnapshot | null => {
      const s = teams.get(key)?.snaps.get(cycleId);
      if (!s) return null;
      const sc = scores.get(`${key}:${cycleId}`);
      return {
        people: s.users.size,
        avgScore: sc?.length ? round(mean(sc)) : null,
        goalsTotal: s.goalsTotal,
        goalsCompleted: s.goalsCompleted,
        goalsAtRisk: s.goalsAtRisk,
      };
    };
    const inputs: TeamInput[] = [];
    for (const [key, t] of teams) {
      const current = finish(key, cur.id);
      if (!current) continue;
      inputs.push({
        key,
        label: t.label,
        current,
        previous: prev ? finish(key, prev.id) : null,
      });
    }
    return detectTeamAlerts(inputs, minGroup);
  }

  // ── Consulta ───────────────────────────────────────────────────────────────
  private async findRow(user: CurrentUserData, id?: string) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: PERFORMANCE_FEATURE,
        kind: PERFORMANCE_KIND_INSIGHTS,
        ...(id ? { id } : {}),
        ...this.scopeFilter(user),
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async latest(user: CurrentUserData) {
    this.assertCanView(user);
    const row = await this.findRow(user);
    if (!row) return { suggestion: null, disclaimer: PERFORMANCE_DISCLAIMER };
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, row.id, {});
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: this.view(user, row.payload as unknown as PerformancePayload),
      },
      disclaimer: PERFORMANCE_DISCLAIMER,
    };
  }

  async get(user: CurrentUserData, id: string) {
    this.assertCanView(user);
    const row = await this.findRow(user, id);
    if (!row) throw new NotFoundException('Análise não encontrada.');
    await this.audit.logEntity(user.id, 'VIEW', AUDIT_ENTITY, row.id, {});
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: this.view(user, row.payload as unknown as PerformancePayload),
      },
      disclaimer: PERFORMANCE_DISCLAIMER,
    };
  }

  async history(user: CurrentUserData, q: PerformanceHistoryQueryDto) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const where: Prisma.AiSuggestionWhereInput = {
      tenantId,
      feature: PERFORMANCE_FEATURE,
      kind: PERFORMANCE_KIND_INSIGHTS,
      ...this.scopeFilter(user),
    };
    if (q.day) {
      const start = new Date(`${q.day}T00:00:00.000Z`);
      if (!Number.isNaN(start.getTime())) {
        where.createdAt = { gte: start, lt: new Date(start.getTime() + 86_400_000) };
      }
    }
    const rows = await this.prisma.aiSuggestion.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: PERFORMANCE_LIMITS.historyMax,
    });
    return {
      items: rows.map(r => {
        const p = this.view(user, r.payload as unknown as PerformancePayload);
        return {
          id: r.id,
          createdAt: r.createdAt,
          scopeLabel: p.scopeLabel,
          cycle: p.cycle,
          people: p.people,
          alerts: p.alerts.length,
          biasFlagged: p.bias?.flagged ?? null,
        };
      }),
    };
  }

  async biasReports(user: CurrentUserData) {
    if (!BIAS_ROLES.includes(this.role(user))) {
      throw new ForbiddenException(
        'Só o RH, a administração e a auditoria vêem os relatórios de enviesamento.',
      );
    }
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiBiasReport.findMany({
      where: { tenantId, feature: PERFORMANCE_FEATURE },
      orderBy: { createdAt: 'desc' },
      take: PERFORMANCE_LIMITS.historyMax,
    });
    return {
      items: rows.map(r => ({
        id: r.id,
        createdAt: r.createdAt,
        flagged: r.flagged,
        findings: r.findings,
      })),
    };
  }

  /** Relatório de calibração exportável (RH/Admin/Auditoria), a partir da última análise com enviesamento. */
  async exportCalibration(user: CurrentUserData, format: 'xlsx' | 'pdf') {
    if (!BIAS_ROLES.includes(this.role(user))) {
      throw new ForbiddenException('Só o RH, a administração e a auditoria exportam a calibração.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        AND: [
          {
            tenantId,
            feature: PERFORMANCE_FEATURE,
            kind: PERFORMANCE_KIND_INSIGHTS,
            payload: { path: ['biasComputed'], equals: true },
          },
          this.scopeFilter(user),
        ],
      },
      orderBy: { createdAt: 'desc' },
    });
    const payload = row?.payload as unknown as PerformancePayload | undefined;
    if (!row || !payload?.bias) {
      throw new NotFoundException(
        'Ainda não há análise de calibração: gere-a no separador Padrões.',
      );
    }
    const [brand, me] = await Promise.all([
      resolveExportBranding(this.prisma),
      this.prisma.user.findUnique({ where: { id: user.id }, select: { fullName: true } }),
    ]);
    const meta = {
      organization: brand.name,
      scopeLabel: payload.scopeLabel,
      cycleName: payload.cycle?.name ?? '—',
      generatedAt: new Date(payload.generatedAt),
      exportedBy: me?.fullName ?? 'Utilizador',
    };
    const buffer =
      format === 'xlsx'
        ? await buildCalibrationXlsx(payload.bias, meta)
        : await buildCalibrationPdf(payload.bias, meta, brand.logo);
    await this.audit.logEntity(user.id, 'EXPORT_CALIBRATION', AUDIT_ENTITY, row.id, {
      format,
      reviewers: payload.bias.analysedReviewers,
    });
    return buffer;
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanView(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        id,
        tenantId,
        feature: PERFORMANCE_FEATURE,
        OR: [
          { createdById: user.id },
          { kind: PERFORMANCE_KIND_INSIGHTS, ...this.scopeFilter(user) },
        ],
      },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Sugestão não encontrada.');
    return this.prisma.aiSuggestionFeedback.upsert({
      where: { suggestionId_userId: { suggestionId: id, userId: user.id } },
      update: { helpful, comment },
      create: { suggestionId: id, userId: user.id, helpful, comment },
    });
  }

  // ── Por pessoa: resumo de feedback e guia de conversa ──────────────────────
  /** Regra 14: ownership por método. RH/Admin, ou chefia na hierarquia do avaliado; nunca o próprio. */
  private async assertCanAccessPerson(
    user: CurrentUserData,
    subjectId: number,
  ): Promise<{ id: number; fullName: string }> {
    const subject = await this.prisma.user.findUnique({
      where: { id: subjectId },
      select: { id: true, fullName: true, managerId: true },
    });
    if (!subject) throw new NotFoundException('Colaborador não encontrado.');
    if (subject.id === user.id) {
      throw new ForbiddenException(
        'Estes rascunhos destinam-se a quem avalia, não ao próprio avaliado.',
      );
    }
    const role = this.role(user);
    if (PERSON_GLOBAL_ROLES.includes(role)) return subject;
    if (PERSON_LEADER_ROLES.includes(role)) {
      let cursor: number | null = subject.managerId;
      for (
        let depth = 0;
        cursor !== null && depth < PERFORMANCE_LIMITS.maxHierarchyDepth;
        depth++
      ) {
        if (cursor === user.id) return subject;
        const up: { managerId: number | null } | null = await this.prisma.user.findUnique({
          where: { id: cursor },
          select: { managerId: true },
        });
        cursor = up?.managerId ?? null;
      }
    }
    throw new ForbiddenException('Só pode usar esta ferramenta para pessoas da sua hierarquia.');
  }

  private async personCycle(subjectId: number, cycleId?: number) {
    const cycle = cycleId
      ? await this.prisma.performanceCycle.findUnique({
          where: { id: cycleId },
          select: { id: true, name: true, startDate: true, endDate: true, scoreScale: true },
        })
      : await this.prisma.performanceCycle.findFirst({
          where: { status: { not: CycleStatus.PLANNED }, reviews: { some: { userId: subjectId } } },
          orderBy: { startDate: 'desc' },
          select: { id: true, name: true, startDate: true, endDate: true, scoreScale: true },
        });
    if (!cycle) throw new NotFoundException('Não há ciclo de avaliação para esta pessoa.');
    return cycle;
  }

  /** Comentários do processo formal, já sem identificadores; texto sensível só se conta. */
  private async gatherComments(
    subjectId: number,
    cycle: { id: number; startDate: Date; endDate: Date },
  ): Promise<{ texts: string[]; sensitiveCount: number }> {
    const raw: string[] = [];
    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        userId: subjectId,
        cycleId: cycle.id,
        type: { not: 'SELF' },
        status: { in: COUNTED_STATUS },
      },
      select: {
        feedback: true,
        justification: true,
        competencyEvals: { select: { feedback: true } },
        goals: { select: { comment: true } },
      },
    });
    for (const r of reviews) {
      raw.push(r.feedback ?? '', r.justification ?? '');
      r.competencyEvals.forEach(c => raw.push(c.feedback ?? ''));
      r.goals.forEach(g => raw.push(g.comment ?? ''));
    }
    const continuous = await this.prisma.continuousFeedback.findMany({
      where: {
        userId: subjectId,
        OR: [{ cycleId: cycle.id }, { createdAt: { gte: cycle.startDate, lte: cycle.endDate } }],
      },
      take: PERFORMANCE_LIMITS.maxComments,
      select: { message: true },
    });
    continuous.forEach(c => raw.push(c.message));
    const answers = await this.prisma.evaluationAnswer.findMany({
      where: {
        textValue: { not: null },
        response: {
          evaluateeId: String(subjectId),
          status: 'SUBMITTED',
          submittedAt: { gte: cycle.startDate, lte: cycle.endDate },
        },
      },
      take: PERFORMANCE_LIMITS.maxComments,
      select: { textValue: true },
    });
    answers.forEach(a => raw.push(a.textValue ?? ''));

    const trimmed = raw
      .map(t => t.trim().slice(0, PERFORMANCE_LIMITS.maxCommentChars))
      .filter(t => t.length >= 5);
    const sensitiveCount = trimmed.filter(t => isSensitive(t)).length;
    const texts = trimmed
      .filter(t => !isSensitive(t))
      .map(t => maskIdentifiers(t))
      .slice(0, PERFORMANCE_LIMITS.maxComments);
    return { texts, sensitiveCount };
  }

  async feedbackSummary(user: CurrentUserData, dto: PersonCycleDto) {
    this.assertCanGenerate(user);
    const subject = await this.assertCanAccessPerson(user, dto.userId);
    const tenantId = await this.settings.resolveTenantId();
    const block = await this.blocked(tenantId);
    if (block) return { ok: false as const, status: 'BLOCKED' as const, message: block };
    await this.ensurePrompts(tenantId);
    const cycle = await this.personCycle(subject.id, dto.cycleId);
    const { texts, sensitiveCount } = await this.gatherComments(subject.id, cycle);

    let summary: CommentSummary & { confidence: number } = {
      ...summariseByRules(texts),
      confidence: 0.4,
    };
    let aiAvailable = false;
    let requestLogId: string | undefined;
    if (texts.length > 0) {
      const out = await this.gateway.run<SummaryOut>({
        user,
        feature: PERFORMANCE_FEATURE,
        purpose: 'Resumir comentários qualitativos de avaliação num rascunho para o avaliador',
        promptKey: PERFORMANCE_SUMMARY_PROMPT_KEY,
        vars: {
          comentarios: wrapUntrusted(
            'comentarios',
            texts.map((t, i) => `[${i + 1}] ${t}`).join('\n'),
          ),
        },
        dataClass: AiDataClass.PSEUDONYMIZED,
        dataCategories: ['evaluation_comments'],
        knownNames: [subject.fullName],
        schema: SUMMARY_SCHEMA,
        maxTokens: 1800,
        temperature: 0.3,
      });
      if (!aiFailed(out)) {
        aiAvailable = true;
        requestLogId = out.requestLogId || undefined;
        const d = out.data;
        summary = {
          themes: (d.themes ?? []).slice(0, 6).map(t => ({
            label: String(t.label ?? '').slice(0, 80),
            summary: String(t.summary ?? '').slice(0, 400),
            examples: clean(t.examples, 3, 200),
          })),
          strengths: clean(d.strengths, 6, 200),
          improvements: clean(d.improvements, 6, 200),
          draft: String(d.draft ?? '').slice(0, 2000) || summary.draft,
          confidence: d.confidence,
        };
      }
    }

    const payload = {
      generatedAt: new Date().toISOString(),
      subjectId: subject.id,
      subjectName: subject.fullName,
      cycle: { id: cycle.id, name: cycle.name },
      aiAvailable,
      commentsConsidered: texts.length,
      /** Só contagem: o texto sensível nunca vai à IA nem é mostrado. */
      sensitiveCount,
      themes: summary.themes,
      strengths: summary.strengths,
      improvements: summary.improvements,
      draft: summary.draft,
    };
    const row = await this.suggestions.create({
      feature: PERFORMANCE_FEATURE,
      kind: PERFORMANCE_KIND_SUMMARY,
      title: `Resumo de feedback: ${subject.fullName}`,
      payload: payload,
      rationale: aiAvailable
        ? 'Rascunho gerado por IA a partir de comentários do processo formal de avaliação, sem identificadores. Reveja antes de usar; não contém notas.'
        : 'Rascunho gerado por regras (temas e tom dos comentários). A IA não esteve disponível.',
      confidence: aiAvailable ? summary.confidence : 0.4,
      dataCategories: ['evaluation_comments'],
      limitations: PERFORMANCE_DISCLAIMER,
      createdById: user.id,
      targetType: 'performance_feedback_summary',
      targetId: `${subject.id}:${cycle.id}`,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'FEEDBACK_SUMMARY', AUDIT_ENTITY, row.id, {
      subjectId: subject.id,
      cycleId: cycle.id,
      comments: texts.length,
      aiAvailable,
      sensitiveCount,
    });
    return { ok: true as const, suggestionId: row.id, payload, disclaimer: PERFORMANCE_DISCLAIMER };
  }

  async conversationGuide(user: CurrentUserData, dto: PersonCycleDto) {
    this.assertCanGenerate(user);
    const subject = await this.assertCanAccessPerson(user, dto.userId);
    const tenantId = await this.settings.resolveTenantId();
    const block = await this.blocked(tenantId);
    if (block) return { ok: false as const, status: 'BLOCKED' as const, message: block };
    await this.ensurePrompts(tenantId);
    const cycle = await this.personCycle(subject.id, dto.cycleId);
    const facts = await this.personFacts(subject.id, cycle);

    let guide: ConversationGuide = guideByRules(facts);
    let confidence = 0.4;
    let aiAvailable = false;
    let requestLogId: string | undefined;
    const lines = [
      `Ciclo: ${facts.cycleName}`,
      facts.score !== null
        ? `Nota do ciclo dada pelos avaliadores (0-100): ${round(facts.score)}`
        : null,
      facts.previousScore !== null
        ? `Nota do ciclo anterior (0-100): ${round(facts.previousScore)}`
        : null,
      ...facts.goals.map(
        g => `Objectivo: ${maskIdentifiers(g.title)} — ${g.status}, ${g.progress}%`,
      ),
      facts.strongest.length ? `Competências mais fortes: ${facts.strongest.join(', ')}` : null,
      facts.weakest.length ? `Competências a desenvolver: ${facts.weakest.join(', ')}` : null,
      `Formações concluídas no período: ${facts.trainingsCompleted}`,
    ].filter((l): l is string => Boolean(l));
    const out = await this.gateway.run<GuideOut>({
      user,
      feature: PERFORMANCE_FEATURE,
      purpose: 'Preparar pontos e perguntas para uma conversa de desempenho',
      promptKey: PERFORMANCE_GUIDE_PROMPT_KEY,
      vars: { factos: wrapUntrusted('factos', lines.join('\n')) },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['performance_facts'],
      knownNames: [subject.fullName],
      schema: GUIDE_SCHEMA,
      maxTokens: 1500,
      temperature: 0.4,
    });
    if (!aiFailed(out)) {
      aiAvailable = true;
      requestLogId = out.requestLogId || undefined;
      confidence = out.data.confidence;
      const d = out.data;
      const language = (Array.isArray(d.language) ? d.language : [])
        .filter(l => typeof l?.avoid === 'string' && typeof l?.prefer === 'string')
        .slice(0, 5)
        .map(l => ({ avoid: l.avoid.slice(0, 200), prefer: l.prefer.slice(0, 250) }));
      guide = {
        opening: String(d.opening ?? '').slice(0, 400) || guide.opening,
        discussionPoints: clean(d.discussionPoints, 8, 300).length
          ? clean(d.discussionPoints, 8, 300)
          : guide.discussionPoints,
        questions: clean(d.questions, 8, 250).length ? clean(d.questions, 8, 250) : guide.questions,
        language: language.length ? language : guide.language,
        followUp: clean(d.followUp, 5, 250).length ? clean(d.followUp, 5, 250) : guide.followUp,
      };
    }
    const payload = {
      generatedAt: new Date().toISOString(),
      subjectId: subject.id,
      subjectName: subject.fullName,
      cycle: { id: cycle.id, name: cycle.name },
      aiAvailable,
      facts: {
        score: facts.score === null ? null : round(facts.score),
        previousScore: facts.previousScore === null ? null : round(facts.previousScore),
        goals: facts.goals,
        strongest: facts.strongest,
        weakest: facts.weakest,
        trainingsCompleted: facts.trainingsCompleted,
      },
      ...guide,
    };
    const row = await this.suggestions.create({
      feature: PERFORMANCE_FEATURE,
      kind: PERFORMANCE_KIND_GUIDE,
      title: `Guia de conversa: ${subject.fullName}`,
      payload: payload,
      rationale: aiAvailable
        ? 'Sugestões geradas por IA a partir de factos do ciclo (objectivos, evolução, competências). É um apoio à conversa: não contém nem altera notas.'
        : 'Sugestões geradas por regras a partir dos factos do ciclo. A IA não esteve disponível.',
      confidence,
      dataCategories: ['performance_facts'],
      limitations: PERFORMANCE_DISCLAIMER,
      createdById: user.id,
      targetType: 'performance_conversation_guide',
      targetId: `${subject.id}:${cycle.id}`,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'CONVERSATION_GUIDE', AUDIT_ENTITY, row.id, {
      subjectId: subject.id,
      cycleId: cycle.id,
      aiAvailable,
    });
    return { ok: true as const, suggestionId: row.id, payload, disclaimer: PERFORMANCE_DISCLAIMER };
  }

  private async personFacts(
    subjectId: number,
    cycle: { id: number; name: string; startDate: Date; endDate: Date; scoreScale: number },
  ) {
    const prevCycle = await this.prisma.performanceCycle.findFirst({
      where: { startDate: { lt: cycle.startDate }, status: { not: CycleStatus.PLANNED } },
      orderBy: { startDate: 'desc' },
      select: { id: true, scoreScale: true },
    });
    const formalOf = async (cycleId: number, scale: number): Promise<number | null> => {
      const rows = await this.prisma.performanceReview.findMany({
        where: {
          userId: subjectId,
          cycleId,
          type: 'MANAGER',
          status: { in: COUNTED_STATUS },
          score: { not: null },
        },
        select: { score: true },
      });
      return rows.length ? mean(rows.map(r => normalizeScore(r.score, scale))) : null;
    };
    const [score, previousScore, goals, evals, trainings] = await Promise.all([
      formalOf(cycle.id, cycle.scoreScale),
      prevCycle ? formalOf(prevCycle.id, prevCycle.scoreScale) : Promise.resolve(null),
      this.prisma.performanceGoal.findMany({
        where: { userId: subjectId, cycleId: cycle.id },
        take: 10,
        select: { title: true, status: true, progress: true },
      }),
      this.prisma.competencyEvaluation.findMany({
        where: {
          review: {
            userId: subjectId,
            cycleId: cycle.id,
            type: 'MANAGER',
            status: { in: COUNTED_STATUS },
          },
        },
        select: { competencyId: true, evaluatedLevel: true },
      }),
      this.prisma.enrollment.count({
        where: {
          userId: subjectId,
          status: EnrollmentStatus.COMPLETED,
          completedAt: { gte: cycle.startDate, lte: cycle.endDate },
        },
      }),
    ]);
    const comps = evals.length
      ? await this.prisma.competency.findMany({
          where: { id: { in: evals.map(e => e.competencyId) } },
          select: { id: true, name: true, scaleMin: true, scaleMax: true },
        })
      : [];
    const byId = new Map(comps.map(c => [c.id, c]));
    const ranked = evals
      .map(e => {
        const c = byId.get(e.competencyId);
        if (!c) return null;
        const span = Math.max(1, c.scaleMax - c.scaleMin);
        return { name: c.name, level: (e.evaluatedLevel - c.scaleMin) / span };
      })
      .filter((x): x is { name: string; level: number } => x !== null)
      .sort((a, b) => b.level - a.level);
    return {
      cycleName: cycle.name,
      score,
      previousScore,
      goals: goals.map(g => ({ title: g.title, status: g.status, progress: g.progress })),
      strongest: ranked.slice(0, 2).map(r => r.name),
      weakest: ranked.length > 2 ? ranked.slice(-2).map(r => r.name) : [],
      trainingsCompleted: trainings,
    };
  }
}
