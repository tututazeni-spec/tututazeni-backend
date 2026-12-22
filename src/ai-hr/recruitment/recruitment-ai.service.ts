// src/ai-hr/recruitment/recruitment-ai.service.ts
// 16.2 AI Recruitment: governação da triagem (KPIs, relatório de enviesamento agregado),
// geração assistida (vaga, perguntas, grelha, mensagens, resumo de entrevista) e organização
// (duplicados, agrupamento, etiquetas e sugestão de etapa). A IA nunca aprova, rejeita nem move
// candidatos: cada texto gerado é uma sugestão que o recrutador aceita, edita ou rejeita.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AiDataClass, AiSuggestion, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AuditService } from '../../common/services/audit.service';
import { AiGatewayService, aiFailed } from '../core/ai-gateway.service';
import { AiSettingsService } from '../core/ai-settings.service';
import { AiPromptsService } from '../core/ai-prompts.service';
import { AiSuggestionsService } from '../core/ai-suggestions.service';
import { JsonSchema } from '../core/ai-output';
import { AI_ADMIN_ROLES, AI_AUDIT } from '../core/ai-hr.constants';
import {
  CANDIDATE_AI_NOTICE,
  GENERATE_PROMPT_KEY,
  GENERATE_PROMPT_SEED,
  GenerateKind,
  INTERVIEW_PROMPT_KEY,
  INTERVIEW_PROMPT_SEED,
  MESSAGE_PROMPT_KEY,
  MESSAGE_PROMPT_SEED,
  MessagePurpose,
  RECRUITMENT_DISCLAIMER,
  RECRUITMENT_FEATURE,
  RECRUITMENT_LIMITS,
  SCREENING_PROMPT_SEED,
} from './recruitment-ai.constants';
import {
  BiasInput,
  biasReport,
  findDuplicates,
  groupBySkills,
  mentionsProtected,
  stageHint,
  stripProtectedLines,
  suggestTags,
} from './recruitment-ai.logic';
import { GenerateTextDto, InterviewSummaryDto, MessageDraftDto } from './recruitment-ai.dto';

const GLOBAL_ROLES: readonly string[] = AI_ADMIN_ROLES;

const TASKS: Readonly<Record<GenerateKind, string>> = {
  VACANCY_DESCRIPTION:
    'Redige uma descrição de vaga atractiva: um item «Sobre a função», um «Responsabilidades» e um «Requisitos», só com base nos dados.',
  ANNOUNCEMENT:
    'Redige um anúncio curto para divulgação: um item «Título» e um item «Texto do anúncio».',
  ELIMINATORY_QUESTIONS:
    'Propõe 3 a 6 perguntas eliminatórias objectivas (resposta Sim/Não ou factual) ligadas apenas aos requisitos obrigatórios. Em «hint» indica a resposta esperada.',
  INTERVIEW_QUESTIONS:
    'Propõe 6 a 10 perguntas de entrevista comportamentais e técnicas. Em «title» a competência avaliada, em «text» a pergunta e em «hint» o que ouvir na resposta.',
  SCORECARD:
    'Propõe uma grelha de avaliação com 4 a 7 critérios. Em «title» o critério, em «text» a descrição do que avaliar e em «hint» o peso sugerido (%), somando 100.',
};

const MESSAGE_GOALS: Readonly<Record<MessagePurpose, string>> = {
  ACKNOWLEDGE: 'Confirmar a recepção da candidatura e explicar o que se segue.',
  INVITE_INTERVIEW:
    'Convidar para uma entrevista (sem inventar data nem local: deixa [data] e [local]).',
  NEXT_STEPS: 'Informar que a candidatura continua em análise e quais são os próximos passos.',
  FEEDBACK_UNSUCCESSFUL:
    'Comunicar com respeito que, neste momento, não se avança com a candidatura, sem inventar motivos.',
};

const KIND_TITLES: Readonly<Record<GenerateKind, string>> = {
  VACANCY_DESCRIPTION: 'Descrição de vaga',
  ANNOUNCEMENT: 'Anúncio',
  ELIMINATORY_QUESTIONS: 'Perguntas eliminatórias',
  INTERVIEW_QUESTIONS: 'Perguntas de entrevista',
  SCORECARD: 'Grelha de avaliação',
};

