// src/recruitment/cv-screening/cv-screening.service.ts
// Aba 2.6 — Triagem inteligente de CV. REGRAS ÉTICAS (spec): a IA APOIA, nunca decide —
// nada aqui aprova ou reprova uma candidatura; a pontuação mostra sempre a justificação e
// pode ser corrigida/anulada por um humano (com motivo, auditado). Género, idade, estado civil,
// foto, etnia e nacionalidade nunca entram no pedido (nem o nome/contactos): só o texto do CV
// sem contactos e os requisitos da vaga. Cada análise regista fornecedor, modelo e resultado.
// Privacidade: o texto do CV sai para o fornecedor de IA configurado (AI_PROVIDER) — por isso
// a funcionalidade só corre com RECRUITMENT_AI_SCREENING=true (decisão consciente do cliente,
// que deve cobrir a transferência internacional na sua política de privacidade).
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
import { AiProvidersService } from '../../ai-tutor/ai-providers.service';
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

const SYSTEM_PROMPT = `És um assistente de apoio à triagem de currículos em Angola. Respondes SEMPRE em português.
Avalias apenas a adequação do currículo aos requisitos da vaga, com base em competências, experiência, formação e idiomas.
É PROIBIDO usar ou inferir género, idade, estado civil, etnia, nacionalidade, religião, saúde, foto ou morada como critério.
Não decides contratações: apenas sugeres uma pontuação e explicas. Sê factual e não inventes informação que não está no currículo.
Responde APENAS com um objeto JSON válido, sem texto adicional, neste formato:
{"score":0-100,"strengths":["..."],"gaps":["..."],"summary":"2 a 4 frases","extracted":{"skills":["..."],"languages":["..."],"experience":["cargo — empresa (período)"],"education":["curso — instituição"]}}`;

@Injectable()
export class CvScreeningService {
  private readonly logger = new Logger(CvScreeningService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly ai: AiProvidersService,
  ) {}

  // ─── Pedidos ─────────────────────────────────────────────────────────────

  /** Cria a análise (PENDING) e processa em segundo plano; a resposta não espera pela IA. */
  async start(user: CurrentUserData, applicationId: string) {
    this.assertAdmin(user);
    this.assertEnabled();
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
    void this.process(screening.id).catch(e =>
      this.logger.error(`Triagem ${screening.id}: ${(e as Error).message}`),
    );
    return screening;
  }

  /** Analisa em lote as candidaturas activas da vaga que ainda não têm análise. */
  async startForVacancy(user: CurrentUserData, vacancyId: string) {
    this.assertAdmin(user);
    this.assertEnabled();
    const tenantId = await this.settings.resolveTenantId();
    const apps = await this.prisma.jobApplication.findMany({
      where: { tenantId, vacancyId, status: 'ACTIVE', screenings: { none: {} } },
      select: { id: true },
      take: MAX_BATCH,
    });
    let started = 0;
    for (const a of apps) {
      const s = await this.prisma.cvScreening.create({ data: { tenantId, applicationId: a.id } });
      void this.process(s.id).catch(e =>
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
    this.assertEnabled();
    const s = await this.findOrThrow(id);
    if (s.status !== 'FAILED')
      throw new ConflictException('Só análises falhadas podem ser repetidas.');
    await this.prisma.cvScreening.update({
      where: { id },
      data: { status: 'PENDING', error: null },
    });
    void this.process(id).catch(e => this.logger.error(`Triagem ${id}: ${(e as Error).message}`));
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

  private async process(id: string): Promise<void> {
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
      const text = redactContacts(await extractCvText(doc.fileUrl));
      if (text.length < MIN_CV_CHARS) {
        throw new Error(
          'Não foi possível extrair texto suficiente do CV (PDF digitalizado ou com codificação especial). Avalie-o manualmente.',
        );
      }
      const out = await this.askModel(text, s.application.vacancy);
      const info = this.ai.getProviderInfo();
      await this.prisma.cvScreening.update({
        where: { id },
        data: {
          status: 'COMPLETED',
          score: out.score,
          strengths: out.strengths,
          gaps: out.gaps,
          summary: out.summary,
          extractedData: out.extracted as unknown as Prisma.InputJsonValue,
          modelProvider: info.provider,
          modelName: info.model,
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
  ): Promise<ModelOutput> {
    const list = (x: Prisma.JsonValue) =>
      Array.isArray(x) ? (x as unknown[]).map(String).join('; ') : '—';
    const prompt =
      `VAGA: ${v.title}\n` +
      `Descrição: ${(v.description ?? '—').slice(0, 1500)}\n` +
      `Requisitos obrigatórios: ${list(v.mandatoryRequirements)}\n` +
      `Requisitos desejáveis: ${list(v.desirableRequirements)}\n` +
      `Competências técnicas: ${list(v.technicalSkills)}\n` +
      `Competências comportamentais: ${list(v.behavioralSkills)}\n` +
      `Idiomas: ${list(v.languages)}\n` +
      `Formação: ${v.education ?? '—'} | Experiência: ${v.experience ?? '—'}\n\n` +
      `CURRÍCULO (sem contactos):\n${cvText}`;

    let lastError = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.ai.chat(
          SYSTEM_PROMPT,
          [{ role: 'user', content: prompt }],
          1200,
          0.2,
        );
        return this.parse(res.text);
      } catch (e) {
        lastError = (e as Error).message;
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    throw new Error(`A IA não respondeu de forma válida: ${lastError}`);
  }

  private parse(text: string): ModelOutput {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('resposta sem JSON');
    const raw = JSON.parse(text.slice(start, end + 1)) as Partial<ModelOutput>;
    const strs = (x: unknown, max: number) =>
      (Array.isArray(x) ? x : [])
        .map(i => String(i).trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, max);
    const score = Math.round(Number(raw.score));
    if (!Number.isFinite(score) || score < 0 || score > 100) throw new Error('pontuação inválida');
    return {
      score,
      strengths: strs(raw.strengths, 8),
      gaps: strs(raw.gaps, 8),
      summary: String(raw.summary ?? '').slice(0, 1500),
      extracted: {
        skills: strs(raw.extracted?.skills, 40),
        languages: strs(raw.extracted?.languages, 10),
        experience: strs(raw.extracted?.experience, 15),
        education: strs(raw.extracted?.education, 10),
      },
    };
  }

  private assertEnabled() {
    if (process.env.RECRUITMENT_AI_SCREENING !== 'true') {
      throw new ConflictException(
        'A triagem por IA não está ativada neste ambiente (RECRUITMENT_AI_SCREENING).',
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
