// src/ai-hr/skills-intelligence/skills-intelligence.service.ts
// 16.5 AI Skills Intelligence. A correspondência com o catálogo `Skill`, o nível, a confiança, o
// mapa da organização e as competências emergentes são calculados pelo servidor
// (skills-logic.ts). A IA só redige justificações e aponta nomes que o catálogo ainda não tem; o
// que devolve é validado contra o catálogo real. Uma competência inferida só passa ao perfil
// (`LegacyEmployeeSkill`) depois de o colaborador — ou a chefia directa — a confirmar, e nunca
// substitui nem altera uma avaliação existente.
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
  AssessmentSource,
  CareerPlanStatus,
  EnrollmentStatus,
  Prisma,
  RecruitmentVacancyStatus,
  SkillType,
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
import { wrapUntrusted } from '../core/ai-privacy';
import { AI_ADMIN_ROLES, AI_AUDIT } from '../core/ai-hr.constants';
import { extractSkillNames } from '../career-recommendations/career-logic';
import {
  SKILLS_CATALOG_KIND,
  SKILLS_CATALOG_PROMPT_KEY,
  SKILLS_CATALOG_PROMPT_SEED,
  SKILLS_DISCLAIMER,
  SKILLS_FEATURE,
  SKILLS_INFERENCE_KIND,
  SKILLS_INFERENCE_PROMPT_KEY,
  SKILLS_INFERENCE_PROMPT_SEED,
  SKILLS_LIMITS,
} from './skills-intelligence.constants';
import {
  CatalogDecisionDto,
  ExtractSkillsDto,
  GenerateCatalogDto,
  MapQueryDto,
  SKILL_SOURCES,
  SearchPeopleQueryDto,
  SkillDecisionDto,
  SkillSourceCode,
} from './skills-intelligence.dto';
import {
  Candidate,
  CatalogIndexEntry,
  CatalogSkill,
  EvidenceSource,
  EvidenceText,
  HolderRow,
  NameCount,
  SkillsMap,
  aggregateSkillsMap,
  buildCandidates,
  buildCatalogIndex,
  canonical,
  cleanSkillName,
  existsInCatalog,
  groupNames,
  newSkillNames,
} from './skills-logic';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;
const ORG_WIDE_ROLES: readonly string[] = [Role.ADMIN, Role.RH, Role.DIRECTOR];
const SKILL_TYPES: readonly string[] = Object.values(SkillType);

export type ItemDecision = 'PENDING' | 'CONFIRMED' | 'DISMISSED';

export interface InferenceItem {
  skillId: number;
  name: string;
  category: string | null;
  level: number;
  maxLevel: number;
  confidence: number;
  why: string;
  evidence: { source: EvidenceSource; label: string }[];
  decision: ItemDecision;
  decidedAt?: string;
  /** Quem decidiu: o próprio ou a chefia directa. */
  decidedBy?: 'SELF' | 'MANAGER';
  confirmedLevel?: number;
  /** Já constava do perfil quando foi decidida: nada foi alterado. */
  note?: 'ALREADY_IN_PROFILE' | 'SKILL_INACTIVE';
}

export interface InferencePayload {
  generatedAt: string;
  aiAvailable: boolean;
  sources: SkillSourceCode[];
  summary: string;
  items: InferenceItem[];
  /** Competências referidas no texto que o catálogo ainda não tem (alimentam a 5.ª funcionalidade). */
  uncatalogued: string[];
}

export interface CatalogItem {
  key: string;
  name: string;
  type: SkillType;
  description: string;
  vacancies: number;
  employees: number;
  decision: 'PENDING' | 'CREATED' | 'DISMISSED';
  createdSkillId?: number;
}

export interface CatalogPayload {
  generatedAt: string;
  aiAvailable: boolean;
  items: CatalogItem[];
}

interface InferenceAiOut {
  summary: string;
  items: { ref: number; why: string }[];
  newSkills: string[];
  confidence: number;
}

interface CatalogAiOut {
  items: { refs: number[]; name: string; type: string; description: string }[];
  confidence: number;
}

const INFERENCE_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 500 },
    items: {
      type: 'array',
      maxItems: 40,
      items: {
        type: 'object',
        props: {
          ref: { type: 'number', min: 1, max: 60 },
          why: { type: 'string', maxLength: 400 },
        },
      },
    },
    newSkills: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 80 } },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

const CATALOG_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    items: {
      type: 'array',
      maxItems: 30,
      items: {
        type: 'object',
        props: {
          refs: { type: 'array', maxItems: 10, items: { type: 'number', min: 1, max: 60 } },
          name: { type: 'string', maxLength: 80 },
          type: { type: 'string', maxLength: 20 },
          description: { type: 'string', maxLength: 300 },
        },
      },
    },
    confidence: { type: 'number', min: 0, max: 1 },
  },
};

export type SkillsGenerateResult =
  | {
      ok: true;
      insufficientData: false;
      suggestionId: string;
      reused: boolean;
      aiAvailable: boolean;
      payload: InferencePayload;
      disclaimer: string;
    }
  | { ok: true; insufficientData: true; reason: string; disclaimer: string }
  | { ok: false; status: AiRunFailure | 'BLOCKED'; message: string };

/** Justificação simples, sem IA: resume as evidências. */
export function fallbackWhy(evidence: readonly { label: string }[]): string {
  const labels = evidence.slice(0, 2).map(e => e.label);
  return labels.length ? `Encontrada em: ${labels.join('; ')}.` : 'Encontrada nos seus dados.';
}

/** Aplica as justificações da IA validando as refs contra a lista que lhe enviámos. */
export function applyAiWhy(
  candidates: readonly Candidate[],
  out: Pick<InferenceAiOut, 'items'>,
): Map<number, string> {
  const why = new Map<number, string>();
  for (const w of out.items) {
    const c = candidates[Math.round(w.ref) - 1];
    const text = String(w.why ?? '')
      .trim()
      .slice(0, 300);
    if (c && text && !why.has(c.skill.id)) why.set(c.skill.id, text);
  }
  return why;
}