const PURPOSE_TITLES: Readonly<Record<MessagePurpose, string>> = {
  ACKNOWLEDGE: 'confirmação de recepção',
  INVITE_INTERVIEW: 'convite para entrevista',
  NEXT_STEPS: 'próximos passos',
  FEEDBACK_UNSUCCESSFUL: 'comunicação de não seguimento',
};

const GENERATE_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 600 },
    items: {
      type: 'array',
      maxItems: 12,
      items: {
        type: 'object',
        props: {
          title: { type: 'string', maxLength: 160 },
          text: { type: 'string', maxLength: 2500 },
          hint: { type: 'string', maxLength: 400 },
        },
        optional: ['hint'],
      },
    },
    confidence: { type: 'number', min: 0, max: 1 },
  },
  optional: ['summary', 'confidence'],
};
const MESSAGE_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    subject: { type: 'string', maxLength: 200 },
    body: { type: 'string', maxLength: 3000 },
  },
};
const INTERVIEW_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    summary: { type: 'string', maxLength: 1500 },
    strengths: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
    concerns: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
    followUps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
  },
};

interface GenerateOut {
  summary?: string;
  items: { title: string; text: string; hint?: string }[];
  confidence?: number;
}
interface MessageOut {
  subject: string;
  body: string;
}
interface InterviewOut {
  summary: string;
  strengths: string[];
  concerns: string[];
  followUps: string[];
}

const list = (x: Prisma.JsonValue | null | undefined): string[] =>
  Array.isArray(x) ? (x as unknown[]).map(String).filter(Boolean) : [];

function toView(s: AiSuggestion) {
  return {
    id: s.id,
    kind: s.kind,
    title: s.title,
    payload: s.payload,
    rationale: s.rationale,
    confidence: s.confidence,
    limitations: s.limitations,
    status: s.status,
    createdAt: s.createdAt,
  };
}

