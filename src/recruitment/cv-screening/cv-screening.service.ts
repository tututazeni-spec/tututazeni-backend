// src/recruitment/cv-screening/cv-screening.service.ts
// Aba 2.6 — Triagem inteligente de CV. REGRAS ÉTICAS (spec): a IA APOIA, nunca decide —
// nada aqui aprova ou reprova uma candidatura; a pontuação mostra sempre a justificação e
// pode ser corrigida/anulada por um humano (com motivo, auditado). Género, idade, estado civil,
// foto, etnia e nacionalidade nunca entram no pedido (nem o nome/contactos): só o texto do CV
// sem contactos e os requisitos da vaga. Cada análise regista fornecedor, modelo e resultado.
// Corre pelo núcleo de IA (16.2): interruptor de emergência, funcionalidade RECRUITMENT activa
// por tenant, quotas, prompt versionado e registo de cada pedido. O texto do CV sai sem contactos
// e sem linhas sobre atributos protegidos, e o gateway pseudonimiza o resto antes de enviar.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiDataClass } from '@prisma/client';
import { AiGatewayService, aiOk } from '../../ai-hr/core/ai-gateway.service';
import { AiSettingsService } from '../../ai-hr/core/ai-settings.service';
import { AiPromptsService } from '../../ai-hr/core/ai-prompts.service';
import { JsonSchema } from '../../ai-hr/core/ai-output';
import {
  RECRUITMENT_FEATURE,
  SCREENING_PROMPT_KEY,
  SCREENING_PROMPT_SEED,
} from '../../ai-hr/recruitment/recruitment-ai.constants';
import { stripProtectedLines } from '../../ai-hr/recruitment/recruitment-ai.logic';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, roleNameOf } from '../recruitment-access';
import { extractCvText, redactContacts } from './cv-text.extractor';
import { OverrideScreeningDto } from './cv-screening.dto';

const MIN_CV_CHARS = 150;
const MAX_BATCH = 50;

interface ModelOutput {
  score: number;
  strengths: string[];
  gaps: string[];
  summary: string;
  extracted: {
    skills: string[];
    languages: string[];
    experience: string[];
    education: string[];
  };
}

const SCREENING_SCHEMA: JsonSchema = {
  type: 'object',
  props: {
    score: { type: 'number', min: 0, max: 100 },
    strengths: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
    gaps: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
    summary: { type: 'string', maxLength: 1500 },
    extracted: {
      type: 'object',
      props: {
        skills: { type: 'array', maxItems: 40, items: { type: 'string', maxLength: 300 } },
        languages: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 300 } },
        experience: { type: 'array', maxItems: 15, items: { type: 'string', maxLength: 300 } },
        education: { type: 'array', maxItems: 10, items: { type: 'string', maxLength: 300 } },
      },
    },
  },
};

@Injectable()
export class CvScreeningService {
  private readonly logger = new Logger(CvScreeningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly gateway: AiGatewayService,
    private readonly aiSettings: AiSettingsService,
    private readonly prompts: AiPromptsService,
  ) {}

  // ─── Pedidos ─────────────────────────────────────────────────────────────

  /** Cria a análise (PENDING) e processa em segundo plano; a resposta não espera pela IA. */
  async start(user: CurrentUserData, applicationId: string) {
    this.assertAdmin(user);
    await this.assertEnabled();
    const tenantId = await this.settings.resolveTenantId();
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, tenantId },
      select: { id: true, vacancyId: true },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    if (!app.vacancyId) {
      throw new ConflictException(
        'A triagem precisa de uma vaga (as candidaturas espontâneas não têm requisitos).',
      );
    }
    const running = await this.prisma.cvScreening.count({
      where: { tenantId, applicationId, status: 'PENDING' },
    });
    if (running > 0)
      throw new ConflictException('Já há uma análise em curso para esta candidatura.');