const iso = (d: Date): string => d.toISOString();

@Injectable()
export class SkillsIntelligenceService {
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
      throw new ForbiddenException('O perfil de auditoria não pode usar as competências por IA.');
    }
  }

  private assertCanGovern(user: CurrentUserData): void {
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) {
      throw new ForbiddenException('Só o RH e a administração gerem o catálogo de competências.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    await this.prompts.ensureDefault(tenantId, SKILLS_INFERENCE_PROMPT_SEED);
    await this.prompts.ensureDefault(tenantId, SKILLS_CATALOG_PROMPT_SEED);
    this.seeded.add(tenantId);
  }

  private async gate(
    tenantId: string,
  ): Promise<{ blocked: { ok: false; status: 'BLOCKED'; message: string } | null }> {
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(SKILLS_FEATURE, tenantId),
    ]);
    if (s.killSwitch || !feat.enabled) {
      return {
        blocked: {
          ok: false,
          status: 'BLOCKED',
          message: s.killSwitch
            ? 'A IA está desactivada pelo administrador.'
            : 'Esta funcionalidade de IA não está activa.',
        },
      };
    }
    return { blocked: null };
  }

  // ── Visão geral ────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat, pref] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(SKILLS_FEATURE, tenantId),
      this.prisma.aiCareerPreference.findUnique({
        where: { tenantId_userId: { tenantId, userId: user.id } },
        select: { optedIn: true },
      }),
    ]);
    const role = user.role?.name ?? '';
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: role !== Role.AUDITOR,
      canGovern: GLOBAL_ROLES.includes(role),
      canSeeMap: [...ORG_WIDE_ROLES, Role.GESTOR, Role.LIDER].includes(role),
      searchVisibility: pref?.optedIn ?? false,
      disclaimer: SKILLS_DISCLAIMER,
      kpis: await this.kpis(user, tenantId, s.minGroupSize),
    };
  }

  // ── Catálogo e fontes ──────────────────────────────────────────────────────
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

  /** Textos de evidência do próprio colaborador, por fonte escolhida. */
  private async gatherTexts(
    userId: number,
    sources: ReadonlySet<SkillSourceCode>,
    freeText: string | undefined,
  ): Promise<EvidenceText[]> {
    const texts: EvidenceText[] = [];
    if (sources.has('PROFILE')) {
      const u = await this.prisma.user.findUnique({
        where: { id: userId },
        select: {
          profile: { select: { bio: true, interests: true, careerGoals: true } },
          position: { select: { name: true, description: true } },
        },
      });
      const p = u?.profile;
      if (p) {
        const t = [p.bio, ...(p.interests ?? []), p.careerGoals].filter(Boolean).join('. ');
        if (t) texts.push({ source: 'PROFILE', label: 'O seu perfil', text: t });
      }
      if (u?.position) {
        texts.push({
          source: 'PROFILE',
          label: `Cargo: ${u.position.name}`,
          text: [u.position.name, u.position.description].filter(Boolean).join('. '),
        });
      }
    }
    if (sources.has('ROLE')) {
      const plan = await this.prisma.userCareerPlan.findFirst({
        where: {
          userId,
          status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] },
          currentRoleId: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: { currentRole: { select: { name: true, description: true } } },
      });
      const r = plan?.currentRole;
      if (r?.description) {
        texts.push({
          source: 'ROLE',
          label: `Descrição da função: ${r.name}`,
          text: `${r.name}. ${r.description}`,
        });
      }
    }
    if (sources.has('TRAINING')) {
      const rows = await this.prisma.enrollment.findMany({
        where: { userId, status: EnrollmentStatus.COMPLETED, course: { deletedAt: null } },
        orderBy: { completedAt: 'desc' },
        take: SKILLS_LIMITS.maxEvidenceTexts,
        select: {
          course: {
            select: {
              title: true,
              category: true,
              knowledgeArea: true,
              tags: true,
              workloadHours: true,
            },
          },
        },
      });
      for (const r of rows) {
        const c = r.course;
        texts.push({
          source: 'TRAINING',
          label: `Curso concluído: ${c.title}`,
          text: [c.title, c.category, c.knowledgeArea, ...c.tags].filter(Boolean).join(' '),
          hours: c.workloadHours,
        });
      }
    }
    if (sources.has('DOCUMENT')) {
      const docs = await this.prisma.aiDocumentExtraction.findMany({
        where: {
          targetUserId: userId,
          status: 'CONFIRMED',
          sensitive: false,
          docType: { in: ['CERTIFICATE', 'DIPLOMA', 'CV'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          docType: true,
          fields: {
            where: {
              masked: false,
              key: {
                in: [
                  'title',
                  'degree',
                  'issuer',
                  'institution',
                  'hours',
                  'headline',
                  'skills',
                  'education',
                  'experience',
                  'languages',
                ],
              },
            },
            select: { key: true, value: true, correctedValue: true },
          },
        },
      });
      for (const d of docs) {
        const val = (k: string): string | null => {
          const f = d.fields.find(x => x.key === k);
          return (f?.correctedValue ?? f?.value) || null;
        };
        if (d.docType === 'CV') {
          // O CV confirmado alimenta a análise: competências, habilitações, experiência e idiomas.
          const cv = ['headline', 'skills', 'education', 'experience', 'languages']
            .map(val)
            .filter(Boolean)
            .join('. ');
          if (cv) texts.push({ source: 'DOCUMENT', label: 'Currículo (CV)', text: cv });
          continue;
        }
        const title = val('title') ?? val('degree');
        if (!title) continue;
        const hours = Number(val('hours'));
        texts.push({
          source: 'DOCUMENT',
          label: `${d.docType === 'DIPLOMA' ? 'Diploma' : 'Certificado'}: ${title}`,
          text: [title, val('issuer'), val('institution')].filter(Boolean).join(' '),
          hours: Number.isFinite(hours) ? hours : null,
        });
      }
    }
    if (sources.has('TEXT') && freeText?.trim()) {
      texts.push({
        source: 'TEXT',
        label: 'Texto fornecido por si',
        text: freeText.slice(0, SKILLS_LIMITS.maxTextChars),
      });
    }
    return texts;
  }

  // ── Extrair / inferir competências (do próprio) ────────────────────────────
  async extract(user: CurrentUserData, dto: ExtractSkillsDto): Promise<SkillsGenerateResult> {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    const { blocked } = await this.gate(tenantId);
    if (blocked) return blocked;

    const freeText = dto.text?.trim() || undefined;
    if (!dto.refresh && !freeText) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: SKILLS_FEATURE,
          kind: SKILLS_INFERENCE_KIND,
          createdById: user.id,
          status: AiSuggestionStatus.PROPOSED,
          createdAt: { gt: new Date(Date.now() - SKILLS_LIMITS.reuseHours * 3_600_000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        const payload = recent.payload as unknown as InferencePayload;
        return {
          ok: true,
          insufficientData: false,
          suggestionId: recent.id,
          reused: true,
          aiAvailable: payload.aiAvailable,
          payload,
          disclaimer: SKILLS_DISCLAIMER,
        };
      }
    }

    const wanted = new Set<SkillSourceCode>(
      dto.sources?.length ? dto.sources : SKILL_SOURCES.filter(s => s !== 'TEXT' || freeText),
    );
    if (freeText) wanted.add('TEXT');
    const [texts, owned, catalog] = await Promise.all([
      this.gatherTexts(user.id, wanted, freeText),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId: user.id },
        select: { skillId: true },
      }),
      this.loadCatalog(),
    ]);
    const index = buildCatalogIndex(catalog);
    const candidates = buildCandidates(
      texts,
      index,
      new Set(owned.map(o => o.skillId)),
      SKILLS_LIMITS.maxCandidates,
    );
    if (candidates.length === 0 && !freeText) {
      return {
        ok: true,
        insufficientData: true,
        reason:
          texts.length === 0
            ? 'Ainda não há informação suficiente (perfil, formações concluídas ou documentos) para sugerir competências. Pode colar um texto, como um CV ou descrição de projectos, e analisamos.'
            : 'Não encontrámos competências novas do catálogo nos seus dados. As que já tem no perfil não voltam a ser sugeridas.',
        disclaimer: SKILLS_DISCLAIMER,
      };
    }

    // IA: justificações e nomes fora do catálogo. Sem IA, modo degradado.
    let aiAvailable = false;
    let confidence = 0.4;
    let requestLogId: string | undefined;
    let summary = '';
    let whyById = new Map<number, string>();
    let uncatalogued: string[] = [];
    const me = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { fullName: true },
    });
    const out = await this.gateway.run<InferenceAiOut>({
      user,
      feature: SKILLS_FEATURE,
      purpose: 'Justificar competências do catálogo e apontar competências fora do catálogo',
      promptKey: SKILLS_INFERENCE_PROMPT_KEY,
      vars: {
        candidatas: candidates.length
          ? candidates
              .map(
                (c, n) =>
                  `[${n + 1}] ${c.skill.name} | nível sugerido ${c.level} | evidências: ${c.evidence
                    .map(e => e.label)
                    .join('; ')}`,
              )
              .join('\n')
          : 'nenhuma',
        texto: wrapUntrusted(
          'competencias',
          texts
            .map(t => `${t.label}: ${t.text}`)
            .join('\n')
            .slice(0, SKILLS_LIMITS.maxTextChars),
        ),
      },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['skills', 'course_catalog', 'career_roles', 'profile_text'],
      knownNames: me?.fullName ? [me.fullName] : [],
      schema: INFERENCE_SCHEMA,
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
      whyById = applyAiWhy(candidates, out.data);
      uncatalogued = newSkillNames(out.data.newSkills ?? [], index, SKILLS_LIMITS.maxNewNames);
    }
    if (candidates.length === 0 && !aiAvailable) {
      return {
        ok: true,
        insufficientData: true,
        reason:
          'Não foi possível analisar o texto neste momento (a IA não está disponível). Tente de novo mais tarde.',
        disclaimer: SKILLS_DISCLAIMER,
      };
    }

    const items: InferenceItem[] = candidates.map(c => ({
      skillId: c.skill.id,
      name: c.skill.name,
      category: c.skill.category,
      level: c.level,
      maxLevel: c.skill.maxLevel,
      confidence: c.confidence,
      why: whyById.get(c.skill.id) ?? fallbackWhy(c.evidence),
      evidence: c.evidence.map(e => ({ source: e.source, label: e.label })),
      decision: 'PENDING',
    }));
    if (!summary) {
      summary = items.length
        ? `${items.length} competência(s) sugerida(s) a partir dos seus dados.`
        : 'Não há competências novas do catálogo nos seus dados.';
    }
    const payload: InferencePayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable,
      sources: [...wanted],
      summary,
      items,
      uncatalogued,
    };
    const row = await this.suggestions.create({
      feature: SKILLS_FEATURE,
      kind: SKILLS_INFERENCE_KIND,
      title: 'Competências sugeridas',
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale: aiAvailable
        ? 'Competências associadas ao catálogo por regras (nome, sinónimos e etiquetas) a partir do perfil, formações, função e documentos; justificações redigidas por IA e validadas contra o catálogo real.'
        : 'Competências associadas ao catálogo por regras (nome, sinónimos e etiquetas). A IA não esteve disponível: as justificações são simples e geradas por regras.',
      confidence,
      dataCategories: ['skills', 'course_catalog', 'career_roles', 'profile_text'],
      limitations: SKILLS_DISCLAIMER,
      createdById: user.id,
      subjectUserId: user.id,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'EXTRACT', AI_AUDIT.SKILLS, row.id, {
      items: items.length,
      sources: [...wanted],
      withText: Boolean(freeText),
      aiAvailable,
    });
    return {
      ok: true,
      insufficientData: false,
      suggestionId: row.id,
      reused: false,
      aiAvailable,
      payload,
      disclaimer: SKILLS_DISCLAIMER,
    };
  }

  async latest(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: user.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null, disclaimer: SKILLS_DISCLAIMER };
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        payload: row.payload as unknown as InferencePayload,
      },
      disclaimer: SKILLS_DISCLAIMER,
    };
  }

  // ── Confirmar / corrigir / dispensar (colaborador ou chefia directa) ───────
  async decide(
    user: CurrentUserData,
    suggestionId: string,
    skillId: number,
    dto: SkillDecisionDto,
  ) {
    this.assertCanUse(user);
    return this.decideItem(user, suggestionId, skillId, dto, user.id, false);
  }

  async decideForEmployee(
    user: CurrentUserData,
    employeeId: number,
    suggestionId: string,
    skillId: number,
    dto: SkillDecisionDto,
  ) {
    const emp = await this.assertCanSupport(user, employeeId);
    return this.decideItem(user, suggestionId, skillId, dto, emp.id, true);
  }

  private async decideItem(
    actor: CurrentUserData,
    suggestionId: string,
    skillId: number,
    dto: SkillDecisionDto,
    ownerId: number,
    byManager: boolean,
  ) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        id: suggestionId,
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: ownerId,
      },
    });
    if (!row) throw new NotFoundException('Análise de competências não encontrada.');
    if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
      throw new BadRequestException('Esta análise expirou. Gere uma nova.');
    }
    const payload = row.payload as unknown as InferencePayload;
    const item = payload.items.find(i => i.skillId === skillId);
    if (!item) throw new NotFoundException('Competência não encontrada nesta análise.');
    if (item.decision !== 'PENDING') {
      throw new BadRequestException('Esta competência já foi decidida.');
    }

    const now = new Date();
    const decidedBy = byManager ? 'MANAGER' : 'SELF';
    const next: InferenceItem = { ...item, decidedAt: iso(now), decidedBy };
    let create: Prisma.LegacyEmployeeSkillUncheckedCreateInput | null = null;

    if (dto.action === 'DISMISS') {
      next.decision = 'DISMISSED';
    } else {
      const [skill, existing] = await Promise.all([
        this.prisma.skill.findUnique({
          where: { id: skillId },
          select: { active: true, maxLevel: true },
        }),
        this.prisma.legacyEmployeeSkill.findUnique({
          where: { userId_skillId: { userId: ownerId, skillId } },
          select: { id: true },
        }),
      ]);
      if (!skill?.active) {
        next.decision = 'DISMISSED';
        next.note = 'SKILL_INACTIVE';
      } else if (existing) {
        // Nunca altera uma avaliação existente (spec 16.5): só regista que já constava.
        next.decision = 'DISMISSED';
        next.note = 'ALREADY_IN_PROFILE';
      } else {
        const level = Math.min(Math.max(1, dto.level ?? item.level), skill.maxLevel);
        next.decision = 'CONFIRMED';
        next.confirmedLevel = level;
        create = {
          userId: ownerId,
          skillId,
          currentLevel: level,
          source: byManager ? AssessmentSource.MANAGER : AssessmentSource.SELF,
          assessedById: byManager ? actor.id : null,
          managerValidated: byManager,
          assessedAt: now,
          notes: byManager
            ? 'Sugerida por IA e confirmada pela chefia.'
            : 'Sugerida por IA e confirmada pelo colaborador.',
        };
      }
    }

    const items = payload.items.map(i => (i.skillId === skillId ? next : i));
    const pending = items.filter(i => i.decision === 'PENDING').length;
    const confirmed = items.filter(i => i.decision === 'CONFIRMED').length;
    const edited = items.some(
      i =>
        i.decision === 'CONFIRMED' &&
        i.confirmedLevel !== undefined &&
        i.confirmedLevel !== i.level,
    );
    const data: Prisma.AiSuggestionUpdateManyMutationInput = {
      payload: { ...payload, items } as unknown as Prisma.InputJsonValue,
    };
    if (pending === 0) {
      data.status = confirmed
        ? edited
          ? AiSuggestionStatus.EDITED
          : AiSuggestionStatus.ACCEPTED
        : AiSuggestionStatus.REJECTED;
      data.decidedAt = now;
    }
    await this.prisma.$transaction(async tx => {
      // Bloqueio optimista: duas decisões em simultâneo não se sobrepõem.
      const res = await tx.aiSuggestion.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { ...data, ...(pending === 0 ? { decidedById: actor.id } : {}) },
      });
      if (res.count === 0)
        throw new ConflictException('A análise mudou entretanto. Tente de novo.');
      if (create) await tx.legacyEmployeeSkill.create({ data: create });
    });
    await this.audit.logEntity(
      actor.id,
      next.decision === 'CONFIRMED' ? 'CONFIRM_SKILL' : 'DISMISS_SKILL',
      AI_AUDIT.SKILLS,
      row.id,
      { skillId, ownerId, by: decidedBy, level: next.confirmedLevel, note: next.note },
    );
    return { item: next, pending };
  }

  async feedback(user: CurrentUserData, id: string, helpful: boolean, comment?: string) {
    this.assertCanUse(user);
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id, feature: SKILLS_FEATURE, createdById: user.id },
    });
    if (!row) throw new NotFoundException('Análise não encontrada.');
    return this.suggestions.feedback(user, id, helpful, comment);
  }

  // ── Chefia directa e RH/Admin ──────────────────────────────────────────────
  /** Mesma resposta para «não existe» e «sem acesso»: sem enumeração. */
  private async assertCanSupport(user: CurrentUserData, employeeId: number) {
    this.assertCanUse(user);
    const emp = await this.prisma.user.findUnique({
      where: { id: employeeId },
      select: { id: true, managerId: true, fullName: true },
    });
    const global = GLOBAL_ROLES.includes(user.role?.name ?? '');
    if (!emp || (!global && emp.managerId !== user.id)) {
      throw new NotFoundException('Não há competências disponíveis para este colaborador.');
    }
    return emp;
  }

  async supportedTeam(user: CurrentUserData) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const team = await this.prisma.user.findMany({
      where: { managerId: user.id, active: true },
      select: { id: true, fullName: true },
      take: 500,
    });
    if (team.length === 0) return { items: [] };
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: { in: team.map(t => t.id) },
        status: AiSuggestionStatus.PROPOSED,
      },
      orderBy: { createdAt: 'desc' },
      select: { createdById: true, createdAt: true, payload: true },
    });
    const pending = new Map<number, { pending: number; at: Date }>();
    for (const r of rows) {
      if (r.createdById === null || pending.has(r.createdById)) continue;
      const p = r.payload as unknown as InferencePayload;
      pending.set(r.createdById, {
        pending: p.items.filter(i => i.decision === 'PENDING').length,
        at: r.createdAt,
      });
    }
    return {
      items: team.map(t => ({
        userId: t.id,
        fullName: t.fullName,
        pendingItems: pending.get(t.id)?.pending ?? 0,
        lastGeneratedAt: pending.get(t.id)?.at ?? null,
      })),
    };
  }

  async supportedByEmployee(user: CurrentUserData, employeeId: number) {
    const emp = await this.assertCanSupport(user, employeeId);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: emp.id,
      },
      orderBy: { createdAt: 'desc' },
    });
    await this.audit.logEntity(user.id, 'VIEW_SUPPORT', AI_AUDIT.SKILLS, String(emp.id), {});
    if (!row) return { suggestion: null, disclaimer: SKILLS_DISCLAIMER };
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: row.payload as unknown as InferencePayload,
      },
      disclaimer: SKILLS_DISCLAIMER,
    };
  }

  // ── Mapa agregado da organização ───────────────────────────────────────────
  async map(user: CurrentUserData, q: MapQueryDto): Promise<SkillsMap & { scope: string }> {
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
      take: SKILLS_LIMITS.teamMaxPeople,
    });
    const ids = people.map(p => p.id);
    await this.audit.logEntity(user.id, 'VIEW_MAP', AI_AUDIT.SKILLS, String(user.id), { scope });
    const empty: SkillsMap = {
      suppressed: true,
      minGroupSize: s.minGroupSize,
      population: 0,
      catalogCoveragePercent: null,
      coverage: [],
      gaps: [],
      emerging: [],
      hiddenSkills: 0,
    };
    if (ids.length < s.minGroupSize) return { ...empty, scope };

    const [catalog, rows, plans] = await Promise.all([
      this.prisma.skill.findMany({ where: { active: true }, select: { id: true, name: true } }),
      this.prisma.legacyEmployeeSkill.findMany({
        where: { userId: { in: ids } },
        select: {
          userId: true,
          skillId: true,
          currentLevel: true,
          managerValidated: true,
          createdAt: true,
        },
      }),
      this.prisma.userCareerPlan.findMany({
        where: {
          userId: { in: ids },
          status: { in: [CareerPlanStatus.ACTIVE, CareerPlanStatus.DRAFT] },
          currentRoleId: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: { userId: true, currentRoleId: true },
      }),
    ]);
    const roleOf = new Map<number, number>();
    for (const p of plans) {
      if (!roleOf.has(p.userId) && p.currentRoleId) roleOf.set(p.userId, p.currentRoleId);
    }
    const reqRows = roleOf.size
      ? await this.prisma.roleSkillRequirement.findMany({
          where: { careerRoleId: { in: [...new Set(roleOf.values())] }, skill: { active: true } },
          select: { careerRoleId: true, skillId: true, requiredLevel: true },
        })
      : [];
    const requirements = new Map<number, { skillId: number; requiredLevel: number }[]>();
    for (const r of reqRows) {
      if (r.careerRoleId === null) continue;
      const list = requirements.get(r.careerRoleId) ?? [];
      list.push({ skillId: r.skillId, requiredLevel: r.requiredLevel });
      requirements.set(r.careerRoleId, list);
    }
    const holders: HolderRow[] = rows.map(r => ({
      userId: r.userId,
      skillId: r.skillId,
      level: r.currentLevel,
      validated: r.managerValidated,
      createdAt: r.createdAt,
    }));
    const result = aggregateSkillsMap({
      population: ids.length,
      minGroupSize: s.minGroupSize,
      catalog,
      holders,
      demand: { roleOf, requirements },
    });
    return { ...result, scope };
  }

  // ── Pesquisa de pessoas por competência (só quem optou por visibilidade) ───
  async searchPeople(user: CurrentUserData, q: SearchPeopleQueryDto) {
    this.assertCanUse(user);
    const tenantId = await this.settings.resolveTenantId();
    const catalog = await this.loadCatalog();
    const index = buildCatalogIndex(catalog);
    const cq = canonical(q.skill);
    const matched = index
      .filter(e => e.terms.some(t => t === cq || t.includes(cq) || cq.includes(t)))
      .map(e => e.skill)
      .slice(0, 5);
    await this.audit.logEntity(user.id, 'SEARCH_PEOPLE', AI_AUDIT.SKILLS, String(user.id), {
      skill: q.skill.slice(0, 80),
      minLevel: q.minLevel ?? null,
      departmentId: q.departmentId ?? null,
      matchedSkills: matched.length,
    });
    if (matched.length === 0) return { skills: [], people: [], optedInPopulation: 0 };

    const prefs = await this.prisma.aiCareerPreference.findMany({
      where: { tenantId, optedIn: true },
      select: { userId: true },
      take: 10_000,
    });
    const optedIds = prefs.map(p => p.userId);
    if (optedIds.length === 0) {
      return { skills: matched.map(m => m.name), people: [], optedInPopulation: 0 };
    }
    const rows = await this.prisma.legacyEmployeeSkill.findMany({
      where: {
        skillId: { in: matched.map(m => m.id) },
        userId: { in: optedIds },
        currentLevel: { gte: q.minLevel ?? 1 },
        user: { active: true, ...(q.departmentId ? { departmentId: q.departmentId } : {}) },
      },
      orderBy: [{ currentLevel: 'desc' }, { managerValidated: 'desc' }],
      take: SKILLS_LIMITS.searchMax * 4,
      select: {
        userId: true,
        currentLevel: true,
        managerValidated: true,
        skill: { select: { name: true } },
        user: {
          select: {
            id: true,
            fullName: true,
            department: { select: { name: true } },
            position: { select: { name: true } },
          },
        },
      },
    });
    const people = new Map<
      number,
      {
        userId: number;
        fullName: string;
        department: string | null;
        position: string | null;
        skills: { name: string; level: number; validated: boolean }[];
      }
    >();
    for (const r of rows) {
      const cur = people.get(r.userId) ?? {
        userId: r.user.id,
        fullName: r.user.fullName,
        department: r.user.department?.name ?? null,
        position: r.user.position?.name ?? null,
        skills: [],
      };
      cur.skills.push({
        name: r.skill.name,
        level: r.currentLevel,
        validated: r.managerValidated,
      });
      people.set(r.userId, cur);
    }
    return {
      skills: matched.map(m => m.name),
      people: [...people.values()].slice(0, SKILLS_LIMITS.searchMax),
      optedInPopulation: optedIds.length,
    };
  }

  // ── Sugestões de novas competências para o catálogo (RH/Admin) ─────────────
  async generateCatalog(user: CurrentUserData, dto: GenerateCatalogDto) {
    this.assertCanUse(user);
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    await this.ensurePrompts(tenantId);
    const { blocked } = await this.gate(tenantId);
    if (blocked) return blocked;
    const s = await this.settings.get(tenantId);

    if (!dto.refresh) {
      const recent = await this.prisma.aiSuggestion.findFirst({
        where: {
          tenantId,
          feature: SKILLS_FEATURE,
          kind: SKILLS_CATALOG_KIND,
          status: AiSuggestionStatus.PROPOSED,
          createdAt: { gt: new Date(Date.now() - SKILLS_LIMITS.reuseHours * 3_600_000) },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (recent) {
        return {
          ok: true as const,
          empty: false as const,
          reused: true,
          suggestionId: recent.id,
          payload: recent.payload as unknown as CatalogPayload,
        };
      }
    }

    const catalog = await this.loadCatalog();
    const index = buildCatalogIndex(catalog);
    const since = new Date(Date.now() - 180 * 86_400_000);
    const vacancies = await this.prisma.vacancy.findMany({
      where: {
        tenantId,
        status: {
          in: [
            RecruitmentVacancyStatus.PUBLISHED,
            RecruitmentVacancyStatus.PAUSED,
            RecruitmentVacancyStatus.CLOSED,
            RecruitmentVacancyStatus.FILLED,
          ],
        },
        updatedAt: { gt: since },
      },
      select: {
        technicalSkills: true,
        behavioralSkills: true,
        languages: true,
        mandatoryRequirements: true,
        desirableRequirements: true,
      },
      orderBy: { updatedAt: 'desc' },
      take: 300,
    });
    const vacancyEntries: { name: string; hint?: NameCount['hint'] }[] = [];
    for (const v of vacancies) {
      const seen = new Set<string>();
      const push = (names: string[], hint?: NameCount['hint']) => {
        for (const n of names) {
          const key = canonical(n);
          if (seen.has(key)) continue;
          seen.add(key);
          vacancyEntries.push({ name: n, hint });
        }
      };
      push(extractSkillNames(v.technicalSkills), 'TECHNICAL');
      push(extractSkillNames(v.behavioralSkills), 'BEHAVIORAL');
      push(languageNames(v.languages), 'LANGUAGE');
      push(extractSkillNames(v.mandatoryRequirements));
      push(extractSkillNames(v.desirableRequirements));
    }
    const fromVacancies = groupNames(vacancyEntries).filter(n => !existsInCatalog(n.name, index));

    // Nomes que os colaboradores referiram nos seus textos: só os que aparecem em pelo menos
    // «grupo mínimo» pessoas diferentes, para nunca identificar alguém.
    const analyses = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdAt: { gt: new Date(Date.now() - SKILLS_LIMITS.windowDays * 86_400_000) },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdById: true, payload: true },
      take: 2000,
    });
    const perPerson = new Set<number>();
    const empEntries: { name: string }[] = [];
    for (const a of analyses) {
      if (a.createdById === null || perPerson.has(a.createdById)) continue;
      perPerson.add(a.createdById);
      for (const n of (a.payload as unknown as InferencePayload).uncatalogued ?? []) {
        empEntries.push({ name: n });
      }
    }
    const fromEmployees = groupNames(empEntries).filter(
      n => n.count >= s.minGroupSize && !existsInCatalog(n.name, index),
    );

    const merged = mergeCounts(fromVacancies, fromEmployees).slice(
      0,
      SKILLS_LIMITS.catalogMaxItems,
    );
    if (merged.length === 0) {
      return { ok: true as const, empty: true as const, reused: false };
    }

    let aiAvailable = false;
    let confidence = 0.4;
    let requestLogId: string | undefined;
    let items: CatalogItem[] = merged.map(m => ({
      key: canonical(m.name),
      name: m.name,
      type: (m.hint as SkillType | undefined) ?? SkillType.TECHNICAL,
      description: '',
      vacancies: m.vacancies,
      employees: m.employees,
      decision: 'PENDING',
    }));
    const out = await this.gateway.run<CatalogAiOut>({
      user,
      feature: SKILLS_FEATURE,
      purpose: 'Normalizar nomes de competências candidatas ao catálogo',
      promptKey: SKILLS_CATALOG_PROMPT_KEY,
      vars: {
        candidatas: wrapUntrusted(
          'catalogo',
          merged
            .map(
              (m, n) =>
                `[${n + 1}] ${m.name} | vagas ${m.vacancies} | colaboradores ${m.employees}`,
            )
            .join('\n'),
        ),
      },
      dataClass: AiDataClass.AGGREGATED,
      dataCategories: ['skill_names', 'vacancy_requirements'],
      schema: CATALOG_SCHEMA,
      maxTokens: 1500,
      temperature: 0.2,
    });
    if (!aiFailed(out)) {
      aiAvailable = true;
      confidence = out.data.confidence;
      requestLogId = out.requestLogId || undefined;
      items = applyCatalogAi(merged, out.data, index) ?? items;
    }
    const payload: CatalogPayload = {
      generatedAt: new Date().toISOString(),
      aiAvailable,
      items,
    };
    const row = await this.suggestions.create({
      feature: SKILLS_FEATURE,
      kind: SKILLS_CATALOG_KIND,
      title: 'Competências propostas para o catálogo',
      payload: payload as unknown as Prisma.InputJsonValue,
      rationale:
        'Nomes encontrados em vagas e em textos de colaboradores (só agregados) que o catálogo ainda não tem; a IA unifica variações e propõe o tipo. Nada entra no catálogo sem decisão do RH.',
      confidence,
      dataCategories: ['skill_names', 'vacancy_requirements'],
      limitations: 'O RH decide se cada competência entra no catálogo.',
      createdById: user.id,
      requestLogId,
    });
    await this.audit.logEntity(user.id, 'GENERATE_CATALOG', AI_AUDIT.SKILLS, row.id, {
      items: items.length,
      aiAvailable,
    });
    return {
      ok: true as const,
      empty: false as const,
      reused: false,
      suggestionId: row.id,
      payload,
    };
  }

  async latestCatalog(user: CurrentUserData) {
    this.assertCanUse(user);
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { tenantId, feature: SKILLS_FEATURE, kind: SKILLS_CATALOG_KIND },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return { suggestion: null };
    return {
      suggestion: {
        id: row.id,
        status: row.status,
        createdAt: row.createdAt,
        payload: row.payload as unknown as CatalogPayload,
      },
    };
  }

  async decideCatalog(
    user: CurrentUserData,
    suggestionId: string,
    key: string,
    dto: CatalogDecisionDto,
  ) {
    this.assertCanUse(user);
    this.assertCanGovern(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.aiSuggestion.findFirst({
      where: { id: suggestionId, tenantId, feature: SKILLS_FEATURE, kind: SKILLS_CATALOG_KIND },
    });
    if (!row) throw new NotFoundException('Proposta não encontrada.');
    const payload = row.payload as unknown as CatalogPayload;
    const item = payload.items.find(i => i.key === key);
    if (!item) throw new NotFoundException('Competência não encontrada nesta proposta.');
    if (item.decision !== 'PENDING') throw new BadRequestException('Este item já foi decidido.');

    const next: CatalogItem = { ...item };
    let createdName: string | null = null;
    if (dto.action === 'DISMISS') {
      next.decision = 'DISMISSED';
    } else {
      const name = cleanSkillName(dto.name ?? item.name);
      if (!name) throw new BadRequestException('Nome de competência inválido.');
      const type = dto.type ?? item.type;
      if (!SKILL_TYPES.includes(type))
        throw new BadRequestException('Tipo de competência inválido.');
      const index = buildCatalogIndex(await this.loadCatalog());
      if (existsInCatalog(name, index)) {
        throw new ConflictException('Esta competência (ou um sinónimo) já existe no catálogo.');
      }
      try {
        const created = await this.prisma.skill.create({
          data: {
            name,
            description: item.description || null,
            type: type,
            active: true,
            tags: [],
          },
          select: { id: true },
        });
        next.decision = 'CREATED';
        next.createdSkillId = created.id;
        createdName = name;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
          throw new ConflictException('Já existe uma competência com este nome.');
        }
        throw e;
      }
    }
    const items = payload.items.map(i => (i.key === key ? next : i));
    const pending = items.filter(i => i.decision === 'PENDING').length;
    const created = items.some(i => i.decision === 'CREATED');
    await this.prisma.aiSuggestion.update({
      where: { id: row.id },
      data: {
        payload: { ...payload, items } as unknown as Prisma.InputJsonValue,
        ...(pending === 0
          ? {
              status: created ? AiSuggestionStatus.ACCEPTED : AiSuggestionStatus.REJECTED,
              decidedById: user.id,
              decidedAt: new Date(),
            }
          : {}),
      },
    });
    await this.audit.logEntity(
      user.id,
      next.decision === 'CREATED' ? 'CATALOG_CREATE_SKILL' : 'CATALOG_DISMISS',
      AI_AUDIT.SKILLS,
      row.id,
      { key, name: createdName, skillId: next.createdSkillId },
    );
    return { item: next, pending };
  }

  // ── KPIs (agregados; suprimidos abaixo do grupo mínimo) ────────────────────
  private async kpis(user: CurrentUserData, tenantId: string, minGroupSize: number) {
    const own = await this.prisma.aiSuggestion.count({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: user.id,
      },
    });
    const base = { ownAnalyses: own };
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) return base;

    const since = new Date(Date.now() - SKILLS_LIMITS.windowDays * 86_400_000);
    const rows = await this.prisma.aiSuggestion.findMany({
      where: {
        tenantId,
        feature: SKILLS_FEATURE,
        kind: SKILLS_INFERENCE_KIND,
        createdById: { not: null },
        createdAt: { gt: since },
      },
      select: { createdById: true, payload: true },
      take: 2000,
    });
    const people = new Set<number>();
    let proposed = 0;
    let confirmed = 0;
    let dismissed = 0;
    for (const r of rows) {
      if (r.createdById !== null) people.add(r.createdById);
      for (const i of (r.payload as unknown as InferencePayload).items ?? []) {
        proposed += 1;
        if (i.decision === 'CONFIRMED') confirmed += 1;
        else if (i.decision === 'DISMISSED' && i.note !== 'ALREADY_IN_PROFILE') dismissed += 1;
      }
    }
    const [activeSkills, totals, recents] = await Promise.all([
      this.prisma.skill.count({ where: { active: true } }),
      this.prisma.legacyEmployeeSkill.groupBy({ by: ['skillId'], _count: { _all: true } }),
      this.prisma.legacyEmployeeSkill.groupBy({
        by: ['skillId'],
        where: { createdAt: { gt: since } },
        _count: { _all: true },
      }),
    ]);
    const total = new Map(totals.map(t => [t.skillId, t._count._all]));
    const emerging = recents.filter(r => {
      const all = total.get(r.skillId) ?? 0;
      return r._count._all >= minGroupSize && all > 0 && r._count._all / all >= 0.3;
    }).length;
    const decided = confirmed + dismissed;
    const suppressed = people.size < minGroupSize;
    return {
      ...base,
      suppressed,
      minGroupSize,
      ...(suppressed
        ? {}
        : {
            employeesAnalysed: people.size,
            skillsExtracted: proposed,
            confirmationPercent: decided ? Math.round((confirmed / decided) * 100) : null,
          }),
      catalogCoveragePercent: activeSkills
        ? Math.round((totals.length / activeSkills) * 100)
        : null,
      emergingSkills: emerging,
    };
  }
}