@Injectable()
export class RecruitmentAiService {
  private readonly seeded = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: AiGatewayService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly audit: AuditService,
  ) {}

  private assertAdmin(user: CurrentUserData): void {
    if (!GLOBAL_ROLES.includes(user.role?.name ?? '')) {
      throw new ForbiddenException('Só o RH ou o administrador usam a IA de recrutamento.');
    }
  }

  private async ensurePrompts(tenantId: string): Promise<void> {
    if (this.seeded.has(tenantId)) return;
    for (const seed of [
      SCREENING_PROMPT_SEED,
      GENERATE_PROMPT_SEED,
      MESSAGE_PROMPT_SEED,
      INTERVIEW_PROMPT_SEED,
    ]) {
      await this.prompts.ensureDefault(tenantId, seed);
    }
    this.seeded.add(tenantId);
  }

  private async assertActive(): Promise<string> {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(RECRUITMENT_FEATURE, tenantId),
    ]);
    if (s.killSwitch) throw new ForbiddenException('A IA está desactivada pelo administrador.');
    if (!feat.enabled) throw new ForbiddenException('A IA de recrutamento não está activa.');
    await this.ensurePrompts(tenantId);
    return tenantId;
  }

  // ── Governação ─────────────────────────────────────────────────────────────
  async overview(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.settings.get(tenantId),
      this.settings.getFeature(RECRUITMENT_FEATURE, tenantId),
    ]);
    const role = user.role?.name ?? '';
    return {
      enabled: feat.enabled && !s.killSwitch,
      killSwitch: s.killSwitch,
      canUse: GLOBAL_ROLES.includes(role),
      readOnly: role === 'AUDITOR',
      disclaimer: RECRUITMENT_DISCLAIMER,
      candidateNotice: CANDIDATE_AI_NOTICE,
      minGroupSize: s.minGroupSize,
      kpis: await this.kpis(tenantId),
      lastBiasReport: await this.lastBias(tenantId),
    };
  }

  private async kpis(tenantId: string) {
    const since = new Date(Date.now() - RECRUITMENT_LIMITS.windowDays * 86_400_000);
    const rows = await this.prisma.cvScreening.findMany({
      where: { tenantId, createdAt: { gte: since } },
      select: { status: true, score: true, overriddenScore: true },
      take: 20_000,
    });
    const done = rows.filter(r => r.status === 'COMPLETED');
    const overridden = done.filter(
      r => r.overriddenScore !== null && r.overriddenScore !== r.score,
    ).length;
    const gap = done.filter(r => r.overriddenScore !== null && r.score !== null);
    const avgGap = gap.length
      ? Math.round(gap.reduce((n, r) => n + Math.abs(r.overriddenScore - r.score), 0) / gap.length)
      : null;
    return {
      windowDays: RECRUITMENT_LIMITS.windowDays,
      processed: done.length,
      failed: rows.filter(r => r.status === 'FAILED').length,
      overridden,
      agreementPct: done.length
        ? Math.round(((done.length - overridden) / done.length) * 100)
        : null,
      avgScoreGap: avgGap,
      estimatedMinutesSaved: done.length * RECRUITMENT_LIMITS.minutesSavedPerScreening,
    };
  }

  private async lastBias(tenantId: string) {
    const r = await this.prisma.aiBiasReport.findFirst({
      where: { tenantId, feature: RECRUITMENT_FEATURE },
      orderBy: { createdAt: 'desc' },
    });
    return r
      ? { id: r.id, createdAt: r.createdAt, flagged: r.flagged, findings: r.findings }
      : null;
  }

  /** Gera e guarda o relatório de enviesamento (agregado; grupos pequenos suprimidos). */
  async generateBiasReport(user: CurrentUserData) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const periodEnd = new Date();
    const periodStart = new Date(periodEnd.getTime() - RECRUITMENT_LIMITS.windowDays * 86_400_000);
    const rows = await this.prisma.cvScreening.findMany({
      where: { tenantId, status: 'COMPLETED', createdAt: { gte: periodStart } },
      orderBy: { createdAt: 'desc' },
      select: {
        applicationId: true,
        score: true,
        overriddenScore: true,
        application: {
          select: {
            status: true,
            stage: { select: { order: true, name: true } },
            candidate: { select: { birthDate: true, nationality: true } },
          },
        },
      },
      take: 20_000,
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.applicationId)) latest.set(r.applicationId, r);
    const inputs: BiasInput[] = [...latest.values()].map(r => ({
      birthDate: r.application.candidate.birthDate,
      nationality: r.application.candidate.nationality,
      score: r.overriddenScore ?? r.score ?? 0,
      // «Avançou» = contratado, ou ainda em curso numa etapa para lá da primeira.
      advanced:
        r.application.status === 'HIRED' ||
        (r.application.status === 'ACTIVE' && (r.application.stage?.order ?? 0) > 1),
    }));
    const { rows: groups, suppressed } = biasReport(inputs, s.minGroupSize);

    // Por etapa: volume, pontuação média e quantas pontuações o recrutador corrigiu.
    const stageMap = new Map<string, { n: number; sum: number; over: number }>();
    for (const r of latest.values()) {
      const name = r.application.stage?.name ?? 'Sem etapa';
      const cur = stageMap.get(name) ?? { n: 0, sum: 0, over: 0 };
      cur.n++;
      cur.sum += r.overriddenScore ?? r.score ?? 0;
      if (r.overriddenScore !== null && r.overriddenScore !== r.score) cur.over++;
      stageMap.set(name, cur);
    }
    const stages = [...stageMap.entries()]
      .filter(([, v]) => v.n >= s.minGroupSize)
      .map(([stage, v]) => ({
        stage,
        n: v.n,
        avgScore: Math.round(v.sum / v.n),
        overrideRate: Math.round((v.over / v.n) * 100) / 100,
      }));

    const flagged = groups.filter(g => g.flagged).length;
    const report = await this.prisma.aiBiasReport.create({
      data: {
        tenantId,
        feature: RECRUITMENT_FEATURE,
        periodStart,
        periodEnd,
        findings: {
          groups,
          stages,
          suppressedGroups: suppressed,
          total: inputs.length,
        } as unknown as Prisma.InputJsonValue,
        flagged,
        createdById: user.id,
      },
    });
    await this.audit.logEntity(user.id, 'BIAS_REPORT', AI_AUDIT.RECRUITMENT, report.id, {
      total: inputs.length,
      flagged,
    });
    return {
      id: report.id,
      createdAt: report.createdAt,
      flagged,
      findings: report.findings,
      note: 'Medição agregada para monitorização. Idade e nacionalidade nunca entram na pontuação. Um grupo assinalado pede revisão humana do processo, não é uma conclusão.',
    };
  }

  async biasReports(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const role = user.role?.name ?? '';
    if (!GLOBAL_ROLES.includes(role) && role !== 'AUDITOR') {
      throw new ForbiddenException('Sem acesso aos relatórios de enviesamento.');
    }
    const rows = await this.prisma.aiBiasReport.findMany({
      where: { tenantId, feature: RECRUITMENT_FEATURE },
      orderBy: { createdAt: 'desc' },
      take: 12,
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

  // ── Geração assistida ──────────────────────────────────────────────────────
  private async vacancyText(
    tenantId: string,
    vacancyId: string,
  ): Promise<{ title: string; text: string }> {
    const v = await this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId },
      select: {
        title: true,
        description: true,
        responsibilities: true,
        mandatoryRequirements: true,
        desirableRequirements: true,
        technicalSkills: true,
        behavioralSkills: true,
        languages: true,
        education: true,
        experience: true,
        benefits: true,
      },
    });
    if (!v) throw new NotFoundException('Vaga não encontrada.');
    const text = [
      `Título: ${v.title}`,
      `Descrição: ${v.description ?? '—'}`,
      `Responsabilidades: ${v.responsibilities ?? '—'}`,
      `Requisitos obrigatórios: ${list(v.mandatoryRequirements).join('; ') || '—'}`,
      `Requisitos desejáveis: ${list(v.desirableRequirements).join('; ') || '—'}`,
      `Competências técnicas: ${list(v.technicalSkills).join('; ') || '—'}`,
      `Competências comportamentais: ${list(v.behavioralSkills).join('; ') || '—'}`,
      `Idiomas: ${list(v.languages).join('; ') || '—'}`,
      `Formação: ${v.education ?? '—'} | Experiência: ${v.experience ?? '—'}`,
      `Benefícios: ${v.benefits ?? '—'}`,
    ].join('\n');
    return { title: v.title, text: stripProtectedLines(text).slice(0, 5000) };
  }

  async generate(user: CurrentUserData, dto: GenerateTextDto) {
    this.assertAdmin(user);
    const tenantId = await this.assertActive();
    const v = await this.vacancyText(tenantId, dto.vacancyId);
    const out = await this.gateway.run<GenerateOut>({
      user,
      feature: RECRUITMENT_FEATURE,
      purpose: `Redigir material de recrutamento (${dto.kind})`,
      promptKey: GENERATE_PROMPT_KEY,
      vars: { tarefa: TASKS[dto.kind], vaga: v.text },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['vacancy_requirements'],
      schema: GENERATE_SCHEMA,
      maxTokens: 1600,
      temperature: 0.5,
    });
    if (aiFailed(out)) return { ok: false as const, status: out.status, message: out.message };
    // Nada discriminatório chega ao recrutador, mesmo que o modelo o tenha escrito.
    const items = out.data.items.filter(
      i => !mentionsProtected(`${i.title} ${i.text} ${i.hint ?? ''}`),
    );
    const dropped = out.data.items.length - items.length;
    if (items.length === 0) {
      return {
        ok: false as const,
        status: 'INVALID' as const,
        message:
          'A IA devolveu conteúdo que não cumpre as regras de não discriminação. Tente de novo.',
      };
    }
    const suggestion = await this.suggestions.create({
      feature: RECRUITMENT_FEATURE,
      kind: `recruitment_${dto.kind.toLowerCase()}`,
      title: `${KIND_TITLES[dto.kind]} — ${v.title}`,
      payload: {
        kind: dto.kind,
        vacancyId: dto.vacancyId,
        summary: out.data.summary ?? null,
        items,
      },
      rationale: 'Redigido a partir dos requisitos da vaga; reveja e edite antes de usar.',
      confidence: out.data.confidence ?? 0.7,
      dataCategories: ['vacancy_requirements'],
      limitations: dropped
        ? `${dropped} item(ns) removido(s) por mencionarem atributos protegidos.`
        : 'Pode conter imprecisões: o recrutador valida o texto.',
      createdById: user.id,
      requestLogId: out.requestLogId || undefined,
    });
    await this.audit.logEntity(user.id, 'GENERATE', AI_AUDIT.RECRUITMENT, suggestion.id, {
      kind: dto.kind,
    });
    return { ok: true as const, suggestion: toView(suggestion) };
  }

  async messageDraft(user: CurrentUserData, dto: MessageDraftDto) {
    this.assertAdmin(user);
    const tenantId = await this.assertActive();
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: dto.applicationId, tenantId },
      select: {
        id: true,
        vacancy: { select: { title: true } },
        stage: { select: { name: true } },
        candidate: { select: { fullName: true } },
      },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    const firstName = app.candidate.fullName.split(' ')[0];
    const tenant = await this.prisma.tenantConfig.findUnique({
      where: { id: tenantId },
      select: { tenantName: true },
    });
    // Só dados mínimos: primeiro nome (pseudonimizado), vaga, etapa e empresa. Nada da triagem.
    const contexto = [
      `Candidato: ${firstName}`,
      `Vaga: ${app.vacancy?.title ?? 'candidatura espontânea'}`,
      `Etapa actual: ${app.stage?.name ?? '—'}`,
      `Empresa: ${tenant?.tenantName ?? '—'}`,
    ].join('\n');
    const out = await this.gateway.run<MessageOut>({
      user,
      feature: RECRUITMENT_FEATURE,
      purpose: `Rascunho de mensagem a candidato (${dto.purpose})`,
      promptKey: MESSAGE_PROMPT_KEY,
      vars: { objectivo: MESSAGE_GOALS[dto.purpose], contexto },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['application_context'],
      knownNames: [firstName],
      schema: MESSAGE_SCHEMA,
      maxTokens: 600,
      temperature: 0.4,
    });
    if (aiFailed(out)) return { ok: false as const, status: out.status, message: out.message };
    const suggestion = await this.suggestions.create({
      feature: RECRUITMENT_FEATURE,
      kind: 'recruitment_message',
      title: `Mensagem: ${PURPOSE_TITLES[dto.purpose]}`,
      payload: {
        applicationId: app.id,
        purpose: dto.purpose,
        subject: out.data.subject,
        body: out.data.body,
      },
      rationale: 'Rascunho para o recrutador rever. Não é enviado automaticamente.',
      confidence: 0.7,
      dataCategories: ['application_context'],
      limitations: 'Reveja o tom e os dados antes de enviar. Não contém pontuações nem decisões.',
      createdById: user.id,
      requestLogId: out.requestLogId || undefined,
    });
    await this.audit.logEntity(user.id, 'MESSAGE_DRAFT', AI_AUDIT.RECRUITMENT, suggestion.id, {
      purpose: dto.purpose,
    });
    return { ok: true as const, suggestion: toView(suggestion) };
  }

  async interviewSummary(user: CurrentUserData, dto: InterviewSummaryDto) {
    this.assertAdmin(user);
    const tenantId = await this.assertActive();
    const interview = await this.prisma.recruitmentInterview.findFirst({
      where: { id: dto.interviewId, tenantId },
      select: {
        id: true,
        notes: true,
        applicationId: true,
        scorecards: { select: { comments: true } },
        application: { select: { candidate: { select: { fullName: true } } } },
      },
    });
    if (!interview) throw new NotFoundException('Entrevista não encontrada.');
    const notas = stripProtectedLines(
      [interview.notes ?? '', ...interview.scorecards.map(s => s.comments ?? '')]
        .map(t => t.trim())
        .filter(Boolean)
        .join('\n---\n'),
    ).slice(0, 6000);
    if (notas.length < 40) {
      throw new BadRequestException('Não há notas escritas suficientes para resumir.');
    }
    const out = await this.gateway.run<InterviewOut>({
      user,
      feature: RECRUITMENT_FEATURE,
      purpose: 'Resumir notas escritas de uma entrevista',
      promptKey: INTERVIEW_PROMPT_KEY,
      vars: { notas },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['interview_notes'],
      knownNames: [interview.application.candidate.fullName],
      schema: INTERVIEW_SCHEMA,
      maxTokens: 900,
      temperature: 0.2,
    });
    if (aiFailed(out)) return { ok: false as const, status: out.status, message: out.message };
    const suggestion = await this.suggestions.create({
      feature: RECRUITMENT_FEATURE,
      kind: 'recruitment_interview_summary',
      title: 'Resumo de entrevista',
      payload: {
        interviewId: interview.id,
        applicationId: interview.applicationId,
        ...out.data,
      },
      rationale: 'Resumo apenas das notas escritas. Não recomenda contratar nem recusar.',
      confidence: 0.7,
      dataCategories: ['interview_notes'],
      limitations: 'Só reflecte o que foi escrito nas notas; nunca de gravações.',
      createdById: user.id,
      requestLogId: out.requestLogId || undefined,
    });
    await this.audit.logEntity(user.id, 'INTERVIEW_SUMMARY', AI_AUDIT.RECRUITMENT, suggestion.id, {
      interviewId: interview.id,
    });
    return { ok: true as const, suggestion: toView(suggestion) };
  }

  // ── Organização (sem IA) ───────────────────────────────────────────────────
  async duplicates(user: CurrentUserData) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const cands = await this.prisma.candidate.findMany({
      where: { tenantId, anonymizedAt: null, mergedIntoId: null },
      select: { id: true, fullName: true, email: true, phone: true },
      take: 5000,
    });
    const pairs = findDuplicates(cands, RECRUITMENT_LIMITS.duplicatesMax);
    const byId = new Map(cands.map(c => [c.id, c]));
    return {
      items: pairs.map(p => ({ reasons: p.reasons, a: byId.get(p.a), b: byId.get(p.b) })),
      note: 'Só sugestões: a fusão de candidatos é decidida pelo recrutador.',
    };
  }

  async organization(user: CurrentUserData, vacancyId: string) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const vacancy = await this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId },
      select: { id: true, technicalSkills: true, behavioralSkills: true },
    });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada.');
    const wanted = [...list(vacancy.technicalSkills), ...list(vacancy.behavioralSkills)];
    const apps = await this.prisma.jobApplication.findMany({
      where: { tenantId, vacancyId, status: 'ACTIVE' },
      take: RECRUITMENT_LIMITS.organizationMax,
      select: {
        id: true,
        stage: { select: { name: true, order: true } },
        candidate: { select: { id: true, fullName: true, skills: true } },
        screenings: {
          where: { status: 'COMPLETED' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { score: true, overriddenScore: true },
        },
      },
    });
    const stages = await this.prisma.applicationStage.findMany({
      where: { tenantId, OR: [{ vacancyId }, { vacancyId: null }] },
      orderBy: { order: 'asc' },
      select: { name: true, order: true },
    });
    const items = apps.map(a => {
      const sc = a.screenings[0];
      const score = sc ? (sc.overriddenScore ?? sc.score) : null;
      const hint = stageHint(score);
      const next =
        hint === 'ADVANCE_REVIEW' && a.stage
          ? (stages.find(s => s.order > (a.stage?.order ?? 0))?.name ?? null)
          : null;
      return {
        applicationId: a.id,
        candidate: { id: a.candidate.id, fullName: a.candidate.fullName },
        stage: a.stage?.name ?? null,
        score,
        hint,
        suggestedStage: next,
        tags: suggestTags(wanted, a.candidate.skills, Boolean(sc)),
      };
    });
    const groups = groupBySkills(apps.map(a => ({ id: a.id, skills: a.candidate.skills })));
    return {
      items,
      groups,
      note: 'Sugestões de organização. A IA não move candidaturas: a etapa e as etiquetas são decididas pelo recrutador.',
    };
  }
}
