// src/ai-hr/career-recommendations/career-recommendations.service.ts
// 16.11 AI Career Recommendations. Autosserviço com opt-in: as lacunas, prontidão e prazos são
// calculados pelo servidor a partir do módulo Carreira (determinístico e explicável); a IA só
// redige o plano de acção por cima desses números e tudo o que devolve é validado contra os
// dados reais (funções, competências, cursos). Sem IA há modo degradado com acções simples.
// A chefia só vê o que o colaborador partilha; nada passa ao PDI sem decisão humana.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ActionType,
  AiDataClass,
  AiSuggestion,
  AiSuggestionStatus,
  CareerPlanStatus,
  CourseStatus,
  CourseVisibility,
  PlanStatus,
  Prisma,
  PromotionStatus,
  RecruitmentVacancyStatus,
  RecruitmentVacancyVisibility,
} from '@prisma/client';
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
import {
  CAREER_ACTION_TYPES,
  CAREER_DISCLAIMER,
  CAREER_FEATURE,
  CAREER_GUIDE_PROMPT_KEY,
  CAREER_GUIDE_PROMPT_SEED,
  CAREER_LIMITS,
  CAREER_PLAN_PROMPT_KEY,
  CAREER_PLAN_PROMPT_SEED,
} from './career-recommendations.constants';
import {
  AddToPdiDto,
  CareerGuideDto,
  CareerSimulationDto,
  GenerateCareerDto,
  UpdateCareerPreferencesDto,
} from './career-recommendations.dto';
import {
  RoleRequirement,
  SkillGap,
  SkillLevel,
  VacancyMatch,
  computeGaps,
  computeReadiness,
  estimateMonths,
  extractSkillNames,
  matchVacancy,
  monthsBetween,
} from './career-logic';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const KIND = 'career_paths';
const OPEN_PLAN_STATUSES: PlanStatus[] = [
  PlanStatus.DRAFT,
  PlanStatus.ACTIVE,
  PlanStatus.PAUSED,
  PlanStatus.AT_RISK,
  PlanStatus.OVERDUE,
];

export type CareerPathKind = 'PLAN_TARGET' | 'PROGRESSION' | 'PATH_NEXT' | 'LATERAL';

export interface CareerAction {
  type: ActionType;
  title: string;
  why: string;
  skillId?: number;
  courseId?: number;
  courseTitle?: string;
  months?: number;
}

export interface CareerPathOut {
  roleId: number;
  roleName: string;
  kind: CareerPathKind;
  readiness: number | null;
  estimatedMonths: number;
  minMonthsInRole: number | null;
  /** Requer aprovações formais (chefia/RH/comité) segundo a regra de progressão, se existir. */
  approvals: string[];
  summary: string;
  gaps: SkillGap[];
  actions: CareerAction[];
}

export interface CareerPayload {
  generatedAt: string;
  aiAvailable: boolean;
  currentRole: { id: number; name: string } | null;
  monthsInRole: number;
  paths: CareerPathOut[];
}

interface PlanOut {
  paths: { roleId: number; summary: string; actions: RawAction[] }[];
  confidence: number;
}
interface RawAction {
  type: string;
  title: string;
  why: string;
  skillId?: number;
  courseRef?: number;
  months?: number;
}
interface GuideOut {
  opening: string;
  questions: string[];
  talkingPoints: string[];
  nextSteps: string[];
}

const PLAN_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    paths: {
      type: 'array',
      maxItems: 5,
      items: {
        type: 'object',
        props: {
          roleId: { type: 'number', min: 1 },
          summary: { type: 'string', maxLength: 600 },
          actions: {
            type: 'array',
            maxItems: 10,
            items: {
              type: 'object',
              props: {
                type: { type: 'string', maxLength: 30 },
                title: { type: 'string', maxLength: 200 },
                why: { type: 'string', maxLength: 400 },
                skillId: { type: 'number', min: 1 },
                courseRef: { type: 'number', min: 1, max: 50 },
                months: { type: 'number', min: 1, max: 36 },
              },
              optional: ['skillId', 'courseRef', 'months'],
            },
          },
        },
      },
    },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

const GUIDE_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    opening: { type: 'string', maxLength: 600 },
    questions: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 300 } },
    talkingPoints: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 300 } },
    nextSteps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
  },
};

interface Candidate {
  roleId: number;
  name: string;
  kind: CareerPathKind;
  minMonths: number | null;
  approvals: string[];
}