/** `languages` pode ser lista de textos ou de {language|name, level}. */
export function languageNames(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item === 'string') out.push(item);
    else if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      const v = o.language ?? o.name ?? o.title;
      if (typeof v === 'string') out.push(v);
    }
  }
  return out.map(s => s.trim()).filter(Boolean);
}

export interface MergedName {
  name: string;
  vacancies: number;
  employees: number;
  hint?: NameCount['hint'];
}

/** Junta as contagens de vagas e de colaboradores pela forma canónica do nome. */
export function mergeCounts(
  vacancies: readonly NameCount[],
  employees: readonly NameCount[],
): MergedName[] {
  const map = new Map<string, MergedName>();
  for (const v of vacancies) {
    map.set(canonical(v.name), { name: v.name, vacancies: v.count, employees: 0, hint: v.hint });
  }
  for (const e of employees) {
    const key = canonical(e.name);
    const cur = map.get(key);
    if (cur) cur.employees = e.count;
    else map.set(key, { name: e.name, vacancies: 0, employees: e.count, hint: e.hint });
  }
  return [...map.values()].sort(
    (a, b) =>
      b.vacancies + b.employees - (a.vacancies + a.employees) || a.name.localeCompare(b.name, 'pt'),
  );
}

/**
 * Valida a saída da IA contra a lista enviada: refs inventadas ignoradas, nomes limpos e fora do
 * catálogo, tipo dentro do enum. Devolve null se nada aproveitável (usa-se o modo degradado).
 */
