// src/ai-hr/learning-recommendations/learning-recommendations.service.ts
// 16.3 AI Learning Recommendations. Prioridade, lacunas, calendário e necessidades de equipa são
// calculados pelo servidor a partir dos módulos Carreira/Competências/Cursos/Eventos/Biblioteca
// (determinístico e explicável). A IA só redige a justificação e propõe a ordem dentro da mesma
// prioridade, e tudo o que devolve é validado contra o catálogo real. Formações obrigatórias vêm
// sempre das matrículas obrigatórias do módulo de formação — nunca da IA. Nunca inscreve ninguém.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AiDataClass,
  AiSuggestionStatus,
  CareerPlanStatus,
  CourseStatus,
  CourseVisibility,
  EnrollmentStatus,
  EventStatus,
  EventVisibility,
  Prisma,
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
  LEARNING_DISCLAIMER,
  LEARNING_FEATURE,
  LEARNING_KIND,
  LEARNING_LIMITS,
  LEARNING_PROMPT_KEY,
  LEARNING_PROMPT_SEED,
} from './learning-recommendations.constants';
import {
  GenerateLearningDto,
  HideLearningItemDto,
  TeamNeedsQueryDto,
} from './learning-recommendations.dto';
import {
  LEARNING_PLAN,
  LearningKind,
  LearningPriority,
  PRIORITY_RANK,
  TeamNeeds,
  Timeline,
  aggregateNeeds,
  buildTimeline,
  matchedSkills,
  rankItems,
} from './learning-logic';
import {
  RoleRequirement,
  SkillGap,
  SkillLevel,
  computeGaps,
} from '../career-recommendations/career-logic';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const ORG_WIDE_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR];
const OPEN_ENROLLMENT: EnrollmentStatus[] = [
  EnrollmentStatus.NOT_STARTED,
  EnrollmentStatus.IN_PROGRESS,
  EnrollmentStatus.OVERDUE,
  EnrollmentStatus.EXPIRED,
];

export type LearningReason = 'MANDATORY_PENDING' | 'ROLE_GAP' | 'TARGET_GAP';

export interface LearningItem {
  key: string;
  kind: LearningKind;
  refId: string;
  title: string;
  category: string | null;
  priority: LearningPriority;
  reason: LearningReason;
  skills: string[];
  hours: number | null;
  /** Prazo da formação obrigatória (matrícula) ou data do evento. */
  deadline: string | null;
  startAt: string | null;
  /** Já está matriculado (formações obrigatórias): a acção é continuar, não inscrever. */
  enrolled: boolean;
  why: string;
  score: number;
}

export interface LearningPayload {
  generatedAt: string;
  aiAvailable: boolean;
  currentRole: { id: number; name: string } | null;
  targetRole: { id: number; name: string } | null;
  gaps: SkillGap[];
  summary: string;
  items: LearningItem[];
  timeline: Timeline & { hoursPerWeek: number };
  /** Chaves ocultadas pelo próprio colaborador. */
  hidden: string[];
  /** Competências em falta sem curso publicado no catálogo (para o RH criar conteúdo). */
  missingThemes: string[];
}

interface PlanOut {
  summary: string;
  items: { ref: number; why: string }[];
  order: number[];
  confidence: number;
}

const PLAN_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 500 },
    items: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        props: {
          ref: { type: 'number', min: 1, max: 50 },
          why: { type: 'string', maxLength: 400 },
        },
      },
    },
    order: { type: 'array', maxItems: 20, items: { type: 'number', min: 1, max: 50 } },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

interface LearnerContext {
  fullName: string;
  currentRole: { id: number; name: string } | null;
  targetRole: { id: number; name: string } | null;
  skills: SkillLevel[];
  enrolledCourseIds: Set<number>;
  mandatory: {
    courseId: number;
    title: string;
    category: string | null;
    hours: number | null;
    deadline: Date | null;
    status: EnrollmentStatus;
  }[];
}

export type LearningGenerateResult =
  | {
      ok: true;
      insufficientData: false;
      suggestionId: string;
      reused: boolean;
      aiAvailable: boolean;
      payload: LearningPayload;
      disclaimer: string;
    }
  | { ok: true; insufficientData: true; reason: string; disclaimer: string }
  | { ok: false; status: AiRunFailure | 'BLOCKED'; message: string };