    const screening = await this.prisma.cvScreening.create({
      data: { tenantId, applicationId },
    });
    await this.audit.log(user.id, 'START', RECRUITMENT_AUDIT.cvScreening, screening.id, {
      applicationId,
    });
    void this.process(screening.id, user).catch(e =>
      this.logger.error(`Triagem ${screening.id}: ${(e as Error).message}`),
    );
    return screening;
  }

  /** Analisa em lote as candidaturas activas da vaga que ainda não têm análise. */
  async startForVacancy(user: CurrentUserData, vacancyId: string) {
    this.assertAdmin(user);
    await this.assertEnabled();
    const tenantId = await this.settings.resolveTenantId();
    const apps = await this.prisma.jobApplication.findMany({
      where: { tenantId, vacancyId, status: 'ACTIVE', screenings: { none: {} } },
      select: { id: true },
      take: MAX_BATCH,
    });
    let started = 0;
    for (const a of apps) {
      const s = await this.prisma.cvScreening.create({ data: { tenantId, applicationId: a.id } });
      void this.process(s.id, user).catch(e =>
        this.logger.error(`Triagem ${s.id}: ${(e as Error).message}`),
      );
      started++;
    }
    await this.audit.log(user.id, 'START_BATCH', RECRUITMENT_AUDIT.cvScreening, vacancyId, {
      started,
    });
    return { started };
  }

  async retry(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    await this.assertEnabled();
    const s = await this.findOrThrow(id);
    if (s.status !== 'FAILED')
      throw new ConflictException('Só análises falhadas podem ser repetidas.');
    await this.prisma.cvScreening.update({
      where: { id },
      data: { status: 'PENDING', error: null },
    });
    void this.process(id, user).catch(e =>
      this.logger.error(`Triagem ${id}: ${(e as Error).message}`),
    );
    await this.audit.log(user.id, 'RETRY', RECRUITMENT_AUDIT.cvScreening, id, {});
    return { retrying: true };
  }

  /** O recrutador corrige/anula a pontuação sugerida pela IA (motivo obrigatório, auditado). */
  async override(user: CurrentUserData, id: string, dto: OverrideScreeningDto) {
    this.assertAdmin(user);
    const s = await this.findOrThrow(id);
    if (s.status !== 'COMPLETED') throw new ConflictException('A análise ainda não terminou.');
    if (!dto.reason.trim()) throw new BadRequestException('Indique o motivo da correção.');
    const updated = await this.prisma.cvScreening.update({
      where: { id },
      data: {
        overriddenScore: dto.score,
        overriddenById: user.id,
        overrideReason: dto.reason.trim(),
      },
    });
    await this.audit.log(user.id, 'OVERRIDE', RECRUITMENT_AUDIT.cvScreening, id, {
      aiScore: s.score,
      newScore: dto.score,
      reason: dto.reason,
    });
    return updated;
  }

  /** Copia os dados extraídos para o perfil do candidato — só quando o recrutador o pede. */
  async applyToProfile(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const s = await this.prisma.cvScreening.findFirst({
      where: { id, tenantId: await this.settings.resolveTenantId() },
      include: { application: { select: { candidateId: true } } },
    });
    if (!s || s.status !== 'COMPLETED' || !s.extractedData) {
      throw new NotFoundException('Análise concluída não encontrada.');
    }
    const ex = s.extractedData as unknown as ModelOutput['extracted'];
    const candidate = await this.prisma.candidate.findUnique({
      where: { id: s.application.candidateId },
      select: { skills: true, anonymizedAt: true },
    });
    if (!candidate || candidate.anonymizedAt)
      throw new NotFoundException('Candidato não encontrado.');
    await this.prisma.candidate.update({
      where: { id: s.application.candidateId },
      data: {
        skills: [...new Set([...candidate.skills, ...ex.skills.map(x => x.slice(0, 60))])].slice(
          0,
          60,
        ),
        languages: ex.languages as unknown as Prisma.InputJsonValue,
        experience: ex.experience as unknown as Prisma.InputJsonValue,
        education: ex.education as unknown as Prisma.InputJsonValue,
      },
    });
    await this.audit.log(user.id, 'APPLY_PROFILE', RECRUITMENT_AUDIT.cvScreening, id, {
      candidateId: s.application.candidateId,
    });
    return { applied: true };
  }

  // ─── Consulta ────────────────────────────────────────────────────────────

  /** Ranking das candidaturas da vaga pela pontuação efectiva (a corrigida, se existir). */
  async ranking(user: CurrentUserData, vacancyId: string) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.cvScreening.findMany({
      where: { tenantId, status: 'COMPLETED', application: { vacancyId, status: 'ACTIVE' } },
      orderBy: { createdAt: 'desc' },
      include: {
        application: { select: { id: true, candidate: { select: { id: true, fullName: true } } } },
      },
    });
    const latest = new Map<string, (typeof rows)[number]>();
    for (const r of rows) if (!latest.has(r.applicationId)) latest.set(r.applicationId, r);
    return [...latest.values()]
      .map(r => ({
        screeningId: r.id,
        applicationId: r.applicationId,
        candidate: r.application.candidate,
        aiScore: r.score,
        overriddenScore: r.overriddenScore,
        effectiveScore: r.overriddenScore ?? r.score ?? 0,
        summary: r.summary,
      }))
      .sort((a, b) => b.effectiveScore - a.effectiveScore);
  }

  /** Sugere candidatos do banco de talentos para uma vaga (sobreposição de competências). */
  async suggestions(user: CurrentUserData, vacancyId: string) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const v = await this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId },
      select: { technicalSkills: true, behavioralSkills: true, languages: true },
    });
    if (!v) throw new NotFoundException('Vaga não encontrada.');
    const wanted = new Set(
      [v.technicalSkills, v.behavioralSkills, v.languages]
        .flatMap(x => (Array.isArray(x) ? (x as unknown[]) : []))
        .map(x => String(x).trim().toLowerCase())
        .filter(Boolean),
    );
    if (wanted.size === 0) return [];
    const pool = await this.prisma.candidate.findMany({
      where: {
        tenantId,
        anonymizedAt: null,
        mergedIntoId: null,
        skills: { isEmpty: false },
        consents: {
          some: {
            revokedAt: null,
            OR: [{ retentionUntil: null }, { retentionUntil: { gt: new Date() } }],
          },
        },
        // Ainda não candidatos activos a esta vaga.
        applications: { none: { vacancyId, status: 'ACTIVE' } },
      },
      select: { id: true, fullName: true, headline: true, skills: true },
      take: 500,
    });
    return pool
      .map(c => {
        const matched = c.skills.filter(s => wanted.has(s.trim().toLowerCase()));
        return { ...c, matched, match: Math.round((matched.length / wanted.size) * 100) };
      })
      .filter(c => c.matched.length > 0)
      .sort((a, b) => b.match - a.match)
      .slice(0, 10);
  }

  // ─── Processamento ───────────────────────────────────────────────────────

  private async process(id: string, user: CurrentUserData): Promise<void> {
    const s = await this.prisma.cvScreening.findUnique({
      where: { id },
      include: {
        application: {
          select: {
            candidateId: true,
            vacancy: {
              select: {
                title: true,
                description: true,
                mandatoryRequirements: true,
                desirableRequirements: true,
                technicalSkills: true,
                behavioralSkills: true,
                languages: true,
                education: true,
                experience: true,
              },
            },
          },
        },
      },
    });
    if (!s || !s.application.vacancy) return;
    try {
      const doc = await this.prisma.candidateDocument.findFirst({
        where: { tenantId: s.tenantId, candidateId: s.application.candidateId, type: 'CV' },
        orderBy: { uploadedAt: 'desc' },
        select: { fileUrl: true },
      });
      if (!doc) throw new Error('O candidato não tem CV anexado.');
      const text = stripProtectedLines(redactContacts(await extractCvText(doc.fileUrl)));
      if (text.length < MIN_CV_CHARS) {
        throw new Error(
          'Não foi possível extrair texto suficiente do CV (PDF digitalizado ou com codificação especial). Avalie-o manualmente.',
        );
      }
      const out = await this.askModel(text, s.application.vacancy, user);
      await this.prisma.cvScreening.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          score: out.score,
          strengths: out.strengths,
          gaps: out.gaps,
          summary: out.summary,
          extractedData: out.extracted as unknown as Prisma.InputJsonValue,
          modelProvider: out.provider,
          modelName: out.model,
          error: null,
        },
      });
    } catch (e) {
      // Falha da IA/extração nunca bloqueia o fluxo: fica registada e pode repetir-se.
      await this.prisma.cvScreening.update({
        where: { id },
        data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) },
      });
    }
  }

  private async askModel(
    cvText: string,
    v: {
      title: string;
      description: string | null;
      mandatoryRequirements: Prisma.JsonValue;
      desirableRequirements: Prisma.JsonValue;
      technicalSkills: Prisma.JsonValue;
      behavioralSkills: Prisma.JsonValue;
      languages: Prisma.JsonValue;
      education: string | null;
      experience: string | null;
    },
    user: CurrentUserData,
  ): Promise<ModelOutput & { provider: string; model: string }> {
    const list = (x: Prisma.JsonValue) =>
      Array.isArray(x) ? (x as unknown[]).map(String).join('; ') : '—';
    const vaga =
      `${v.title}\n` +
      `Descrição: ${(v.description ?? '—').slice(0, 1500)}\n` +
      `Requisitos obrigatórios: ${list(v.mandatoryRequirements)}\n` +
      `Requisitos desejáveis: ${list(v.desirableRequirements)}\n` +
      `Competências técnicas: ${list(v.technicalSkills)}\n` +
      `Competências comportamentais: ${list(v.behavioralSkills)}\n` +
      `Idiomas: ${list(v.languages)}\n` +
      `Formação: ${v.education ?? '—'} | Experiência: ${v.experience ?? '—'}`;
    const tenantId = await this.aiSettings.resolveTenantId();
    await this.prompts.ensureDefault(tenantId, SCREENING_PROMPT_SEED);
    const out = await this.gateway.run<ModelOutput>({
      user,
      feature: RECRUITMENT_FEATURE,
      purpose: 'Triagem de currículo (apoio ao recrutador)',
      promptKey: SCREENING_PROMPT_KEY,
      vars: { vaga, cv: cvText },
      dataClass: AiDataClass.PSEUDONYMIZED,
      dataCategories: ['cv_text', 'vacancy_requirements'],
      schema: SCREENING_SCHEMA,
      maxTokens: 1200,
      temperature: 0.2,
    });
    if (!aiOk(out)) throw new Error(out.message);
    const o = out.data;
    return {
      ...o,
      score: Math.round(o.score),
      extracted: {
        skills: o.extracted?.skills ?? [],
        languages: o.extracted?.languages ?? [],
        experience: o.extracted?.experience ?? [],
        education: o.extracted?.education ?? [],
      },
      provider: out.provider,
      model: out.model,
    };
  }

  /** A triagem só corre com a funcionalidade RECRUITMENT activa no núcleo de IA e sem interruptor. */
  private async assertEnabled() {
    const tenantId = await this.aiSettings.resolveTenantId();
    const [s, feat] = await Promise.all([
      this.aiSettings.get(tenantId),
      this.aiSettings.getFeature(RECRUITMENT_FEATURE, tenantId),
    ]);
    if (s.killSwitch) {
      throw new ConflictException('A IA está desactivada pelo administrador.');
    }
    if (!feat.enabled) {
      throw new ConflictException(
        'A triagem por IA não está activa. O administrador ou o RH pode activá-la em IA aplicada ao RH › Recrutamento.',
      );
    }
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador usam a triagem de CV.');
    }
  }

  private assertCanRead(user: CurrentUserData) {
    if (isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    throw new ForbiddenException('Sem acesso à triagem de CV.');
  }

  private async findOrThrow(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.prisma.cvScreening.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Análise não encontrada.');
    return s;
  }
}