export function applyCatalogAi(
  merged: readonly MergedName[],
  out: Pick<CatalogAiOut, 'items'>,
  index: readonly CatalogIndexEntry[],
): CatalogItem[] | null {
  const used = new Set<number>();
  const items: CatalogItem[] = [];
  const keys = new Set<string>();
  for (const it of out.items) {
    const refs = [...new Set(it.refs.map(r => Math.round(r) - 1))].filter(
      r => r >= 0 && r < merged.length && !used.has(r),
    );
    if (refs.length === 0) continue;
    const name = cleanSkillName(String(it.name ?? ''));
    if (!name || existsInCatalog(name, index)) continue;
    const key = canonical(name);
    if (keys.has(key)) continue;
    keys.add(key);
    refs.forEach(r => used.add(r));
    items.push({
      key,
      name,
      type: SKILL_TYPES.includes(it.type)
        ? (it.type as SkillType)
        : (merged[refs[0]].hint ?? SkillType.TECHNICAL),
      description: String(it.description ?? '')
        .trim()
        .slice(0, 300),
      vacancies: refs.reduce((s, r) => s + merged[r].vacancies, 0),
      employees: refs.reduce((s, r) => s + merged[r].employees, 0),
      decision: 'PENDING',
    });
  }
  // Candidatas que a IA não agrupou continuam disponíveis, sem descrição.
  merged.forEach((m, i) => {
    const key = canonical(m.name);
    if (used.has(i) || keys.has(key)) return;
    keys.add(key);
    items.push({
      key,
      name: m.name,
      type: m.hint ?? SkillType.TECHNICAL,
      description: '',
      vacancies: m.vacancies,
      employees: m.employees,
      decision: 'PENDING',
    });
  });
  return items.length ? items : null;
}
