// src/ai-hr/talent-intelligence/talent-intelligence.service.ts
// 16.6 AI Talent Intelligence. A aderência, os factores, as lacunas, o talento oculto e os grupos
// de desenvolvimento são calculados pelo servidor (talent-logic.ts), só entre pessoas que optaram
// por ser consideradas (AiCareerPreference) e dentro do âmbito de quem consulta. A IA apenas
// redige a justificação, sem nomes. Nada é aplicado: o RH marca «Para avaliar» ou «Dispensar».
// Ninguém é rotulado na ficha; cada consulta fica registada na cadeia de auditoria.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AiDataClass,
  AiSuggestionStatus,
  CareerPlanStatus,
  EnrollmentStatus,
  Prisma,
  ReviewStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { Role } from '../../auth/enums/role.enum';
import { AiGatewayService, aiFailed, AiRunFailure } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { AiSuggestionsService } from '../core/ai-suggestions.service';
import { AiEvaluationService, BiasObservation } from '../core/ai-evaluation.service';
import { JsonSchema } from '../core/ai-output';
import { AI_ADMIN_ROLES, AI_AUDIT } from '../core/ai-hr.constants';
import { ageBand } from '../recruitment/recruitment-ai.logic';
import { mean, normalizeScore } from '../performance-insights/performance-logic';
import {
  CatalogSkill,
  buildCandidates,
  buildCatalogIndex,
  canonical,
} from '../skills-intelligence/skills-logic';
import {
  TALENT_CANDIDATES_KIND,
  TALENT_DISCLAIMER,
  TALENT_EXPLAIN_PROMPT_KEY,
  TALENT_EXPLAIN_PROMPT_SEED,
  TALENT_FEATURE,
  TALENT_LIMITS,
  TALENT_POOL_KIND,
} from './talent-intelligence.constants';
import {
  CompareDto,
  HiddenQueryDto,
  PoolDto,
  TalentCandidatesDto,
  TalentDecisionDto,
  TalentSearchQueryDto,
  TalentTargetDto,
} from './talent-intelligence.dto';
import {
  Evaluation,
  FitBand,
  HeldSkill,
  PersonFacts,
  PoolPurpose,
  Requirement,
  RoleReqs,
  discoverHidden,
  evaluatePerson,
  monthsBetween,
  rankCandidates,
  selectPool,
} from './talent-logic';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const ORG_WIDE_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR];
const CONSULT_ROLES: readonly string[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.GESTOR,
  Role.LIDER,
];
/** Avaliações já submetidas: rascunhos e pendentes não entram. */
const COUNTED_STATUS: ReviewStatus[] = [
  ReviewStatus.CALIBRATION,
  ReviewStatus.PUBLISHED,
  ReviewStatus.DISPUTE,
  ReviewStatus.FINALIZED,
];

export type TalentDecision = 'PENDING' | 'SHORTLISTED' | 'DISMISSED';

export interface PersonRef {
  userId: number;
  fullName: string;
  department: string | null;
  position: string | null;
}

export interface CandidateItem extends PersonRef {
  fit: number;
  band: FitBand;
  coverage: number;
  factors: Evaluation['factors'];
  strengths: Evaluation['strengths'];
  gaps: Evaluation['gaps'];
  mandatoryMissing: number;
  why: string;
  /** Já consta como sucessor desta posição crítica. */
  alreadySuccessor: boolean;
  decision: TalentDecision;
  decidedAt?: string;
  reason?: string;
}

export interface CandidatesPayload {
  generatedAt: string;
  aiAvailable: boolean;
  target: { type: string; title: string; requirements: Requirement[] };
  summary: string;
  evaluatedCount: number;
  items: CandidateItem[];
  /** Só para a auditoria de enviesamento; nunca devolvido ao cliente. */
  audit?: { evaluated: number[]; shown: number[] };
}

export interface PoolItem extends PersonRef {
  reason: string;
  metric: { label: string; value: number };
  decision: TalentDecision;
  decidedAt?: string;
}

export interface PoolPayload {
  generatedAt: string;
  purpose: PoolPurpose;
  skills: string[];
  minLevel: number;
  items: PoolItem[];
}

interface ExplainAiOut {
  summary: string;
  items: { ref: number; why: string }[];
  confidence: number;
}

const EXPLAIN_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 400 },
    items: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        props: {
          ref: { type: 'number', min: 1, max: 20 },
          why: { type: 'string', maxLength: 300 },
        },
      },
    },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

export type TalentRunResult =
  | {
      ok: true;
      insufficientData: false;
      suggestionId: string;
      reused: boolean;
      payload: CandidatesPayload;
      disclaimer: string;
    }
  | { ok: true; insufficientData: true; reason: string; disclaimer: string }
  | { ok: false; status: AiRunFailure | 'BLOCKED'; message: string };

/** Justificação simples, sem IA, a partir dos factores calculados. */
export function fallbackWhy(e: Pick<Evaluation, 'strengths' | 'gaps' | 'coverage'>): string {
  const strong = e.strengths
    .slice(0, 2)
    .map(s => s.name)
    .join(', ');
  const gap = e.gaps
    .slice(0, 2)
    .map(g => g.name)
    .join(', ');
  const parts = [`Cobre ${e.coverage}% das competências exigidas`];
  if (strong) parts.push(`ao nível pedido em ${strong}`);
  const head = `${parts.join(' ')}.`;
  return gap ? `${head} A desenvolver: ${gap}.` : head;
}

/** Aplica as justificações da IA validando as refs contra a lista enviada. */
export function applyAiWhy(count: number, out: Pick<ExplainAiOut, 'items'>): Map<number, string> {
  const why = new Map<number, string>();
  for (const w of out.items) {
    const idx = Math.round(w.ref) - 1;
    const text = String(w.why ?? '')
      .trim()
      .slice(0, 300);
    if (idx >= 0 && idx < count && text && !why.has(idx)) why.set(idx, text);
  }
  return why;
}