/** Justificação simples quando a IA não está disponível (ou não cobriu o item). */
export function fallbackWhy(
  reason: LearningReason,
  skills: readonly string[],
  roleName: string | null,
): string {
  const list = skills.slice(0, 3).join(', ');
  if (reason === 'MANDATORY_PENDING') {
    return 'Formação obrigatória em aberto; consta das regras do módulo de formação.';
  }
  if (reason === 'ROLE_GAP') {
    return list
      ? `Ajuda a fechar a lacuna em ${list}${roleName ? `, necessária para a função «${roleName}»` : ''}.`
      : 'Relacionada com as competências da sua função.';
  }
  return list
    ? `Ajuda a desenvolver ${list}, útil para o seu objectivo de carreira.`
    : 'Contribui para o seu desenvolvimento.';
}

/**
 * Valida a saída da IA contra os itens reais: devolve a justificação por chave e a ordem de
 * estudo. Refs inventadas são ignoradas; a prioridade nunca é alterada pela IA.
 */
export function applyAiPlan(
  items: readonly LearningItem[],
  plan: Pick<PlanOut, 'items' | 'order'>,
): { items: LearningItem[]; order: Map<string, number> } {
  const out = items.map(i => ({ ...i }));
  for (const w of plan.items) {
    const it = out[Math.round(w.ref) - 1];
    const why = String(w.why ?? '')
      .trim()
      .slice(0, 300);
    if (it && why) it.why = why;
  }
  const order = new Map<string, number>();
  for (const r of plan.order) {
    const it = out[Math.round(r) - 1];
    if (it && !order.has(it.key)) order.set(it.key, order.size);
  }
  return { items: out, order };
}

/** Prioridade manda; a IA só ordena dentro da mesma prioridade (e do mesmo prazo, por defeito). */
export function finalOrder(
  items: readonly LearningItem[],
  aiOrder: ReadonlyMap<string, number>,
): LearningItem[] {
  const base = rankItems(items);
  const pos = new Map(base.map((i, idx) => [i.key, idx]));
  return [...base].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
      (aiOrder.get(a.key) ?? 1e6) - (aiOrder.get(b.key) ?? 1e6) ||
      (pos.get(a.key) ?? 0) - (pos.get(b.key) ?? 0),
  );
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