interface CareerContext {
  fullName: string;
  currentRole: { id: number; name: string } | null;
  monthsInRole: number;
  skills: SkillLevel[];
  candidates: Candidate[];
}

interface CatalogCourse {
  id: number;
  title: string;
  category: string | null;
}

export type CareerGenerateResult =
  | {
      ok: true;
      insufficientData: false;
      suggestionId: string;
      reused: boolean;
      aiAvailable: boolean;
      payload: CareerPayload;
      disclaimer: string;
    }
  | { ok: true; insufficientData: true; reason: string; disclaimer: string }
  | { ok: false; status: AiRunFailure | 'BLOCKED'; message: string };

/** Valida a saída da IA contra os dados reais: nada inventado chega ao utilizador. */
export function sanitizeActions(
  raw: readonly RawAction[],
  gaps: readonly SkillGap[],
  catalog: readonly CatalogCourse[],
): CareerAction[] {
  const gapIds = new Set(gaps.map(g => g.skillId));
  const out: CareerAction[] = [];
  for (const a of raw) {
    if (!CAREER_ACTION_TYPES.includes(a.type as ActionType)) continue;
    const title = String(a.title ?? '')
      .trim()
      .slice(0, 120);
    if (!title) continue;
    const course = a.courseRef ? catalog[a.courseRef - 1] : undefined;
    out.push({
      type: a.type as ActionType,
      title,
      why: String(a.why ?? '')
        .trim()
        .slice(0, 300),
      skillId: a.skillId && gapIds.has(a.skillId) ? a.skillId : undefined,
      courseId: course && a.type === ActionType.COURSE ? course.id : undefined,
      courseTitle: course && a.type === ActionType.COURSE ? course.title : undefined,
      months: a.months ? Math.min(36, Math.max(1, Math.round(a.months))) : undefined,
    });
    if (out.length >= CAREER_LIMITS.maxActionsPerTarget) break;
  }
  return out;
}

/** Modo degradado: acções simples e seguras a partir das lacunas e do catálogo. */
export function fallbackActions(
  gaps: readonly SkillGap[],
  catalog: readonly CatalogCourse[],
): CareerAction[] {
  const out: CareerAction[] = [];
  for (const g of gaps.slice(0, 3)) {
    const course = catalog.find(c => c.title.toLowerCase().includes(g.name.toLowerCase()));
    if (course) {
      out.push({
        type: ActionType.COURSE,
        title: course.title,
        why: `Ajuda a subir «${g.name}» do nível ${g.current} para ${g.required}.`,
        skillId: g.skillId,
        courseId: course.id,
        courseTitle: course.title,
        months: g.gap * 2,
      });
    } else {
      out.push({
        type: ActionType.MENTORING,
        title: `Mentoria em ${g.name}`,
        why: `Acompanhamento para subir «${g.name}» do nível ${g.current} para ${g.required}.`,
        skillId: g.skillId,
        months: g.gap * 3,
      });
    }
  }
  return out;
}