const iso = (d: Date): string => d.toISOString();
const stripAudit = <T extends { audit?: unknown }>(p: T): Omit<T, 'audit'> => {
  const { audit: _audit, ...rest } = p;
  return rest;
};

interface ResolvedTarget {
  type: string;
  title: string;
  key: string;
  roleId: number | null;
  jobFamilyId: number | null;
  reqs: Requirement[];
  criticalPositionId: number | null;
}

@Injectable()
export class TalentIntelligenceService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly evaluation: AiEvaluationService,
    private readonly audit: AuditService,
  ) {}

  // ── Acesso e âmbito ────────────────────────────────────────────────────────
  private assertCanConsult(user: CurrentUserData): void {
    if (!CONSULT_ROLES.includes(user.role?.name ?? '')) {
      throw new ForbiddenException(
        'Só o RH, a direcção e as chefias autorizadas podem consultar a inteligência de talento.',
      );
    }
  }

  private assertCanGovern(user: CurrentUserData): void {
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) {
      throw new ForbiddenException(
        'Só o RH e a administração gerem os relatórios de enviesamento.',
      );
    }
  }

  /** RH/Admin/Direcção: toda a organização. Chefias: só a equipa directa. */
  private personScope(user: CurrentUserData, departmentId?: number): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = { active: true };
    if (!ORG_WIDE_ROLES.includes(user.role?.name ?? '')) where.managerId = user.id;
    if (departmentId) where.departmentId = departmentId;
    return where;
  }

  private async optedInIds(tenantId: string): Promise<number[]> {
    const prefs = await this.prisma.aiCareerPreference.findMany({
      where: { tenantId, optedIn: true },
      select: { userId: true },
      take: 20_000,
    });
    return prefs.map(p => p.userId);
  }

  /** Pessoas consideráveis: no âmbito de quem consulta e com opt-in. */
  private async eligiblePeople(
    user: CurrentUserData,
    tenantId: string,
    departmentId?: number,
  ): Promise<{
    refs: Map<number, PersonRef & { hireDate: Date | null; currentRoleId: number | null }>;
    optedIn: number;
  }> {
    const opted = await this.optedInIds(tenantId);
    if (opted.length === 0) return { refs: new Map(), optedIn: 0 };
    const rows = await this.prisma.user.findMany({
      where: { ...this.personScope(user, departmentId), id: { in: opted, not: user.id } },
      take: TALENT_LIMITS.maxPopulation,
      select: {
        id: true,
        fullName: true,
        hireDate: true,
        department: { select: { name: true } },
        position: { select: { name: true } },
      },
    });
    const plans = await this.prisma.userCareerPlan.findMany({
      where: {
        userId: { in: rows.map(r => r.id) },
        status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] },
        currentRoleId: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { userId: true, currentRoleId: true },
    });
    const currentRole = new Map<number, number>();
    for (const p of plans) {
      if (p.currentRoleId !== null && !currentRole.has(p.userId))
        currentRole.set(p.userId, p.currentRoleId);
    }
    const refs = new Map<
      number,
      PersonRef & { hireDate: Date | null; currentRoleId: number | null }
    >();
    for (const r of rows) {
      refs.set(r.id, {
        userId: r.id,
        fullName: r.fullName,
        department: r.department?.name ?? null,
        position: r.position?.name ?? null,
        hireDate: r.hireDate,
        currentRoleId: currentRole.get(r.id) ?? null,
      });
    }
    return { refs, optedIn: opted.length };
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, TALENT_EXPLAIN_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  private async gate(
    tenantId: string,
  ): Promise<{ ok: false; status: 'BLOCKED'; message: string } | null> {
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(TALENT_FEATURE, tenantId),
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
    return null;
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(TALENT_FEATURE, tenantId),
    ]);
    const role = user.role?.name ?? '';
    const canUse = CONSULT_ROLES.includes(role);
    const optedIn = canUse ? (await this.optedInIds(tenantId)).length : 0;
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse,
      canGovern: GLOBAL_ROLES.includes(role),
      canAudit: GLOBAL_ROLES.includes(role) || role === Role.AUDITOR,
      scope: ORG_WIDE_ROLES.includes(role) ? 'ORGANIZATION' : 'TEAM',
      optedInPopulation: optedIn,
      disclaimer: TALENT_DISCLAIMER,
      kpis: canUse ? await this.kpis(user, tenantId) : null,
    };
  }

  private async kpis(user: CurrentUserData, tenantId: string) {
    const since = new Date(Date.now() - TALENT_LIMITS.windowDays * 86_400_000);
    const own = ORG_WIDE_ROLES.includes(user.role?.name ?? '') ? {} : { createdById: user.id };
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: TALENT_FEATURE,
        kind: { in: [TALENT_CANDIDATES_KIND, TALENT_POOL_KIND] },
        createdAt: { gte: since },
        ...own,
      },
      select: { kind: true, targetId: true, payload: true },
      take: 1000,
    });
    let consultations = 0;
    let shortlisted = 0;
    let decided = 0;
    const criticalWithSuccessors = new Set<string>();
    for (const r of rows) {
      const items =
        (r.payload as unknown as { items?: { decision: TalentDecision }[] }).items ?? [];
      if (r.kind === TALENT_CANDIDATES_KIND) {
        consultations++;
        if (r.targetId?.startsWith('CRITICAL:') && items.length)
          criticalWithSuccessors.add(r.targetId);
      }
      for (const i of items) {
        if (i.decision === 'SHORTLISTED') {
          shortlisted++;
          decided++;
        } else if (i.decision === 'DISMISSED') decided++;
      }
    }
    const lastBias = await this.prisma.aiBiasReport.findFirst({
      where: { tenantId, feature: TALENT_FEATURE },
      orderBy: { createdAt: 'desc' },
      select: { flagged: true },
    });
    return {
      consultations,
      shortlisted,
      acceptanceRate: decided ? Math.round((shortlisted / decided) * 100) : null,
      criticalPositionsWithSuggestions: criticalWithSuccessors.size,
      biasFlags: lastBias?.flagged ?? null,
      windowDays: TALENT_LIMITS.windowDays,
    };
  }

  // ── Opções de alvo (funções, posições críticas, competências) ──────────────
  async targets(user: CurrentUserData) {
    this.assertCanConsult(user);
    const [roles, critical, skills] = await Promise.all([
      this.prisma.careerRole.findMany({
        where: { active: true, skillRequirements: { some: {} } },
        orderBy: { name: 'asc' },
        take: 500,
        select: { id: true, name: true, department: true },
      }),
      this.prisma.criticalPosition.findMany({
        orderBy: { id: 'asc' },
        take: 300,
        select: { id: true, position: { select: { name: true } } },
      }),
      this.prisma.skill.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
        take: 1000,
        select: { id: true, name: true },
      }),
    ]);
    return {
      roles,
      criticalPositions: critical.map(c => ({ id: c.id, name: c.position.name })),
      skills,
    };
  }

  // ── Resolver o alvo em exigências de competências ──────────────────────────
  private async roleRequirements(roleId: number): Promise<Requirement[]> {
    const rows = await this.prisma.roleSkillRequirement.findMany({
      where: { careerRoleId: roleId, skill: { active: true } },
      select: {
        skillId: true,
        requiredLevel: true,
        weight: true,
        mandatory: true,
        skill: { select: { name: true } },
      },
      take: 60,
    });
    return rows.map(r => ({
      skillId: r.skillId,
      name: r.skill.name,
      requiredLevel: r.requiredLevel,
      weight: r.weight,
      mandatory: r.mandatory,
    }));
  }

  private async resolveTarget(t: TalentTargetDto): Promise<ResolvedTarget> {
    if (t.type === 'ROLE') {
      if (!t.roleId) throw new BadRequestException('Indique a função-alvo.');
      const role = await this.prisma.careerRole.findFirst({
        where: { id: t.roleId, active: true },
        select: { id: true, name: true, jobFamilyId: true },
      });
      if (!role) throw new NotFoundException('Função não encontrada.');
      const reqs = await this.roleRequirements(role.id);
      if (reqs.length === 0) {
        throw new BadRequestException('Esta função ainda não tem competências exigidas definidas.');
      }
      return {
        type: 'ROLE',
        title: role.name,
        key: `ROLE:${role.id}`,
        roleId: role.id,
        jobFamilyId: role.jobFamilyId,
        reqs,
        criticalPositionId: null,
      };
    }
    if (t.type === 'CRITICAL') {
      if (!t.criticalPositionId) throw new BadRequestException('Indique a posição crítica.');
      const cp = await this.prisma.criticalPosition.findUnique({
        where: { id: t.criticalPositionId },
        select: {
          id: true,
          position: {
            select: { name: true, requirements: true, responsibilities: true, description: true },
          },
        },
      });
      if (!cp) throw new NotFoundException('Posição crítica não encontrada.');
      // 1.º: função da carreira com o mesmo nome e competências definidas.
      const role = await this.prisma.careerRole.findFirst({
        where: { active: true, name: { equals: cp.position.name, mode: 'insensitive' } },
        select: { id: true, jobFamilyId: true },
      });
      let reqs = role ? await this.roleRequirements(role.id) : [];
      if (reqs.length === 0) {
        // 2.º: competências do catálogo mencionadas nos requisitos da posição.
        const catalog = await this.loadCatalog();
        const text = [
          cp.position.requirements,
          cp.position.responsibilities,
          cp.position.description,
        ]
          .filter(Boolean)
          .join('. ');
        const found = buildCandidates(
          [{ source: 'ROLE', label: cp.position.name, text }],
          buildCatalogIndex(catalog),
          new Set<number>(),
          12,
        );
        reqs = found.map(c => ({
          skillId: c.skill.id,
          name: c.skill.name,
          requiredLevel: 3,
          weight: 1,
          mandatory: false,
        }));
      }
      if (reqs.length === 0) {
        throw new BadRequestException(
          'Não foi possível identificar competências exigidas para esta posição. Defina-as na função da carreira.',
        );
      }
      return {
        type: 'CRITICAL',
        title: cp.position.name,
        key: `CRITICAL:${cp.id}`,
        roleId: role?.id ?? null,
        jobFamilyId: role?.jobFamilyId ?? null,
        reqs,
        criticalPositionId: cp.id,
      };
    }
    const ids = [...new Set(t.skillIds ?? [])];
    if (ids.length === 0) throw new BadRequestException('Indique pelo menos uma competência.');
    const skills = await this.prisma.skill.findMany({
      where: { id: { in: ids }, active: true },
      select: { id: true, name: true },
    });
    if (skills.length === 0) throw new NotFoundException('Competências não encontradas.');
    const level = t.minLevel ?? 3;
    return {
      type: 'SKILLS',
      title: t.title?.trim() || `Projecto: ${skills.map(s => s.name).join(', ')}`.slice(0, 120),
      key: `SKILLS:${skills
        .map(s => s.id)
        .sort((a, b) => a - b)
        .join(',')}:${level}`,
      roleId: null,
      jobFamilyId: null,
      reqs: skills.map(s => ({
        skillId: s.id,
        name: s.name,
        requiredLevel: level,
        weight: 1,
        mandatory: true,
      })),
      criticalPositionId: null,
    };
  }

  private async loadCatalog(): Promise<CatalogSkill[]> {
    const rows = await this.prisma.skill.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        tags: true,
        maxLevel: true,
        category: { select: { name: true } },
      },
      take: 2000,
    });
    return rows.map(r => ({
      id: r.id,
      name: r.name,
      tags: r.tags,
      maxLevel: r.maxLevel,
      category: r.category?.name ?? null,
    }));
  }

  // ── Factos por pessoa ──────────────────────────────────────────────────────
  private async loadFacts(
    ids: readonly number[],
    refs: ReadonlyMap<number, { hireDate: Date | null }>,
    target: { roleId: number | null; jobFamilyId: number | null } | null,
  ): Promise<Map<number, PersonFacts>> {
    const out = new Map<number, PersonFacts>();
    if (ids.length === 0) return out;
    const now = new Date();
    const since = new Date(now.getFullYear() - 2, now.getMonth(), now.getDate());
    const [skills, reviews, trainings, plans] = await Promise.all([
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId: { in: [...ids] }, skill: { active: true } },
        select: { userId: true, skillId: true, currentLevel: true, managerValidated: true },
      }),
      this.prisma.performanceReview.findMany({
        where: {
          userId: { in: [...ids] },
          type: 'MANAGER',
          status: { in: COUNTED_STATUS },
          score: { not: null },
        },
        orderBy: { cycle: { endDate: 'desc' } },
        take: ids.length * 3,
        select: { userId: true, score: true, cycle: { select: { scoreScale: true } } },
      }),
      this.prisma.enrollment.groupBy({
        by: ['userId'],
        where: {
          userId: { in: [...ids] },
          status: EnrollmentStatus.COMPLETED,
          completedAt: { gte: since },
        },
        _count: { _all: true },
      }),
      this.prisma.userCareerPlan.findMany({
        where: {
          userId: { in: [...ids] },
          status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] },
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          userId: true,
          targetRoleId: true,
          openToMobility: true,
          targetRole: { select: { jobFamilyId: true } },
        },
      }),
    ]);
    const skillsBy = new Map<number, HeldSkill[]>();
    for (const s of skills) {
      const list = skillsBy.get(s.userId) ?? [];
      list.push({ skillId: s.skillId, level: s.currentLevel, validated: s.managerValidated });
      skillsBy.set(s.userId, list);
    }
    const perfBy = new Map<number, number[]>();
    for (const r of reviews) {
      const list = perfBy.get(r.userId) ?? [];
      if (list.length < 2 && r.score !== null)
        list.push(normalizeScore(r.score, r.cycle.scoreScale));
      perfBy.set(r.userId, list);
    }
    const trainBy = new Map(trainings.map(t => [t.userId, t._count._all]));
    const planBy = new Map<number, (typeof plans)[number]>();
    const mobility = new Map<number, boolean | null>();
    for (const p of plans) {
      if (!planBy.has(p.userId)) planBy.set(p.userId, p);
      if (p.openToMobility !== null && !mobility.has(p.userId))
        mobility.set(p.userId, p.openToMobility);
    }
    for (const id of ids) {
      const plan = planBy.get(id);
      let interest: PersonFacts['interest'] = null;
      if (target?.roleId && plan?.targetRoleId === target.roleId) interest = 'TARGET';
      else if (
        target?.jobFamilyId &&
        plan?.targetRole?.jobFamilyId &&
        plan.targetRole.jobFamilyId === target.jobFamilyId
      ) {
        interest = 'FAMILY';
      }
      const perf = perfBy.get(id) ?? [];
      out.set(id, {
        userId: id,
        skills: skillsBy.get(id) ?? [],
        performance: perf.length ? mean(perf) : null,
        performanceCycles: perf.length,
        trainingCount: trainBy.get(id) ?? 0,
        tenureMonths: monthsBetween(refs.get(id)?.hireDate ?? null, now),
        interest,
        openToMobility: mobility.get(id) ?? null,
      });
    }
    return out;
  }

  // ── Candidatos internos para uma posição ───────────────────────────────────
  async candidates(user: CurrentUserData, dto: TalentCandidatesDto): Promise<TalentRunResult> {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    const blocked = await this.gate(tenantId);
    if (blocked) return blocked;

    const target = await this.resolveTarget(dto.target);
    const key = `${target.key}${dto.departmentId ? `@${dto.departmentId}` : ''}`;
    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: TALENT_FEATURE,
          kind: TALENT_CANDIDATES_KIND,
          createdById: user.id,
          targetId: key,
          status: AiSuggestionStatus.PROPOSED,
          createdAt: { gt: new Date(Date.now() - TALENT_LIMITS.reuseHours * 3_600_000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        return {
          ok: true,
          insufficientData: false,
          suggestionId: recent.id,
          reused: true,
          payload: stripAudit(recent.payload as unknown as CandidatesPayload),
          disclaimer: TALENT_DISCLAIMER,
        };
      }
    }

    const { refs, optedIn } = await this.eligiblePeople(user, tenantId, dto.departmentId);
    // Quem já exerce a função-alvo não é candidato a ela.
    const pool = [...refs.values()].filter(
      p => !(target.roleId && p.currentRoleId === target.roleId),
    );
    if (pool.length === 0) {
      return {
        ok: true,
        insufficientData: true,
        reason:
          optedIn === 0
            ? 'Ainda ninguém aceitou ser considerado para oportunidades internas. As pessoas ativam esta opção nas suas preferências de carreira.'
            : 'Não há pessoas elegíveis no seu âmbito (equipa directa ou departamento escolhido) que tenham aceitado ser consideradas.',
        disclaimer: TALENT_DISCLAIMER,
      };
    }
    const facts = await this.loadFacts(
      pool.map(p => p.userId),
      refs,
      target,
    );
    const evals = pool.map(p => evaluatePerson(target.reqs, facts.get(p.userId)));
    const ranked = rankCandidates(evals, TALENT_LIMITS.maxCandidates);
    if (ranked.length === 0) {
      return {
        ok: true,
        insufficientData: true,
        reason: `Nenhuma das ${pool.length} pessoas elegíveis cobre pelo menos ${TALENT_LIMITS.minCoverage}% das competências exigidas para esta posição.`,
        disclaimer: TALENT_DISCLAIMER,
      };
    }

    const successors = target.criticalPositionId
      ? new Set(
          (
            await this.prisma.successionPlan.findMany({
              where: { criticalPositionId: target.criticalPositionId },
              select: { candidateId: true },
            })
          ).map(s => s.candidateId),
        )
      : new Set<number>();

    // IA: só a justificação, sobre dados anónimos (sem nomes), validada por ref.
    let aiAvailable = false;
    let confidence = 0.5;
    let requestLogId: string | undefined;
    let summary = '';
    let whyByIdx = new Map<number, string>();
    const out = await this.gateway.run<ExplainAiOut>({
      user,
      feature: TALENT_FEATURE,
      purpose: 'Redigir a justificação de candidatos internos a partir de factores já calculados',
      promptKey: TALENT_EXPLAIN_PROMPT_KEY,
      vars: {
        alvo: `${target.title} | competências exigidas: ${target.reqs
          .map(r => `${r.name} (nível ${r.requiredLevel})`)
          .join('; ')}`,
        candidatos: ranked
          .map(
            (e, n) =>
              `[${n + 1}] aderência ${e.fit}% | cobertura ${e.coverage}% | em falta: ${
                e.gaps.map(g => `${g.name} (${g.level}/${g.requiredLevel})`).join('; ') || 'nada'
              } | fortes: ${e.strengths.map(s => s.name).join('; ') || 'nada'} | ${e.factors
                .filter(f => f.value !== null && f.key !== 'SKILLS')
                .map(f => `${f.label}: ${f.value}`)
                .join('; ')}`,
          )
          .join('\n'),
      },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['skills', 'career_roles', 'performance_aggregate', 'training_summary'],
      knownNames: [],
      schema: EXPLAIN_SCHEMA,
      maxTokens: 1500,
      temperature: 0.2,
    });
    if (!aiFailed(out)) {
      aiAvailable = true;
      confidence = out.data.confidence;
      requestLogId = out.requestLogId || undefined;
      summary = String(out.data.summary ?? '')
        .trim()
        .slice(0, 400);
      whyByIdx = applyAiWhy(ranked.length, out.data);
    }

    const items: CandidateItem[] = ranked.map((e, n) => {
      const ref = refs.get(e.userId) as PersonRef;
      return {
        userId: e.userId,
        fullName: ref.fullName,
        department: ref.department,
        position: ref.position,
        fit: e.fit,
        band: e.band,
        coverage: e.coverage,
        factors: e.factors,
        strengths: e.strengths,
        gaps: e.gaps,
        mandatoryMissing: e.mandatoryMissing,
        why: whyByIdx.get(n) ?? fallbackWhy(e),
        alreadySuccessor: successors.has(e.userId),
        decision: 'PENDING',
      };
    });
    if (!summary) {
      summary = `${items.length} candidato(s) interno(s) sugerido(s) entre ${pool.length} pessoa(s) que aceitaram ser consideradas.`;
    }
    const payload: CandidatesPayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable,
      target: { type: target.type, title: target.title, requirements: target.reqs },
      summary,
      evaluatedCount: pool.length,
      items,
      audit: { evaluated: pool.map(p => p.userId), shown: items.map(i => i.userId) },
    };
    const row = await this.suggestions.create({
      feature: TALENT_FEATURE,
      kind: TALENT_CANDIDATES_KIND,
      title: `Candidatos internos: ${target.title}`,
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale: aiAvailable
        ? 'Aderência calculada por regras sobre competências, desempenho formal agregado, formação, interesse de carreira e tempo na organização, só entre pessoas que aceitaram ser consideradas; justificações redigidas por IA a partir de factores anónimos.'
        : 'Aderência calculada por regras sobre competências, desempenho formal agregado, formação, interesse de carreira e tempo na organização. A IA não esteve disponível: as justificações são geradas por regras.',
      confidence,
      dataCategories: ['skills', 'career_roles', 'performance_aggregate', 'training_summary'],
      limitations: TALENT_DISCLAIMER,
      createdById: user.id,
      targetType: target.type,
      targetId: key,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'SEARCH_CANDIDATES', AI_AUDIT.TALENT, row.id, {
      target: key,
      evaluated: pool.length,
      shown: items.length,
      aiAvailable,
    });
    return {
      ok: true,
      insufficientData: false,
      suggestionId: row.id,
      reused: false,
      payload: stripAudit(payload),
      disclaimer: TALENT_DISCLAIMER,
    };
  }

  async recent(user: CurrentUserData) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: TALENT_FEATURE,
        kind: { in: [TALENT_CANDIDATES_KIND, TALENT_POOL_KIND] },
        createdById: user.id,
      },
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: { id: true, kind: true, title: true, status: true, createdAt: true, payload: true },
    });
    return {
      items: rows.map(r => {
        const items =
          (r.payload as unknown as { items?: { decision: TalentDecision }[] }).items ?? [];
        return {
          id: r.id,
          kind: r.kind,
          title: r.title,
          status: r.status,
          createdAt: r.createdAt,
          total: items.length,
          pending: items.filter(i => i.decision === 'PENDING').length,
          shortlisted: items.filter(i => i.decision === 'SHORTLISTED').length,
        };
      }),
    };
  }

  async getSuggestion(user: CurrentUserData, id: string) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        id,
        tenantId,
        feature: TALENT_FEATURE,
        kind: { in: [TALENT_CANDIDATES_KIND, TALENT_POOL_KIND] },
        createdById: user.id,
      },
    });
    if (!row) throw new NotFoundException('Consulta não encontrada.');
    await this.audit.logEntity(user.id, 'VIEW_SUGGESTION', AI_AUDIT.TALENT, row.id, {});
    const payload = row.payload as unknown as CandidatesPayload | PoolPayload;
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      createdAt: row.createdAt,
      payload: 'audit' in payload ? stripAudit(payload) : payload,
      disclaimer: TALENT_DISCLAIMER,
    };
  }

  // ── Decisão humana sobre cada pessoa sugerida ──────────────────────────────
  async decide(user: CurrentUserData, id: string, userId: number, dto: TalentDecisionDto) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        id,
        tenantId,
        feature: TALENT_FEATURE,
        kind: { in: [TALENT_CANDIDATES_KIND, TALENT_POOL_KIND] },
        createdById: user.id,
      },
    });
    if (!row) throw new NotFoundException('Consulta não encontrada.');
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Esta consulta expirou. Gere uma nova.');
    }
    const payload = row.payload as unknown as {
      items: (PersonRef & { decision: TalentDecision; decidedAt?: string; reason?: string })[];
    };
    const item = payload.items.find(i => i.userId === userId);
    if (!item) throw new NotFoundException('Pessoa não encontrada nesta consulta.');
    if (item.decision !== 'PENDING') throw new BadRequestException('Esta pessoa já foi decidida.');

    const now = new Date();
    const next = {
      ...item,
      decision: (dto.action === 'SHORTLIST' ? 'SHORTLISTED' : 'DISMISSED') as TalentDecision,
      decidedAt: iso(now),
      reason: dto.reason?.trim() || undefined,
    };
    const items = payload.items.map(i => (i.userId === userId ? next : i));
    const pending = items.filter(i => i.decision === 'PENDING').length;
    const shortlisted = items.filter(i => i.decision === 'SHORTLISTED').length;
    const data: Prisma.AiSuggestionUpdateManyMutationInput = {
      payload: { ...(row.payload as object), items } as unknown as Prisma.InputJsonValue,
    };
    if (pending === 0) {
      data.status = shortlisted ? AiSuggestionStatus.ACCEPTED : AiSuggestionStatus.REJECTED;
      data.decidedAt = now;
      data.decisionReason = dto.reason?.trim() || null;
    }
    const res = await this.prisma.aiSuggestion.updateMany({
      where: { id: row.id, updatedAt: row.updatedAt },
      data: { ...data, ...(pending === 0 ? { decidedById: user.id } : {}) },
    });
    if (res.count === 0) throw new ConflictException('A consulta mudou entretanto. Tente de novo.');
    await this.audit.logEntity(
      user.id,
      next.decision === 'SHORTLISTED' ? 'SHORTLIST' : 'DISMISS',
      AI_AUDIT.TALENT,
      row.id,
      { subjectUserId: userId, hasReason: Boolean(next.reason) },
    );
    return { item: next, pending };
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanConsult(user);
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id, feature: TALENT_FEATURE, createdById: user.id },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Consulta não encontrada.');
    return this.suggestions.feedback(user, id, helpful, comment);
  }

  // ── Comparação lado a lado ─────────────────────────────────────────────────
  async compare(user: CurrentUserData, dto: CompareDto) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const blocked = await this.gate(tenantId);
    if (blocked) return blocked;
    const target = await this.resolveTarget(dto.target);
    const wanted = [...new Set(dto.userIds)].slice(0, TALENT_LIMITS.maxCompare);
    const { refs } = await this.eligiblePeople(user, tenantId);
    // Mesma resposta para «sem acesso» e «sem opt-in»: sem enumeração.
    const people = wanted
      .map(id => refs.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));
    if (people.length < 2) {
      throw new NotFoundException('Escolha pelo menos duas pessoas elegíveis para comparar.');
    }
    const facts = await this.loadFacts(
      people.map(p => p.userId),
      refs,
      target,
    );
    const evals = people.map(p => ({
      ref: p,
      evaluation: evaluatePerson(target.reqs, facts.get(p.userId)),
    }));
    await this.audit.logEntity(user.id, 'COMPARE', AI_AUDIT.TALENT, target.key, {
      people: people.length,
    });
    return {
      ok: true as const,
      target: { type: target.type, title: target.title },
      people: evals.map(e => ({
        ...e.ref,
        fit: e.evaluation.fit,
        band: e.evaluation.band,
        coverage: e.evaluation.coverage,
        factors: e.evaluation.factors,
      })),
      criteria: target.reqs.map(r => ({
        skillId: r.skillId,
        name: r.name,
        requiredLevel: r.requiredLevel,
        mandatory: r.mandatory,
        levels: evals.map(e => ({
          userId: e.ref.userId,
          level:
            [...e.evaluation.strengths, ...e.evaluation.gaps].find(m => m.skillId === r.skillId)
              ?.level ?? 0,
        })),
      })),
      disclaimer: TALENT_DISCLAIMER,
    };
  }

  // ── Talento oculto ─────────────────────────────────────────────────────────
  async hidden(user: CurrentUserData, q: HiddenQueryDto) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const blocked = await this.gate(tenantId);
    if (blocked) return blocked;
    const { refs, optedIn } = await this.eligiblePeople(user, tenantId, q.departmentId);
    const known = [...refs.values()].filter(p => p.currentRoleId !== null);
    if (known.length === 0) {
      await this.audit.logEntity(user.id, 'HIDDEN_TALENT', AI_AUDIT.TALENT, String(user.id), {
        found: 0,
      });
      return {
        ok: true as const,
        items: [],
        evaluated: 0,
        optedInPopulation: optedIn,
        disclaimer: TALENT_DISCLAIMER,
      };
    }
    const [roleRows, skillRows] = await Promise.all([
      this.prisma.careerRole.findMany({
        where: { active: true, skillRequirements: { some: {} } },
        take: 500,
        select: {
          id: true,
          name: true,
          skillRequirements: {
            where: { skill: { active: true } },
            select: {
              skillId: true,
              requiredLevel: true,
              weight: true,
              mandatory: true,
              skill: { select: { name: true } },
            },
          },
        },
      }),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId: { in: known.map(k => k.userId) }, skill: { active: true } },
        select: {
          userId: true,
          skillId: true,
          currentLevel: true,
          managerValidated: true,
          skill: { select: { name: true } },
        },
      }),
    ]);
    const names = new Map<number, string>();
    const roles: RoleReqs[] = roleRows.map(r => ({
      roleId: r.id,
      name: r.name,
      reqs: r.skillRequirements.map(q2 => {
        names.set(q2.skillId, q2.skill.name);
        return {
          skillId: q2.skillId,
          name: q2.skill.name,
          requiredLevel: q2.requiredLevel,
          weight: q2.weight,
          mandatory: q2.mandatory,
        };
      }),
    }));
    const heldBy = new Map<number, HeldSkill[]>();
    for (const s of skillRows) {
      names.set(s.skillId, s.skill.name);
      const list = heldBy.get(s.userId) ?? [];
      list.push({ skillId: s.skillId, level: s.currentLevel, validated: s.managerValidated });
      heldBy.set(s.userId, list);
    }
    const found = discoverHidden(
      known.map(k => ({
        userId: k.userId,
        currentRoleId: k.currentRoleId,
        skills: heldBy.get(k.userId) ?? [],
      })),
      roles,
      names,
    ).slice(0, TALENT_LIMITS.maxHidden);
    await this.audit.logEntity(user.id, 'HIDDEN_TALENT', AI_AUDIT.TALENT, String(user.id), {
      evaluated: known.length,
      found: found.length,
      departmentId: q.departmentId ?? null,
    });
    return {
      ok: true as const,
      evaluated: known.length,
      optedInPopulation: optedIn,
      items: found.map(f => {
        const r = refs.get(f.userId) as PersonRef;
        return {
          userId: f.userId,
          fullName: r.fullName,
          department: r.department,
          position: r.position,
          unusedSkills: f.unusedSkills,
          roles: f.roles,
        };
      }),
      disclaimer: TALENT_DISCLAIMER,
    };
  }

  // ── Grupos de talento (mentoria, desenvolvimento, rotação) ─────────────────
  async pool(user: CurrentUserData, dto: PoolDto) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const blocked = await this.gate(tenantId);
    if (blocked) return blocked;
    const skills = await this.prisma.skill.findMany({
      where: { id: { in: dto.skillIds }, active: true },
      select: { id: true, name: true },
    });
    if (skills.length === 0) throw new NotFoundException('Competências não encontradas.');
    const minLevel = dto.minLevel ?? 3;
    const { refs, optedIn } = await this.eligiblePeople(user, tenantId, dto.departmentId);
    if (refs.size === 0) {
      return {
        ok: true as const,
        insufficientData: true as const,
        reason:
          optedIn === 0
            ? 'Ainda ninguém aceitou ser considerado para oportunidades internas.'
            : 'Não há pessoas elegíveis no seu âmbito que tenham aceitado ser consideradas.',
        disclaimer: TALENT_DISCLAIMER,
      };
    }
    const facts = await this.loadFacts([...refs.keys()], refs, null);
    const picked = selectPool(
      dto.purpose,
      skills.map(s => s.id),
      minLevel,
      [...facts.values()],
      TALENT_LIMITS.maxPool,
    );
    if (picked.length === 0) {
      return {
        ok: true as const,
        insufficientData: true as const,
        reason: 'Ninguém, entre as pessoas elegíveis, cumpre os critérios deste grupo.',
        disclaimer: TALENT_DISCLAIMER,
      };
    }
    const payload: PoolPayload = {
      generatedAt: new Date().toISOString(),
      purpose: dto.purpose,
      skills: skills.map(s => s.name),
      minLevel,
      items: picked.map(p => ({
        ...(() => {
          const r = refs.get(p.userId) as PersonRef;
          return {
            userId: r.userId,
            fullName: r.fullName,
            department: r.department,
            position: r.position,
          };
        })(),
        reason: p.reason,
        metric: p.metric,
        decision: 'PENDING',
      })),
    };
    const label = { MENTORING: 'Mentoria', DEVELOPMENT: 'Desenvolvimento', ROTATION: 'Rotação' }[
      dto.purpose
    ];
    const row = await this.suggestions.create({
      feature: TALENT_FEATURE,
      kind: TALENT_POOL_KIND,
      title: `Grupo de ${label.toLowerCase()}: ${skills.map(s => s.name).join(', ')}`.slice(0, 200),
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale:
        'Selecção por regras sobre níveis de competência, desempenho formal agregado e disponibilidade declarada, só entre pessoas que aceitaram ser consideradas.',
      confidence: 0.6,
      dataCategories: ['skills', 'performance_aggregate', 'training_summary'],
      limitations: TALENT_DISCLAIMER,
      createdById: user.id,
      targetType: 'POOL',
      targetId: `POOL:${dto.purpose}`,
    });
    await this.audit.logEntity(user.id, 'BUILD_POOL', AI_AUDIT.TALENT, row.id, {
      purpose: dto.purpose,
      evaluated: refs.size,
      shown: payload.items.length,
    });
    return {
      ok: true as const,
      insufficientData: false as const,
      suggestionId: row.id,
      payload,
      disclaimer: TALENT_DISCLAIMER,
    };
  }

  // ── Pesquisa por perfil ────────────────────────────────────────────────────
  async search(user: CurrentUserData, q: TalentSearchQueryDto) {
    this.assertCanConsult(user);
    const tenantId = await this.settings.resolveTenantId();
    const catalog = await this.loadCatalog();
    const cq = canonical(q.skill);
    const matched = buildCatalogIndex(catalog)
      .filter(e => e.terms.some(t => t === cq || t.includes(cq) || cq.includes(t)))
      .map(e => e.skill)
      .slice(0, 5);
    await this.audit.logEntity(user.id, 'SEARCH_PROFILE', AI_AUDIT.TALENT, String(user.id), {
      skill: q.skill.slice(0, 80),
      minLevel: q.minLevel ?? null,
      availableOnly: q.availableOnly ?? false,
      departmentId: q.departmentId ?? null,
      matchedSkills: matched.length,
    });
    if (matched.length === 0) return { skills: [], people: [], optedInPopulation: 0 };
    const { refs, optedIn } = await this.eligiblePeople(user, tenantId, q.departmentId);
    if (refs.size === 0)
      return { skills: matched.map(m => m.name), people: [], optedInPopulation: optedIn };
    const facts = await this.loadFacts([...refs.keys()], refs, null);
    const ids = new Set(matched.map(m => m.id));
    const names = new Map(matched.map(m => [m.id, m.name]));
    const people = [...facts.values()]
      .filter(f => !q.availableOnly || f.openToMobility === true)
      .map(f => ({
        f,
        mine: f.skills.filter(s => ids.has(s.skillId) && s.level >= (q.minLevel ?? 1)),
      }))
      .filter(x => x.mine.length > 0)
      .sort(
        (a, b) =>
          Math.max(...b.mine.map(s => s.level)) - Math.max(...a.mine.map(s => s.level)) ||
          a.f.userId - b.f.userId,
      )
      .slice(0, TALENT_LIMITS.maxSearch)
      .map(({ f, mine }) => {
        const r = refs.get(f.userId) as PersonRef;
        return {
          userId: r.userId,
          fullName: r.fullName,
          department: r.department,
          position: r.position,
          availableForMobility: f.openToMobility === true,
          skills: mine.map(s => ({
            name: names.get(s.skillId) ?? `#${s.skillId}`,
            level: s.level,
            validated: s.validated,
          })),
        };
      });
    return { skills: matched.map(m => m.name), people, optedInPopulation: optedIn };
  }

  // ── Auditoria de enviesamento (RH/Admin gera; Auditor lê) ──────────────────
  async generateBiasReport(user: CurrentUserData) {
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const periodEnd = new Date();
    const periodStart = new Date(periodEnd.getTime() - TALENT_LIMITS.windowDays * 86_400_000);
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: TALENT_FEATURE,
        kind: TALENT_CANDIDATES_KIND,
        createdAt: { gte: periodStart },
      },
      select: { payload: true },
      take: 2000,
    });
    const evaluated: { id: number; shown: boolean }[] = [];
    for (const r of rows) {
      const a = (r.payload as unknown as CandidatesPayload).audit;
      if (!a) continue;
      const shown = new Set(a.shown);
      for (const id of a.evaluated) evaluated.push({ id, shown: shown.has(id) });
    }
    const ids = [...new Set(evaluated.map(e => e.id))];
    const users = ids.length
      ? await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            birthDate: true,
            gender: true,
            department: { select: { name: true } },
          },
        })
      : [];
    const byId = new Map(users.map(u => [u.id, u]));
    const obs: BiasObservation[] = [];
    for (const e of evaluated) {
      const u = byId.get(e.id);
      if (!u) continue;
      obs.push({ stage: 'AGE_BAND', group: ageBand(u.birthDate), favourable: e.shown });
      obs.push({ stage: 'GENDER', group: u.gender?.trim() || 'Não indicado', favourable: e.shown });
      obs.push({
        stage: 'DEPARTMENT',
        group: u.department?.name ?? 'Sem departamento',
        favourable: e.shown,
      });
    }
    const report = await this.evaluation.saveBiasReport(
      user.id,
      TALENT_FEATURE,
      { start: periodStart, end: periodEnd },
      obs,
    );
    await this.audit.logEntity(user.id, 'BIAS_REPORT', AI_AUDIT.TALENT, report.id, {
      observations: obs.length,
      flagged: report.flagged,
    });
    return {
      id: report.id,
      createdAt: report.createdAt,
      flagged: report.flagged,
      findings: report.findings,
      note: 'Medição agregada para monitorização. Idade, género e departamento nunca entram no cálculo da aderência. Um grupo assinalado pede revisão humana do processo, não é uma conclusão.',
    };
  }

  async biasReports(user: CurrentUserData) {
    const role = user.role?.name ?? '';
    if (!GLOBAL_ROLES.includes(role) && role !== Role.AUDITOR) {
      throw new ForbiddenException('Sem acesso aos relatórios de enviesamento.');
    }
    const rows = await this.evaluation.listBiasReports(TALENT_FEATURE);
    return {
      items: rows.slice(0, 12).map(r => ({
        id: r.id,
        createdAt: r.createdAt,
        flagged: r.flagged,
        findings: r.findings,
      })),
    };
  }
}