@Injectable()
export class LearningRecommendationsService {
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
    await this.prompts.ensureDefault(tenantId, LEARNING_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(LEARNING_FEATURE, tenantId),
    ]);
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: (user.role?.name ?? '') !== Role.AUDITOR,
      disclaimer: LEARNING_DISCLAIMER,
      kpis: await this.kpis(user, tenantId, s.minGroupSize),
    };
  }

  // ── Contexto do colaborador (só dados do próprio) ──────────────────────────
  private async loadContext(userId: number): Promise<LearnerContext> {
    const [me, plan, skillRows, enrollments] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true } }),
      this.prisma.userCareerPlan.findFirst({
        where: { userId, status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] } },
        orderBy: { updatedAt: 'desc' },
        include: { currentRole: true, targetRole: true },
      }),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId },
        include: { skill: { select: { name: true } } },
      }),
      this.prisma.enrollment.findMany({
        where: { userId },
        select: {
          courseId: true,
          mandatory: true,
          status: true,
          deadline: true,
          course: {
            select: { title: true, category: true, workloadHours: true, deletedAt: true },
          },
        },
      }),
    ]);
    return {
      fullName: me?.fullName ?? '',
      currentRole: plan?.currentRole
        ? { id: plan.currentRole.id, name: plan.currentRole.name }
        : null,
      targetRole: plan?.targetRole ? { id: plan.targetRole.id, name: plan.targetRole.name } : null,
      skills: skillRows.map(r => ({
        skillId: r.skillId,
        name: r.skill.name,
        current: r.currentLevel,
      })),
      enrolledCourseIds: new Set(enrollments.map(e => e.courseId)),
      mandatory: enrollments
        .filter(e => e.mandatory && OPEN_ENROLLMENT.includes(e.status) && !e.course.deletedAt)
        .map(e => ({
          courseId: e.courseId,
          title: e.course.title,
          category: e.course.category,
          hours: e.course.workloadHours,
          deadline: e.deadline,
          status: e.status,
        })),
    };
  }

  private async requirements(roleIds: number[]): Promise<Map<number, RoleRequirement[]>> {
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

  /** Lacunas da função actual (necessárias ao cargo) e, em separado, as do objectivo de carreira. */
  private async computeLearnerGaps(ctx: LearnerContext) {
    const ids = [ctx.currentRole?.id, ctx.targetRole?.id].filter((v): v is number => !!v);
    const reqs = await this.requirements([...new Set(ids)]);
    const roleGaps = ctx.currentRole
      ? computeGaps(reqs.get(ctx.currentRole.id) ?? [], ctx.skills)
      : [];
    const roleIds = new Set(roleGaps.map(g => g.skillId));
    const targetGaps = ctx.targetRole
      ? computeGaps(reqs.get(ctx.targetRole.id) ?? [], ctx.skills).filter(
          g => !roleIds.has(g.skillId),
        )
      : [];
    return {
      roleGaps: roleGaps.slice(0, LEARNING_LIMITS.maxGaps),
      targetGaps: targetGaps.slice(0, LEARNING_LIMITS.maxGaps),
    };
  }

  // ── Catálogo: cursos, eventos e leituras que cobrem as lacunas ─────────────
  private async catalog(
    userId: number,
    ctx: LearnerContext,
    roleGaps: readonly SkillGap[],
    targetGaps: readonly SkillGap[],
  ): Promise<LearningItem[]> {
    const gaps = [...roleGaps, ...targetGaps];
    const names = [...new Set(gaps.map(g => g.name))];
    if (names.length === 0) return [];
    const roleNames = new Set(roleGaps.map(g => g.name));
    const gapByName = new Map(gaps.map(g => [g.name, g]));
    const contains = (field: string) =>
      names.map(n => ({ [field]: { contains: n, mode: 'insensitive' as const } }));

    const scoreOf = (skills: readonly string[]): number =>
      Math.min(
        100,
        skills.reduce((s, n) => {
          const g = gapByName.get(n);
          return s + (g ? g.gap * (g.mandatory ? 20 : 10) : 0);
        }, 0),
      );
    const priorityOf = (skills: readonly string[]): LearningPriority =>
      skills.some(n => roleNames.has(n)) ? 'ROLE' : 'DEVELOPMENT';
    const reasonOf = (p: LearningPriority): LearningReason =>
      p === 'ROLE' ? 'ROLE_GAP' : 'TARGET_GAP';

    const now = new Date();
    const horizon = new Date(now.getTime() + LEARNING_LIMITS.eventHorizonDays * 86_400_000);
    const [courses, events, library] = await Promise.all([
      this.prisma.course.findMany({
        where: {
          status: CourseStatus.PUBLISHED,
          deletedAt: null,
          visibility: { in: [CourseVisibility.PUBLIC, CourseVisibility.EMPLOYEES_ONLY] },
          id: { notIn: [...ctx.enrolledCourseIds] },
          OR: [...contains('title'), ...contains('category'), ...contains('knowledgeArea')],
        },
        select: {
          id: true,
          title: true,
          category: true,
          knowledgeArea: true,
          tags: true,
          workloadHours: true,
        },
        take: 60,
        orderBy: { id: 'asc' },
      }),
      this.prisma.event.findMany({
        where: {
          status: EventStatus.PUBLISHED,
          visibility: { not: EventVisibility.RESTRICTED },
          startAt: { gt: now, lt: horizon },
          participants: { none: { userId } },
          OR: [...contains('title'), ...contains('category')],
        },
        select: { id: true, title: true, category: true, tags: true, startAt: true, endAt: true },
        take: 30,
        orderBy: { startAt: 'asc' },
      }),
      this.prisma.libraryItem.findMany({
        where: {
          isApproved: true,
          deletedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
          AND: [{ OR: [...contains('title'), ...contains('subtitle')] }],
        },
        select: {
          id: true,
          title: true,
          subtitle: true,
          categories: true,
          keywords: true,
          tags: true,
        },
        take: 30,
        orderBy: { rating: 'desc' },
      }),
    ]);

    const items: LearningItem[] = [];
    for (const c of courses) {
      const skills = matchedSkills(
        [c.title, c.category, c.knowledgeArea, ...c.tags].filter(Boolean).join(' '),
        names,
      );
      if (skills.length === 0) continue;
      const priority = priorityOf(skills);
      items.push({
        key: `COURSE:${c.id}`,
        kind: 'COURSE',
        refId: String(c.id),
        title: c.title,
        category: c.category,
        priority,
        reason: reasonOf(priority),
        skills,
        hours: c.workloadHours,
        deadline: null,
        startAt: null,
        enrolled: false,
        why: '',
        score: scoreOf(skills),
      });
    }
    const topCourses = rankItems(items).slice(0, LEARNING_LIMITS.maxCourses);

    const extra: LearningItem[] = [];
    for (const e of events) {
      const skills = matchedSkills(
        [e.title, e.category, ...e.tags].filter(Boolean).join(' '),
        names,
      );
      if (skills.length === 0) continue;
      const priority = priorityOf(skills);
      extra.push({
        key: `EVENT:${e.id}`,
        kind: 'EVENT',
        refId: String(e.id),
        title: e.title,
        category: e.category,
        priority,
        reason: reasonOf(priority),
        skills,
        hours: Math.min(
          40,
          Math.max(1, Math.round((e.endAt.getTime() - e.startAt.getTime()) / 3_600_000)),
        ),
        deadline: null,
        startAt: iso(e.startAt),
        enrolled: false,
        why: '',
        score: scoreOf(skills),
      });
    }
    const topEvents = rankItems(extra).slice(0, LEARNING_LIMITS.maxEvents);

    const reads: LearningItem[] = [];
    for (const l of library) {
      const skills = matchedSkills(
        [l.title, l.subtitle, ...l.categories, ...l.keywords, ...l.tags].filter(Boolean).join(' '),
        names,
      );
      if (skills.length === 0) continue;
      const priority = priorityOf(skills);
      reads.push({
        key: `LIBRARY:${l.id}`,
        kind: 'LIBRARY',
        refId: l.id,
        title: l.title,
        category: l.categories[0] ?? null,
        priority,
        reason: reasonOf(priority),
        skills,
        hours: null,
        deadline: null,
        startAt: null,
        enrolled: false,
        why: '',
        score: scoreOf(skills),
      });
    }
    const topLibrary = rankItems(reads).slice(0, LEARNING_LIMITS.maxLibrary);
    return [...topCourses, ...topEvents, ...topLibrary];
  }

  // ── Gerar recomendações (do próprio) ───────────────────────────────────────
  async generate(user: CurrentUserData, dto: GenerateLearningDto): Promise<LearningGenerateResult> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(LEARNING_FEATURE, tenantId),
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
          feature: LEARNING_FEATURE,
          kind: LEARNING_KIND,
          createdById: user.id,
          status: { in: [AiSuggestionStatus.PROPOSED, AiSuggestionStatus.ACCEPTED] },
          createdAt: { gt: new Date(Date.now() - LEARNING_LIMITS.reuseHours * 3_600_000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        const payload = recent.payload as unknown as LearningPayload;
        return {
          ok: true,
          insufficientData: false,
          suggestionId: recent.id,
          reused: true,
          aiAvailable: payload.aiAvailable,
          payload,
          disclaimer: LEARNING_DISCLAIMER,
        };
      }
    }

    const ctx = await this.loadContext(user.id);
    const { roleGaps, targetGaps } = await this.computeLearnerGaps(ctx);
    if (ctx.mandatory.length === 0 && roleGaps.length === 0 && targetGaps.length === 0) {
      return {
        ok: true,
        insufficientData: true,
        reason: ctx.currentRole
          ? 'Não há lacunas de competências nem formações obrigatórias em aberto. Quando surgirem, as sugestões aparecem aqui.'
          : 'Ainda não tem uma função actual no seu plano de carreira, por isso não há lacunas para calcular. Peça à sua chefia ou ao RH para a definir.',
        disclaimer: LEARNING_DISCLAIMER,
      };
    }

    // 1) Obrigatórias (regras do módulo de formação) + 2) lacunas de cargo + 3) desenvolvimento.
    const mandatoryItems = ctx.mandatory.map((m): LearningItem => ({
      key: `COURSE:${m.courseId}`,
      kind: 'COURSE',
      refId: String(m.courseId),
      title: m.title,
      category: m.category,
      priority: 'MANDATORY',
      reason: 'MANDATORY_PENDING',
      skills: [],
      hours: m.hours,
      deadline: iso(m.deadline),
      startAt: null,
      enrolled: true,
      why: '',
      score: 100,
    }));
    const mandatoryKeys = new Set(mandatoryItems.map(i => i.key));
    const recommended = (await this.catalog(user.id, ctx, roleGaps, targetGaps)).filter(
      i => !mandatoryKeys.has(i.key),
    );
    const merged = [...mandatoryItems, ...recommended].slice(0, LEARNING_LIMITS.maxItems);
    const gaps = [...roleGaps, ...targetGaps];
    const roleName = ctx.currentRole?.name ?? null;

    // IA: justificações e ordem dentro da mesma prioridade. Sem IA, modo degradado.
    let aiAvailable = false;
    let confidence = 0.4;
    let requestLogId: string | undefined;
    let summary = '';
    let ordered = rankItems(merged);
    if (merged.length > 0) {
      const out = await this.gateway.run<PlanOut>({
        user,
        feature: LEARNING_FEATURE,
        purpose: 'Justificar e ordenar formações já seleccionadas a partir de lacunas calculadas',
        promptKey: LEARNING_PROMPT_KEY,
        vars: {
          situacao: `Função actual: ${roleName ?? 'n/d'}\nObjectivo de carreira: ${ctx.targetRole?.name ?? 'n/d'}`,
          lacunas: gaps.length
            ? gaps
                .map(
                  g =>
                    `${g.name}: ${g.current}→${g.required}${g.mandatory ? ' (obrigatória)' : ''}`,
                )
                .join('\n')
            : 'sem lacunas registadas',
          itens: ordered
            .map(
              (i, n) =>
                `[${n + 1}] ${i.title} | ${i.kind} | prioridade ${i.priority}${i.skills.length ? ` | competências: ${i.skills.join(', ')}` : ''}`,
            )
            .join('\n'),
        },
        dataClass: AiDataClass.PSEUDONYMIZED,
        dataCategories: ['skills', 'career_roles', 'course_catalog', 'mandatory_training'],
        knownNames: ctx.fullName ? [ctx.fullName] : [],
        schema: PLAN_SCHEMA,
        maxTokens: 1200,
        temperature: 0.3,
      });
      if (!aiFailed(out)) {
        aiAvailable = true;
        confidence = out.data.confidence;
        requestLogId = out.requestLogId || undefined;
        summary = String(out.data.summary ?? '')
          .trim()
          .slice(0, 400);
        // As refs da IA referem-se à lista numerada que lhe enviámos (`ordered`).
        const applied = applyAiPlan(ordered, out.data);
        ordered = finalOrder(applied.items, applied.order);
      }
    }
    const items = ordered.map(i => ({
      ...i,
      why: i.why || fallbackWhy(i.reason, i.skills, i.reason === 'TARGET_GAP' ? null : roleName),
    }));
    if (!summary) {
      const mand = items.filter(i => i.priority === 'MANDATORY').length;
      summary = items.length
        ? `${items.length} formações sugeridas${mand ? `, das quais ${mand} obrigatória(s) em aberto` : ''}.`
        : 'Não há formações no catálogo que cubram as suas lacunas neste momento.';
    }

    const timeline = buildTimeline(
      items.map(i => ({
        key: i.key,
        hours: i.hours,
        deadline: i.priority === 'MANDATORY' ? i.deadline : null,
        fixedDate: i.kind === 'EVENT' ? i.startAt : null,
      })),
    );
    const gapNames = new Set(items.flatMap(i => i.skills));
    const payload: LearningPayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable,
      currentRole: ctx.currentRole,
      targetRole: ctx.targetRole,
      gaps,
      summary,
      items,
      timeline: { ...timeline, hoursPerWeek: LEARNING_PLAN.hoursPerWeek },
      hidden: [],
      missingThemes: gaps.map(g => g.name).filter(n => !gapNames.has(n)),
    };
    const row = await this.suggestions.create({
      feature: LEARNING_FEATURE,
      kind: LEARNING_KIND,
      title: 'Plano de aprendizagem sugerido',
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale: aiAvailable
        ? 'Prioridades, lacunas e calendário calculados a partir de Carreira, Competências e Formação; justificações e ordem redigidas por IA e validadas contra o catálogo real.'
        : 'Prioridades, lacunas e calendário calculados a partir de Carreira, Competências e Formação. A IA não esteve disponível: as justificações são simples e geradas por regras.',
      confidence,
      dataCategories: ['skills', 'career_roles', 'course_catalog', 'mandatory_training'],
      limitations: LEARNING_DISCLAIMER,
      createdById: user.id,
      subjectUserId: user.id,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'GENERATE', AI_AUDIT.LEARNING, row.id, {
      items: items.length,
      aiAvailable,
    });
    return {
      ok: true,
      insufficientData: false,
      suggestionId: row.id,
      reused: false,
      aiAvailable,
      payload,
      disclaimer: LEARNING_DISCLAIMER,
    };
  }

  // ── Última recomendação do próprio ─────────────────────────────────────────
  async latest(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: LEARNING_FEATURE, kind: LEARNING_KIND, createdById: user.id },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null, disclaimer: LEARNING_DISCLAIMER };
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        payload: row.payload as unknown as LearningPayload,
      },
      disclaimer: LEARNING_DISCLAIMER,
    };
  }

  // ── Ocultar / repor uma sugestão (só o dono) ───────────────────────────────
  async hide(user: CurrentUserData, suggestionId: string, dto: HideLearningItemDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        id: suggestionId,
        tenantId,
        feature: LEARNING_FEATURE,
        kind: LEARNING_KIND,
        createdById: user.id,
      },
    });
    if (!row) throw new NotFoundException('Recomendação não encontrada.');
    const payload = row.payload as unknown as LearningPayload;
    if (!payload.items.some(i => i.key === dto.key)) {
      throw new NotFoundException('Sugestão não encontrada nesta recomendação.');
    }
    const hidden = new Set(payload.hidden ?? []);
    if (dto.restore) hidden.delete(dto.key);
    else hidden.add(dto.key);
    const next: LearningPayload = { ...payload, hidden: [...hidden] };
    await this.prisma.aiSuggestion.update({
      where: { id: row.id },
      data: { payload: next as unknown as Prisma.InputJsonValue },
    });
    await this.audit.logEntity(
      user.id,
      dto.restore ? 'RESTORE_ITEM' : 'HIDE_ITEM',
      AI_AUDIT.LEARNING,
      row.id,
      {
        key: dto.key,
      },
    );
    return { hidden: next.hidden };
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanUse(user);
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id, feature: LEARNING_FEATURE, createdById: user.id },
    });
    if (!row) throw new NotFoundException('Recomendação não encontrada.');
    return this.suggestions.feedback(user, id, helpful, comment);
  }

  // ── Modo de apoio: chefia directa e RH/Admin (só leitura) ──────────────────
  /** Mesma resposta para «não existe» e «sem acesso»: sem enumeração. */
  private async assertCanSupport(user: CurrentUserData, employeeId: number) {
    this.assertCanUse(user);
    const emp = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: { id: true, managerId: true, fullName: true },
    });
    const global = GLOBAL_ROLES.includes(user.role?.name ?? '');
    if (!emp || (!global && emp.managerId !== user.id)) {
      throw new NotFoundException('Não há recomendação disponível para este colaborador.');
    }
    return emp;
  }

  async supportedTeam(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const team = await this.prisma.user.findMany({
      where: { managerId: user.id },
      select: { id: true, fullName: true },
      take: 500,
    });
    if (team.length === 0) return { items: [] };
    const latest = await this.prisma.aiSuggestion.groupBy({
      by: ['createdById'],
      where: {
        tenantId,
        feature: LEARNING_FEATURE,
        kind: LEARNING_KIND,
        createdById: { in: team.map(t => t.id) },
      },
      _max: { createdAt: true },
    });
    const when = new Map(latest.map(l => [l.createdById, l._max.createdAt]));
    return {
      items: team.map(t => ({
        userId: t.id,
        fullName: t.fullName,
        lastGeneratedAt: when.get(t.id) ?? null,
      })),
    };
  }

  async supportedByEmployee(user: CurrentUserData, employeeId: number) {
    const emp = await this.assertCanSupport(user, employeeId);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: LEARNING_FEATURE,
        kind: LEARNING_KIND,
        createdById: emp.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    await this.audit.logEntity(user.id, 'VIEW_SUPPORT', AI_AUDIT.LEARNING, String(emp.id), {});
    if (!row) return { suggestion: null, disclaimer: LEARNING_DISCLAIMER };
    const payload = row.payload as unknown as LearningPayload;
    const hidden = new Set(payload.hidden ?? []);
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        // Respeita o que o colaborador ocultou.
        payload: {
          ...payload,
          items: payload.items.filter(i => !hidden.has(i.key)),
          hidden: [] as string[],
        },
      },
      disclaimer: LEARNING_DISCLAIMER,
    };
  }

  // ── Necessidades agregadas por equipa/departamento (sem identidades) ───────
  async teamNeeds(
    user: CurrentUserData,
    q: TeamNeedsQueryDto,
  ): Promise<
    TeamNeeds & {
      missingThemes: string[];
      scope: 'direct_reports' | 'organization' | 'department';
    }
  > {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const role = user.role?.name ?? '';
    const orgWide = ORG_WIDE_ROLES.includes(role);
    const scope = orgWide ? (q.departmentId ? 'department' : 'organization') : 'direct_reports';
    const where: Prisma.UserWhereInput = { active: true };
    if (!orgWide) where.managerId = user.id;
    else if (q.departmentId) where.departmentId = q.departmentId;
    const people = await this.prisma.user.findMany({
      where,
      select: { id: true },
      take: LEARNING_LIMITS.teamMaxPeople,
    });
    const ids = people.map(p => p.id);
    if (ids.length < s.minGroupSize) {
      await this.audit.logEntity(user.id, 'TEAM_NEEDS', AI_AUDIT.LEARNING, String(user.id), {
        scope,
      });
      return {
        suppressed: true,
        minGroupSize: s.minGroupSize,
        population: 0,
        withGaps: 0,
        needs: [],
        missingThemes: [],
        scope,
      };
    }

    const [plans, skillRows] = await Promise.all([
      this.prisma.userCareerPlan.findMany({
        where: {
          userId: { in: ids },
          status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] },
          currentRoleId: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: { userId: true, currentRoleId: true },
      }),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId: { in: ids } },
        select: {
          userId: true,
          skillId: true,
          currentLevel: true,
          skill: { select: { name: true } },
        },
      }),
    ]);
    const roleOf = new Map<number, number>();
    for (const p of plans)
      if (!roleOf.has(p.userId) && p.currentRoleId) roleOf.set(p.userId, p.currentRoleId);
    const reqs = await this.requirements([...new Set(roleOf.values())]);
    const skillsOf = new Map<number, SkillLevel[]>();
    for (const r of skillRows) {
      const list = skillsOf.get(r.userId) ?? [];
      list.push({ skillId: r.skillId, name: r.skill.name, current: r.currentLevel });
      skillsOf.set(r.userId, list);
    }
    // Só conta quem tem função definida: sem ela não há lacunas calculáveis.
    const learners = ids
      .filter(id => roleOf.has(id))
      .map(id => ({
        userId: id,
        gaps: computeGaps(reqs.get(roleOf.get(id) ?? -1) ?? [], skillsOf.get(id) ?? []),
      }));
    const preliminary = aggregateNeeds(learners, s.minGroupSize, new Set());
    const names = preliminary.needs.map(n => n.name);
    const covered = new Set<number>();
    if (names.length) {
      const cat = await this.prisma.course.findMany({
        where: {
          status: CourseStatus.PUBLISHED,
          deletedAt: null,
          OR: names.flatMap(n => [
            { title: { contains: n, mode: 'insensitive' as const } },
            { category: { contains: n, mode: 'insensitive' as const } },
          ]),
        },
        select: { title: true, category: true },
        take: 200,
      });
      const hay = cat.map(c => `${c.title} ${c.category ?? ''}`).join(' | ');
      for (const n of preliminary.needs) {
        if (matchedSkills(hay, [n.name]).length) covered.add(n.skillId);
      }
    }
    const result = aggregateNeeds(learners, s.minGroupSize, covered);
    await this.audit.logEntity(user.id, 'TEAM_NEEDS', AI_AUDIT.LEARNING, String(user.id), {
      scope,
    });
    return {
      ...result,
      scope,
      missingThemes: result.needs.filter(n => n.catalogMissing).map(n => n.name),
    };
  }

  // ── KPIs (agregados; suprimidos abaixo do grupo mínimo) ────────────────────
  private async kpis(user: CurrentUserData, tenantId: string, minGroupSize: number) {
    const own = await this.prisma.aiSuggestion.count({
      where: { tenantId, feature: LEARNING_FEATURE, createdById: user.id },
    });
    const base = { ownRecommendations: own };
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) return base;

    const since = new Date(Date.now() - 90 * 86_400_000);
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: LEARNING_FEATURE,
        kind: LEARNING_KIND,
        createdById: { not: null },
        createdAt: { gt: since },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdById: true, createdAt: true, payload: true },
      take: 1000,
    });
    // Última recomendação de cada pessoa.
    const latest = new Map<number, { at: Date; payload: LearningPayload }>();
    for (const r of rows) {
      if (r.createdById !== null && !latest.has(r.createdById)) {
        latest.set(r.createdById, {
          at: r.createdAt,
          payload: r.payload as unknown as LearningPayload,
        });
      }
    }
    if (latest.size < minGroupSize) {
      return { ...base, suppressed: true, minGroupSize };
    }
    const userIds = [...latest.keys()];
    const courseIds = [
      ...new Set(
        [...latest.values()].flatMap(v =>
          v.payload.items.filter(i => i.kind === 'COURSE').map(i => Number(i.refId)),
        ),
      ),
    ];
    const skillIds = [
      ...new Set([...latest.values()].flatMap(v => v.payload.gaps.map(g => g.skillId))),
    ];
    const [enrolls, skills, helpful, total] = await Promise.all([
      courseIds.length
        ? this.prisma.enrollment.findMany({
            where: {
              userId: { in: userIds },
              courseId: { in: courseIds },
              enrolledAt: { gt: since },
            },
            select: { userId: true, courseId: true, enrolledAt: true },
          })
        : Promise.resolve([]),
      skillIds.length
        ? this.prisma.legacyEmployeeSkill.findMany({
            where: { userId: { in: userIds }, skillId: { in: skillIds } },
            select: { userId: true, skillId: true, currentLevel: true },
          })
        : Promise.resolve([]),
      this.prisma.aiSuggestionFeedback.count({
        where: { helpful: true, suggestion: { tenantId, feature: LEARNING_FEATURE } },
      }),
      this.prisma.aiSuggestionFeedback.count({
        where: { suggestion: { tenantId, feature: LEARNING_FEATURE } },
      }),
    ]);
    const adherence = computeAdherence(latest, enrolls, skills);
    return {
      ...base,
      suppressed: false,
      employeesWithPlan: latest.size,
      recommendedCourses: adherence.recommended,
      adoptionPercent: adherence.recommended
        ? Math.round((adherence.adopted / adherence.recommended) * 100)
        : null,
      gapsClosed: adherence.gapsClosed,
      satisfactionPercent: total >= minGroupSize ? Math.round((helpful / total) * 100) : null,
    };
  }
}

/** Adesão (inscrições feitas depois da sugestão) e lacunas já fechadas — agregados, sem pessoas. */
export function computeAdherence(
  latest: ReadonlyMap<number, { at: Date; payload: LearningPayload }>,
  enrolls: readonly { userId: number; courseId: number; enrolledAt: Date }[],
  skills: readonly { userId: number; skillId: number; currentLevel: number }[],
): { recommended: number; adopted: number; gapsClosed: number } {
  const levelOf = new Map(skills.map(s => [`${s.userId}:${s.skillId}`, s.currentLevel]));
  let recommended = 0;
  let adopted = 0;
  let gapsClosed = 0;
  for (const [userId, v] of latest) {
    const courses = v.payload.items.filter(i => i.kind === 'COURSE' && !i.enrolled);
    recommended += courses.length;
    for (const c of courses) {
      const hit = enrolls.some(
        e => e.userId === userId && e.courseId === Number(c.refId) && e.enrolledAt >= v.at,
      );
      if (hit) adopted += 1;
    }
    for (const g of v.payload.gaps) {
      if ((levelOf.get(`${userId}:${g.skillId}`) ?? 0) >= g.required) gapsClosed += 1;
    }
  }
  return { recommended, adopted, gapsClosed };
}