@Injectable()
export class CareerRecommendationsService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly audit: AuditService,
  ) {}

  private assertCanUse(user: CurrentUserData): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException('O perfil de auditoria não pode usar as recomendações.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, CAREER_PLAN_PROMPT_SEED);
    await this.prompts.ensureDefault(tenantId, CAREER_GUIDE_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  // ── Preferências (opt-in e partilha) ──────────────────────────────────────
  async getPreferences(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const p = await this.prisma.aiCareerPreference.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.id } },
    });
    return {
      optedIn: p?.optedIn ?? false,
      optedInAt: p?.optedInAt ?? null,
      shareWithManager: p?.optedIn ? (p?.shareWithManager ?? false) : false,
      sharedAt: p?.sharedAt ?? null,
    };
  }

  async updatePreferences(user: CurrentUserData, dto: UpdateCareerPreferencesDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.getPreferences(user);
    const optedIn = dto.optedIn ?? cur.optedIn;
    // Sair do programa retira também a partilha.
    const share = optedIn ? (dto.shareWithManager ?? cur.shareWithManager) : false;
    const now = new Date();
    const data = {
      optedIn,
      optedInAt: optedIn && !cur.optedIn ? now : undefined,
      shareWithManager: share,
      sharedAt: share && !cur.shareWithManager ? now : share ? undefined : null,
    };
    await this.prisma.aiCareerPreference.upsert({
      where: { tenantId_userId: { tenantId, userId: user.id } },
      update: data,
      create: { tenantId, userId: user.id, ...data, optedInAt: optedIn ? now : null },
    });
    await this.audit.logEntity(user.id, 'PREFERENCES_UPDATE', AI_AUDIT.CAREER, String(user.id), {
      optedIn,
      shareWithManager: share,
    });
    return this.getPreferences(user);
  }

  private async assertOptedIn(user: CurrentUserData): Promise<string> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const pref = await this.getPreferences(user);
    if (!pref.optedIn) {
      throw new ForbiddenException(
        'Ative primeiro as recomendações de carreira por IA nas suas preferências.',
      );
    }
    return tenantId;
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat, pref] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(CAREER_FEATURE, tenantId),
      this.getPreferences(user),
    ]);
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: (user.role?.name ?? '') !== Role.AUDITOR,
      disclaimer: CAREER_DISCLAIMER,
      preferences: pref,
      kpis: await this.kpis(user, tenantId, s.minGroupSize),
    };
  }

  // ── Contexto de carreira (só dados do próprio) ─────────────────────────────
  private async loadContext(userId: number): Promise<CareerContext> {
    const [me, plan, skillRows, executed] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
        select: { fullName: true, hireDate: true },
      }),
      this.prisma.userCareerPlan.findFirst({
        where: { userId, status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] } },
        orderBy: { updatedAt: 'desc' },
        include: {
          currentRole: true,
          targetRole: true,
          careerPath: {
            include: { steps: { orderBy: { order: 'asc' }, include: { role: true } } },
          },
        },
      }),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId },
        include: { skill: { select: { name: true } } },
      }),
      this.prisma.promotionRequest.findFirst({
        where: { userId, status: PromotionStatus.EXECUTED },
        orderBy: { effectiveDate: 'desc' },
        select: { effectiveDate: true },
      }),
    ]);
    const since = executed?.effectiveDate ?? me?.hireDate ?? null;
    const skills: SkillLevel[] = skillRows.map(r => ({
      skillId: r.skillId,
      name: r.skill.name,
      current: r.currentLevel,
    }));
    const currentRole = plan?.currentRole
      ? { id: plan.currentRole.id, name: plan.currentRole.name }
      : null;
    const candidates = new Map<number, Candidate>();
    const add = (c: Candidate) => {
      if (c.roleId !== currentRole?.id && !candidates.has(c.roleId)) candidates.set(c.roleId, c);
    };
    if (plan?.targetRole) {
      add({
        roleId: plan.targetRole.id,
        name: plan.targetRole.name,
        kind: 'PLAN_TARGET',
        minMonths: null,
        approvals: [],
      });
    }
    if (currentRole) {
      const rules = await this.prisma.progressionRule.findMany({
        where: { fromRoleId: currentRole.id, active: true },
        include: { toRole: true },
      });
      for (const r of rules) {
        add({
          roleId: r.toRoleId,
          name: r.toRole.name,
          kind: 'PROGRESSION',
          minMonths: r.minMonthsInRole ?? null,
          approvals: [
            r.requiresManagerApproval ? 'chefia' : '',
            r.requiresHrApproval ? 'RH' : '',
            r.requiresCommitteeApproval ? 'comité' : '',
          ].filter(Boolean),
        });
      }
      const steps = plan?.careerPath?.steps ?? [];
      const here = steps.find(s => s.roleId === currentRole.id);
      if (here) {
        for (const s of steps.filter(x => x.order > here.order).slice(0, 2)) {
          add({
            roleId: s.roleId,
            name: s.role.name,
            kind: s.isLateralMove ? 'LATERAL' : 'PATH_NEXT',
            minMonths: s.minMonthsRequired ?? null,
            approvals: [],
          });
        }
      }
    }
    return {
      fullName: me?.fullName ?? '',
      currentRole,
      monthsInRole: since ? monthsBetween(since) : 0,
      skills,
      candidates: [...candidates.values()],
    };
  }

  private async loadRequirements(roleIds: number[]): Promise<Map<number, RoleRequirement[]>> {
    const rows = roleIds.length
      ? await this.prisma.roleSkillRequirement.findMany({
          where: { careerRoleId: { in: roleIds }, skill: { active: true } },
          include: { skill: { select: { name: true } } },
        })
      : [];
    const out = new Map<number, RoleRequirement[]>();
    for (const r of rows) {
      if (r.careerRoleId === null) continue;
      const list = out.get(r.careerRoleId) ?? [];
      list.push({
        skillId: r.skillId,
        name: r.skill.name,
        requiredLevel: r.requiredLevel,
        mandatory: r.mandatory,
        weight: r.weight,
      });
      out.set(r.careerRoleId, list);
    }
    return out;
  }

  private async courseCatalog(gapNames: string[]): Promise<CatalogCourse[]> {
    if (gapNames.length === 0) return [];
    return this.prisma.course.findMany({
      where: {
        status: CourseStatus.PUBLISHED,
        deletedAt: null,
        visibility: { in: [CourseVisibility.PUBLIC, CourseVisibility.EMPLOYEES_ONLY] },
        OR: gapNames.flatMap(n => [
          { title: { contains: n, mode: 'insensitive' as const } },
          { category: { contains: n, mode: 'insensitive' as const } },
        ]),
      },
      select: { id: true, title: true, category: true },
      take: CAREER_LIMITS.maxCourses,
      orderBy: { id: 'asc' },
    });
  }

  private async buildPaths(ctx: CareerContext) {
    const reqs = await this.loadRequirements(ctx.candidates.map(c => c.roleId));
    const scored = ctx.candidates.map(c => {
      const r = reqs.get(c.roleId) ?? [];
      const gaps = computeGaps(r, ctx.skills).slice(0, CAREER_LIMITS.maxGapsPerTarget);
      return {
        c,
        gaps,
        readiness: computeReadiness(r, ctx.skills),
        months: estimateMonths({
          gaps,
          monthsInRole: ctx.monthsInRole,
          minMonthsInRole: c.minMonths,
        }),
      };
    });
    // Objectivo declarado no plano primeiro; depois por prontidão (mais próximo → mais realista).
    scored.sort(
      (a, b) =>
        Number(b.c.kind === 'PLAN_TARGET') - Number(a.c.kind === 'PLAN_TARGET') ||
        (b.readiness ?? -1) - (a.readiness ?? -1),
    );
    return scored.slice(0, CAREER_LIMITS.maxTargets);
  }

  // ── Gerar recomendações ────────────────────────────────────────────────────
  async generate(user: CurrentUserData, dto: GenerateCareerDto): Promise<CareerGenerateResult> {
    const tenantId = await this.assertOptedIn(user);
    await this.ensurePrompts(tenantId);
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(CAREER_FEATURE, tenantId),
    ]);
    if (s.killSwitch || !feat.enabled) {
      return {
        ok: false,
        status: 'BLOCKED',
        message: s.killSwitch
          ? 'A IA está desactivada pelo administrador.'
          : 'Esta funcionalidade de IA não está activa.',
      };
    }

    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: CAREER_FEATURE,
          kind: KIND,
          createdById: user.id,
          status: { in: [AiSuggestionStatus.PROPOSED, AiSuggestionStatus.ACCEPTED] },
          createdAt: { gt: new Date(Date.now() - CAREER_LIMITS.reuseHours * 3_600_000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        const payload = recent.payload as unknown as CareerPayload;
        return {
          ok: true,
          insufficientData: false,
          suggestionId: recent.id,
          reused: true,
          aiAvailable: payload.aiAvailable,
          payload,
          disclaimer: CAREER_DISCLAIMER,
        };
      }
    }

    const ctx = await this.loadContext(user.id);
    if (!ctx.currentRole) {
      return {
        ok: true,
        insufficientData: true,
        reason:
          'Ainda não tem uma função actual no seu plano de carreira. Peça à sua chefia ou ao RH para a definir e volte a tentar.',
        disclaimer: CAREER_DISCLAIMER,
      };
    }
    const top = await this.buildPaths(ctx);
    if (top.length === 0) {
      return {
        ok: true,
        insufficientData: true,
        reason:
          'Não há funções-alvo definidas a partir da sua função actual (regras de progressão ou percurso de carreira).',
        disclaimer: CAREER_DISCLAIMER,
      };
    }

    const allGaps = top.flatMap(t => t.gaps);
    const catalog = await this.courseCatalog([...new Set(allGaps.map(g => g.name))]);
    const paths: CareerPathOut[] = top.map((t): CareerPathOut => ({
      roleId: t.c.roleId,
      roleName: t.c.name,
      kind: t.c.kind,
      readiness: t.readiness,
      estimatedMonths: t.months,
      minMonthsInRole: t.c.minMonths,
      approvals: t.c.approvals,
      summary: '',
      gaps: t.gaps,
      actions: [],
    }));

    // IA: redige o plano de acção. Sem IA, modo degradado.
    let aiAvailable = false;
    let confidence = 0.4;
    let requestLogId: string | undefined;
    const out = await this.gateway.run<PlanOut>({
      user,
      feature: CAREER_FEATURE,
      purpose: 'Sugerir plano de acção de carreira a partir de lacunas já calculadas',
      promptKey: CAREER_PLAN_PROMPT_KEY,
      vars: {
        situacao: this.describeSituation(ctx),
        alvos: top
          .map(
            t =>
              `roleId=${t.c.roleId} | ${t.c.name} | ${t.c.kind} | prontidão ${t.readiness ?? 'n/d'}% | prazo ~${t.months} meses\n` +
              (t.gaps.length
                ? t.gaps
                    .map(
                      g =>
                        `  skillId=${g.skillId} ${g.name}: ${g.current}→${g.required}${g.mandatory ? ' (obrigatória)' : ''}`,
                    )
                    .join('\n')
                : '  sem lacunas registadas'),
          )
          .join('\n'),
        cursos: catalog.length
          ? catalog
              .map((c, i) => `[${i + 1}] ${c.title}${c.category ? ` (${c.category})` : ''}`)
              .join('\n')
          : 'sem cursos no catálogo para estas lacunas',
      },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['skills', 'career_roles', 'tenure_months', 'course_catalog'],
      knownNames: ctx.fullName ? [ctx.fullName] : [],
      schema: PLAN_SCHEMA,
      maxTokens: 1400,
      temperature: 0.3,
    });
    if (!aiFailed(out)) {
      aiAvailable = true;
      confidence = out.data.confidence;
      requestLogId = out.requestLogId || undefined;
      for (const p of out.data.paths) {
        const target = paths.find(x => x.roleId === p.roleId);
        if (!target) continue;
        target.summary = String(p.summary ?? '')
          .trim()
          .slice(0, 400);
        target.actions = sanitizeActions(p.actions, target.gaps, catalog);
      }
    }
    for (const p of paths) {
      if (p.actions.length === 0) p.actions = fallbackActions(p.gaps, catalog);
      if (!p.summary) {
        p.summary = p.gaps.length
          ? `Para chegar a «${p.roleName}» faltam ${p.gaps.length} competência(s) a desenvolver.`
          : `Não há lacunas de competências registadas para «${p.roleName}».`;
      }
    }

    const payload: CareerPayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable,
      currentRole: ctx.currentRole,
      monthsInRole: ctx.monthsInRole,
      paths,
    };
    const row = await this.suggestions.create({
      feature: CAREER_FEATURE,
      kind: KIND,
      title: `Percursos de carreira a partir de «${ctx.currentRole.name}»`,
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale: aiAvailable
        ? 'Lacunas, prontidão e prazos calculados a partir do módulo Carreira; plano de acção redigido por IA e validado contra os dados reais.'
        : 'Lacunas, prontidão e prazos calculados a partir do módulo Carreira. A IA não esteve disponível: as acções são simples e geradas por regras.',
      confidence,
      dataCategories: ['skills', 'career_roles', 'tenure_months', 'course_catalog'],
      limitations: CAREER_DISCLAIMER,
      createdById: user.id,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'GENERATE', AI_AUDIT.CAREER, row.id, {
      targets: paths.length,
      aiAvailable,
    });
    return {
      ok: true,
      insufficientData: false,
      suggestionId: row.id,
      reused: false,
      aiAvailable,
      payload,
      disclaimer: CAREER_DISCLAIMER,
    };
  }

  private describeSituation(ctx: CareerContext): string {
    const skills = ctx.skills
      .slice(0, 30)
      .map(s => `${s.name} (nível ${s.current})`)
      .join('; ');
    return `Função actual: ${ctx.currentRole?.name ?? 'n/d'}\nTempo na função: ~${ctx.monthsInRole} meses\nCompetências: ${skills || 'nenhuma registada'}`;
  }

  // ── Última recomendação do próprio ─────────────────────────────────────────
  async latest(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: CAREER_FEATURE, kind: KIND, createdById: user.id },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null, disclaimer: CAREER_DISCLAIMER };
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        appliedPlanId: row.targetType === 'DEVELOPMENT_PLAN' ? Number(row.targetId) : null,
        payload: row.payload as unknown as CareerPayload,
      },
      disclaimer: CAREER_DISCLAIMER,
    };
  }

  // ── Simulação «e se…» (determinística, sem IA) ─────────────────────────────
  async simulate(user: CurrentUserData, dto: CareerSimulationDto) {
    await this.assertOptedIn(user);
    const role = await this.prisma.careerRole.findFirst({
      where: { id: dto.targetRoleId, active: true },
      select: { id: true, name: true },
    });
    if (!role) throw new NotFoundException('Função não encontrada.');
    const ctx = await this.loadContext(user.id);
    const reqs = (await this.loadRequirements([role.id])).get(role.id) ?? [];
    const rule = ctx.currentRole
      ? await this.prisma.progressionRule.findFirst({
          where: { fromRoleId: ctx.currentRole.id, toRoleId: role.id, active: true },
        })
      : null;
    const gaps = computeGaps(reqs, ctx.skills);
    const minMonths = rule?.minMonthsInRole ?? null;
    return {
      role,
      currentRole: ctx.currentRole,
      directProgression: Boolean(rule),
      readiness: computeReadiness(reqs, ctx.skills),
      gaps,
      monthsInRole: ctx.monthsInRole,
      minMonthsInRole: minMonths,
      estimatedMonths: estimateMonths({
        gaps,
        monthsInRole: ctx.monthsInRole,
        minMonthsInRole: minMonths,
      }),
      approvals: rule
        ? [
            rule.requiresManagerApproval ? 'chefia' : '',
            rule.requiresHrApproval ? 'RH' : '',
            rule.requiresCommitteeApproval ? 'comité' : '',
          ].filter(Boolean)
        : [],
      disclaimer: CAREER_DISCLAIMER,
    };
  }

  // ── Oportunidades internas (visibilidade INTERNAL + opt-in) ────────────────
  async opportunities(user: CurrentUserData) {
    const tenantId = await this.assertOptedIn(user);
    const ctx = await this.loadContext(user.id);
    const now = new Date();
    const vacancies = await this.prisma.vacancy.findMany({
      where: {
        tenantId,
        status: RecruitmentVacancyStatus.PUBLISHED,
        visibility: RecruitmentVacancyVisibility.INTERNAL,
        OR: [{ closingDate: null }, { closingDate: { gt: now } }],
      },
      select: {
        id: true,
        title: true,
        location: true,
        closingDate: true,
        technicalSkills: true,
        behavioralSkills: true,
        mandatoryRequirements: true,
      },
      orderBy: { publishedAt: 'desc' },
      take: 100,
    });
    const ranked: {
      id: string;
      title: string;
      location: string | null;
      closingDate: Date | null;
      match: VacancyMatch;
    }[] = [];
    for (const v of vacancies) {
      const wanted = [
        ...extractSkillNames(v.technicalSkills),
        ...extractSkillNames(v.mandatoryRequirements),
      ];
      const match = matchVacancy(wanted, ctx.skills);
      if (match.score >= CAREER_LIMITS.minOpportunityScore) {
        ranked.push({
          id: v.id,
          title: v.title,
          location: v.location,
          closingDate: v.closingDate,
          match,
        });
      }
    }
    ranked.sort((a, b) => b.match.score - a.match.score);
    return {
      items: ranked.slice(0, CAREER_LIMITS.maxOpportunities),
      note: 'Correspondência por competências em comum. Candidatar-se é sempre uma decisão sua.',
      disclaimer: CAREER_DISCLAIMER,
    };
  }

  // ── Partilha com a chefia directa ──────────────────────────────────────────
  private async assertDirectManagerOfShared(user: CurrentUserData, employeeId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const [emp, pref] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: employeeId },
        select: { id: true, managerId: true, fullName: true },
      }),
      this.prisma.aiCareerPreference.findUnique({
        where: { tenantId_userId: { tenantId, userId: employeeId } },
      }),
    ]);
    // Mesma resposta para «não existe», «não é da equipa» e «não partilhou»: sem enumeração.
    if (!emp || emp.managerId !== user.id || !pref?.optedIn || !pref.shareWithManager) {
      throw new NotFoundException('Não há recomendação partilhada por este colaborador.');
    }
    return { tenantId, emp };
  }

  async sharedByEmployee(user: CurrentUserData, employeeId: number) {
    this.assertCanUse(user);
    const { tenantId } = await this.assertDirectManagerOfShared(user, employeeId);
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: CAREER_FEATURE, kind: KIND, createdById: employeeId },
      orderBy: { createdAt: 'desc' },
    });
    await this.audit.logEntity(user.id, 'VIEW_SHARED', AI_AUDIT.CAREER, String(employeeId), {});
    return {
      suggestion: row
        ? {
            id: row.id,
            status: row.status,
            createdAt: row.createdAt,
            payload: row.payload as unknown as CareerPayload,
          }
        : null,
      disclaimer: CAREER_DISCLAIMER,
    };
  }

  /** Colaboradores da equipa directa que partilharam (sem dados da recomendação). */
  async sharedTeam(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const team = await this.prisma.user.findMany({
      where: { managerId: user.id },
      select: { id: true, fullName: true },
    });
    if (team.length === 0) return { items: [] };
    const prefs = await this.prisma.aiCareerPreference.findMany({
      where: {
        tenantId,
        userId: { in: team.map(t => t.id) },
        optedIn: true,
        shareWithManager: true,
      },
      select: { userId: true, sharedAt: true },
    });
    const by = new Map(team.map(t => [t.id, t.fullName]));
    return {
      items: prefs.map(p => ({
        userId: p.userId,
        fullName: by.get(p.userId) ?? '',
        sharedAt: p.sharedAt,
      })),
    };
  }

  // ── Apoio à conversa de carreira ───────────────────────────────────────────
  async guide(user: CurrentUserData, dto: CareerGuideDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    let ownerId = user.id;
    let knownName = '';
    if (dto.audience === 'MANAGER') {
      if (!dto.employeeId) throw new BadRequestException('Indique o colaborador.');
      const { emp } = await this.assertDirectManagerOfShared(user, dto.employeeId);
      ownerId = emp.id;
      knownName = emp.fullName;
    } else {
      await this.assertOptedIn(user);
    }
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: CAREER_FEATURE, kind: KIND, createdById: ownerId },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) {
      throw new BadRequestException('Gere primeiro as recomendações de carreira.');
    }
    const p = row.payload as unknown as CareerPayload;
    const resumo = [
      `Função actual: ${p.currentRole?.name ?? 'n/d'}`,
      ...p.paths.map(
        x =>
          `Função-alvo ${x.roleName}: prontidão ${x.readiness ?? 'n/d'}%, prazo ~${x.estimatedMonths} meses; lacunas: ${x.gaps.map(g => `${g.name} ${g.current}→${g.required}`).join(', ') || 'nenhuma'}; acções: ${x.actions.map(a => a.title).join(' | ')}`,
      ),
    ].join('\n');
    const out = await this.gateway.run<GuideOut>({
      user,
      feature: CAREER_FEATURE,
      purpose: 'Preparar a conversa de carreira',
      promptKey: CAREER_GUIDE_PROMPT_KEY,
      vars: {
        perspetiva: dto.audience === 'MANAGER' ? 'chefia' : 'colaborador',
        resumo,
      },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['skills', 'career_roles'],
      knownNames: knownName ? [knownName] : [],
      schema: GUIDE_SCHEMA,
      maxTokens: 900,
      temperature: 0.4,
      cache: true,
    });
    if (aiFailed(out)) return { ok: false as const, status: out.status, message: out.message };
    await this.audit.logEntity(user.id, 'GUIDE', AI_AUDIT.CAREER, row.id, {
      audience: dto.audience,
    });
    return { ok: true as const, guide: out.data, disclaimer: CAREER_DISCLAIMER };
  }

  // ── Passar ao PDI (decisão humana) ─────────────────────────────────────────
  async addToPdi(user: CurrentUserData, suggestionId: string, dto: AddToPdiDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id: suggestionId, tenantId, feature: CAREER_FEATURE, kind: KIND },
    });
    const ownerId = row?.createdById ?? null;
    if (!row || ownerId === null) throw new NotFoundException('Recomendação não encontrada.');
    const isOwner = ownerId === user.id;
    if (!isOwner) await this.assertDirectManagerOfShared(user, ownerId);
    if (row.status === AiSuggestionStatus.REJECTED || row.status === AiSuggestionStatus.EXPIRED) {
      throw new BadRequestException('Esta recomendação já não está disponível.');
    }

    const plan = dto.planId
      ? await this.prisma.developmentPlan.findFirst({
          where: {
            id: dto.planId,
            userId: ownerId,
            isTemplate: false,
            status: { in: OPEN_PLAN_STATUSES },
          },
        })
      : await this.prisma.developmentPlan.findFirst({
          where: { userId: ownerId, isTemplate: false, status: { in: OPEN_PLAN_STATUSES } },
          orderBy: { updatedAt: 'desc' },
        });
    if (!plan) {
      throw new BadRequestException('Não existe um PDI em aberto. Crie um primeiro.');
    }

    const payload = row.payload as unknown as CareerPayload;
    const selected = payload.paths
      .filter(p => dto.roleIds.includes(p.roleId))
      .flatMap(p => p.actions.map(a => ({ a, roleName: p.roleName })));
    const picked = dto.actionIndexes
      ? selected.filter((_, i) => dto.actionIndexes?.includes(i))
      : selected;
    if (picked.length === 0) throw new BadRequestException('Nenhuma acção seleccionada.');

    const existing = await this.prisma.developmentPlanAction.findMany({
      where: { planId: plan.id },
      select: { title: true, seq: true },
    });
    const have = new Set(existing.map(e => e.title.trim().toLowerCase()));
    let seq = existing.reduce((m, e) => Math.max(m, e.seq), 0);
    const toCreate: Prisma.DevelopmentPlanActionCreateManyInput[] = [];
    let skipped = 0;
    for (const { a, roleName } of picked) {
      const key = a.title.trim().toLowerCase();
      if (have.has(key)) {
        skipped++;
        continue;
      }
      have.add(key);
      seq += 1;
      toCreate.push({
        planId: plan.id,
        title: a.title,
        description: `${a.why} (Sugestão de carreira para «${roleName}»)`.slice(0, 600),
        type: a.type,
        courseId: a.courseId,
        dueDate: a.months ? new Date(Date.now() + a.months * 30 * 86_400_000) : undefined,
        seq,
      });
    }
    if (toCreate.length) {
      await this.prisma.developmentPlanAction.createMany({ data: toCreate });
    }
    if (row.status === AiSuggestionStatus.PROPOSED && isOwner) {
      await this.suggestions.accept(user, row.id, 'Acções adicionadas ao PDI');
    }
    await this.prisma.aiSuggestion.update({
      where: { id: row.id },
      data: { targetType: 'DEVELOPMENT_PLAN', targetId: String(plan.id) },
    });
    await this.audit.logEntity(user.id, 'ADD_TO_PDI', AI_AUDIT.CAREER, row.id, {
      planId: plan.id,
      added: toCreate.length,
      skipped,
      byManager: !isOwner,
    });
    return { planId: plan.id, added: toCreate.length, skipped };
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanUse(user);
    const row: AiSuggestion | null = await this.prisma.aiSuggestion.findFirst({
      where: { id, feature: CAREER_FEATURE, createdById: user.id },
    });
    if (!row) throw new NotFoundException('Recomendação não encontrada.');
    return this.suggestions.feedback(user, id, helpful, comment);
  }

  // ── KPIs (agregados; suprimidos abaixo do grupo mínimo) ────────────────────
  private async kpis(user: CurrentUserData, tenantId: string, minGroupSize: number) {
    const own = await this.prisma.aiSuggestion.count({
      where: { tenantId, feature: CAREER_FEATURE, createdById: user.id },
    });
    const base = { ownRecommendations: own };
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) return base;

    const people = await this.prisma.aiSuggestion.groupBy({
      by: ['createdById'],
      where: { tenantId, feature: CAREER_FEATURE, createdById: { not: null } },
    });
    const optedIn = await this.prisma.aiCareerPreference.count({
      where: { tenantId, optedIn: true },
    });
    if (people.length < minGroupSize) {
      return {
        ...base,
        suppressed: true,
        minGroupSize,
        optedIn: optedIn >= minGroupSize ? optedIn : null,
      };
    }
    const ids = people.map(p => p.createdById).filter((v): v is number => v !== null);
    const [pdi, moves, helpful, total] = await Promise.all([
      this.prisma.aiSuggestion.count({
        where: { tenantId, feature: CAREER_FEATURE, targetType: 'DEVELOPMENT_PLAN' },
      }),
      this.prisma.promotionRequest.count({
        where: {
          status: PromotionStatus.EXECUTED,
          userId: { in: ids.slice(0, 5000) },
          effectiveDate: { gt: new Date(Date.now() - 90 * 86_400_000) },
        },
      }),
      this.prisma.aiSuggestionFeedback.count({
        where: { helpful: true, suggestion: { tenantId, feature: CAREER_FEATURE } },
      }),
      this.prisma.aiSuggestionFeedback.count({
        where: { suggestion: { tenantId, feature: CAREER_FEATURE } },
      }),
    ]);
    return {
      ...base,
      suppressed: false,
      optedIn,
      employeesWithPath: ids.length,
      suggestionsAppliedToPdi: pdi,
      internalMovementsLast90d: moves,
      satisfactionPercent: total >= minGroupSize ? Math.round((helpful / total) * 100) : null,
    };
  }
}
