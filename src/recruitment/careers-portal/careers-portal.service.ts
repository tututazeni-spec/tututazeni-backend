// src/recruitment/careers-portal/careers-portal.service.ts
// Aba 2.3 — Portal de carreiras (rotas públicas). Segurança: só expõe vagas PUBLICADAS e
// EXTERNAS de portais activos; nunca devolve ids de utilizadores nem dados de outros candidatos;
// o acompanhamento é por token aleatório (só o hash SHA-256 fica na BD). Candidatos existentes
// NÃO têm os dados pessoais sobrescritos por um pedido anónimo.
import { platformCurrency } from '../../common/utils/money-format.util';
import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { pageParams } from '../recruitment-access';
import { TalentPoolService } from '../talent-pool/talent-pool.service';
import { CANDIDATE_AI_NOTICE } from '../../ai-hr/recruitment/recruitment-ai.constants';
import {
  PublicApplicantDto,
  PublicApplyDto,
  PublicSpontaneousDto,
  PublicVacancyQueryDto,
} from './careers-portal.dto';

const DAY_MS = 86_400_000;
const POLICY_VERSION = 'careers-v1';

/** Campos de uma vaga que podem sair para o público. */
const PUBLIC_VACANCY = {
  id: true,
  slug: true,
  code: true,
  title: true,
  description: true,
  mission: true,
  responsibilities: true,
  mandatoryRequirements: true,
  desirableRequirements: true,
  technicalSkills: true,
  behavioralSkills: true,
  languages: true,
  education: true,
  experience: true,
  benefits: true,
  professionalArea: true,
  professionalCategory: true,
  educationField: true,
  minExperienceYears: true,
  desiredExperienceYears: true,
  summary: true,
  dailyActivities: true,
  expectedResults: true,
  challenges: true,
  teamInfo: true,
  companyOffer: true,
  careerProgression: true,
  preferredTechnicalSkills: true,
  preferredBehavioralSkills: true,
  preferredLanguages: true,
  certifications: true,
  preferredCertifications: true,
  subsidies: true,
  additionalBenefits: true,
  specificKnowledge: true,
  country: true,
  province: true,
  municipality: true,
  workAddress: true,
  workSchedule: true,
  workRegime: true,
  travelAvailability: true,
  commuteAvailability: true,
  relocationAvailability: true,
  salaryPeriod: true,
  salaryNegotiable: true,
  compensationRegime: true,
  salaryMin: true,
  salaryMax: true,
  salaryVisible: true,
  currency: true,
  location: true,
  workMode: true,
  contractType: true,
  closingDate: true,
  publishedAt: true,
  knockoutQuestions: true,
} as const;

interface PortalContext {
  tenantId: string;
  name: string;
  logoUrl: string | null;
  primaryColor: string | null;
  bannerUrl: string | null;
  aboutText: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  retentionDays: number;
}

@Injectable()
export class CareersPortalService {
  private readonly logger = new Logger(CareersPortalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly mail: MailService,
    private readonly talentPool: TalentPoolService,
  ) {}

  // ─── Leitura ─────────────────────────────────────────────────────────────

  async portal(slug: string) {
    const { tenantId: _t, retentionDays: _r, ...publicInfo } = await this.resolvePortal(slug);
    return publicInfo;
  }

  async listVacancies(slug: string, query: PublicVacancyQueryDto) {
    const ctx = await this.resolvePortal(slug);
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.VacancyWhereInput = this.publishedWhere(ctx.tenantId);
    if (query.q) {
      where.AND = [
        {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' } },
            { description: { contains: query.q, mode: 'insensitive' } },
          ],
        },
      ];
    }
    if (query.location) where.location = { contains: query.location, mode: 'insensitive' };
    if (query.workMode) where.workMode = query.workMode;
    if (query.contractType) where.contractType = query.contractType;
    if (query.departmentId && /^\d+$/.test(query.departmentId)) {
      where.departmentId = Number(query.departmentId);
    }

    const [rows, total] = await Promise.all([
      this.prisma.vacancy.findMany({
        where,
        select: {
          id: true,
          slug: true,
          title: true,
          location: true,
          workMode: true,
          contractType: true,
          closingDate: true,
          publishedAt: true,
          salaryMin: true,
          salaryMax: true,
          salaryVisible: true,
          currency: true,
        },
        orderBy: { publishedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.vacancy.count({ where }),
    ]);
    return buildPaginatedResponse(
      rows.map(v => this.maskSalary(v)),
      total,
      page,
      limit,
    );
  }

  async getVacancy(slug: string, vacancySlug: string) {
    const ctx = await this.resolvePortal(slug);
    const v = await this.prisma.vacancy.findFirst({
      where: { ...this.publishedWhere(ctx.tenantId), slug: vacancySlug },
      select: PUBLIC_VACANCY,
    });
    if (!v) throw new NotFoundException('Vaga não encontrada.');
    const { knockoutQuestions, ...rest } = this.maskSalary(v);
    // As perguntas do formulário vão para o público sem a resposta que elimina.
    const questions = Array.isArray(knockoutQuestions)
      ? knockoutQuestions.map(q => {
          const { question, type } = q as { question?: string; type?: string };
          return { question, type };
        })
      : [];
    return { ...rest, questions };
  }

  // ─── Candidatura ─────────────────────────────────────────────────────────

  async apply(slug: string, vacancySlug: string, dto: PublicApplyDto) {
    this.rejectBots(dto);
    const ctx = await this.resolvePortal(slug);
    const vacancy = await this.prisma.vacancy.findFirst({
      where: { ...this.publishedWhere(ctx.tenantId), slug: vacancySlug },
      include: { stages: { orderBy: { order: 'asc' }, take: 1 } },
    });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada.');

    const candidate = await this.upsertCandidate(ctx, dto, 'PORTAL');
    const knockoutPassed = this.evaluateKnockout(vacancy.knockoutQuestions, dto.answers);
    const first = vacancy.stages[0];
    const token = randomBytes(32).toString('hex');
    try {
      const app = await this.prisma.jobApplication.create({
        data: {
          tenantId: ctx.tenantId,
          vacancyId: vacancy.id,
          candidateId: candidate.id,
          stageId: first?.id,
          coverLetter: dto.coverLetter,
          answers: dto.answers ? (dto.answers as unknown as Prisma.InputJsonValue) : undefined,
          knockoutPassed,
          accessTokenHash: this.hash(token),
          history: {
            create: {
              tenantId: ctx.tenantId,
              toStageId: first?.id,
              reason: 'Candidatura submetida pelo candidato no portal',
            },
          },
        },
      });
      await this.confirmByEmail(candidate.email, candidate.fullName, vacancy.title, token);
      return { applicationId: app.id, trackingToken: token };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já se candidatou a esta vaga.');
      }
      throw e;
    }
  }

  /** Candidatura espontânea: entra no banco de talentos, sem vaga nem pipeline. */
  async spontaneous(slug: string, dto: PublicSpontaneousDto) {
    this.rejectBots(dto);
    const ctx = await this.resolvePortal(slug);
    const candidate = await this.upsertCandidate(ctx, dto, 'SPONTANEOUS');
    const existing = await this.prisma.jobApplication.count({
      where: {
        tenantId: ctx.tenantId,
        candidateId: candidate.id,
        vacancyId: null,
        spontaneous: true,
      },
    });
    if (existing > 0) throw new ConflictException('Já enviou uma candidatura espontânea.');
    const token = randomBytes(32).toString('hex');
    const app = await this.prisma.jobApplication.create({
      data: {
        tenantId: ctx.tenantId,
        candidateId: candidate.id,
        spontaneous: true,
        status: 'TALENT_POOL',
        coverLetter: dto.areaOfInterest
          ? `Área de interesse: ${dto.areaOfInterest}\n\n${dto.coverLetter ?? ''}`.trim()
          : dto.coverLetter,
        accessTokenHash: this.hash(token),
        history: {
          create: {
            tenantId: ctx.tenantId,
            reason: 'Candidatura espontânea submetida no portal',
          },
        },
      },
    });
    await this.talentPool.addToDefaultPool(candidate.id, 'SPONTANEOUS');
    await this.confirmByEmail(candidate.email, candidate.fullName, 'candidatura espontânea', token);
    return { applicationId: app.id, trackingToken: token };
  }

  // ─── Área do candidato (por token) ───────────────────────────────────────

  async trackStatus(token: string) {
    const app = await this.findByToken(token);
    const history = await this.prisma.applicationStageHistory.findMany({
      where: { tenantId: app.tenantId, applicationId: app.id },
      orderBy: { createdAt: 'asc' },
      select: { toStageId: true, createdAt: true },
    });
    const stageIds = history.map(h => h.toStageId).filter((x): x is string => Boolean(x));
    const stages = stageIds.length
      ? await this.prisma.applicationStage.findMany({
          where: { id: { in: stageIds }, tenantId: app.tenantId },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(stages.map(s => [s.id, s.name]));
    return {
      aiNotice: await this.aiNotice(app.tenantId),
      vacancy: app.vacancy ? { title: app.vacancy.title } : null,
      candidateFirstName: app.candidate.fullName.split(' ')[0],
      status: app.status,
      stage: app.stage?.name ?? null,
      appliedAt: app.appliedAt,
      timeline: history
        .filter(h => h.toStageId)
        .map(h => ({ stage: names.get(h.toStageId as string) ?? '—', at: h.createdAt })),
    };
  }

  async withdraw(token: string) {
    const app = await this.findByToken(token);
    if (app.status !== 'ACTIVE' && app.status !== 'TALENT_POOL') {
      throw new ConflictException('Esta candidatura já não está em curso.');
    }
    await this.prisma.$transaction([
      this.prisma.jobApplication.update({
        where: { id: app.id },
        data: { status: 'WITHDRAWN', lastActivityAt: new Date() },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: app.tenantId,
          applicationId: app.id,
          fromStageId: app.stageId,
          reason: 'Desistência pelo candidato',
        },
      }),
    ]);
    return { withdrawn: true };
  }

  /** Pedido de eliminação (LPDP): fica registado para o RH tratar; não é automático. */
  async requestErasure(token: string) {
    const app = await this.findByToken(token);
    const pending = await this.prisma.dataSubjectRequest.count({
      where: {
        tenantId: app.tenantId,
        requesterEmail: app.candidate.email,
        type: 'ERASURE',
        status: 'PENDING',
      },
    });
    if (pending === 0) {
      await this.prisma.dataSubjectRequest.create({
        data: {
          tenantId: app.tenantId,
          requesterName: app.candidate.fullName,
          requesterEmail: app.candidate.email,
          type: 'ERASURE',
          details: `Pedido feito pelo portal de carreiras (candidato ${app.candidateId}).`,
        },
      });
    }
    return { requested: true };
  }

  /**
   * Aviso de transparência (16.2): só aparece se a IA de recrutamento estiver activa no tenant.
   * Nunca falha a página do candidato: sem informação, não mostra o aviso.
   */
  private async aiNotice(
    tenantId: string,
  ): Promise<{ text: string; canRequestReview: true } | null> {
    try {
      const [cfg, s] = await Promise.all([
        this.prisma.aiFeatureConfig.findUnique({
          where: { tenantId_feature: { tenantId, feature: 'RECRUITMENT' } },
          select: { enabled: true },
        }),
        this.prisma.aiSettings.findUnique({ where: { tenantId }, select: { killSwitch: true } }),
      ]);
      return cfg?.enabled && !s?.killSwitch
        ? { text: CANDIDATE_AI_NOTICE, canRequestReview: true }
        : null;
    } catch {
      return null;
    }
  }

  /** Pedido de revisão humana da candidatura (apoio por IA): fica registado para o RH tratar. */
  async requestHumanReview(token: string) {
    const app = await this.findByToken(token);
    const pending = await this.prisma.dataSubjectRequest.count({
      where: {
        tenantId: app.tenantId,
        requesterEmail: app.candidate.email,
        type: 'OBJECTION',
        status: 'PENDING',
      },
    });
    if (pending === 0) {
      await this.prisma.dataSubjectRequest.create({
        data: {
          tenantId: app.tenantId,
          requesterName: app.candidate.fullName,
          requesterEmail: app.candidate.email,
          type: 'OBJECTION',
          details: `Pedido de revisão humana (apoio por IA na triagem) feito pelo portal de carreiras (candidatura ${app.id}).`,
        },
      });
    }
    return { requested: true };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async resolvePortal(slug: string): Promise<PortalContext> {
    const s = await this.prisma.recruitmentSettings.findFirst({
      where: { portalSlug: slug, portalEnabled: true },
      include: { tenant: { select: { tenantName: true, logoUrl: true, primaryColor: true } } },
    });
    if (!s) throw new NotFoundException('Portal de carreiras não encontrado.');
    return {
      tenantId: s.tenantId,
      name: s.tenant.tenantName,
      logoUrl: s.portalLogoUrl ?? s.tenant.logoUrl,
      primaryColor: s.portalPrimaryColor ?? s.tenant.primaryColor,
      bannerUrl: s.portalBannerUrl,
      aboutText: s.portalAboutText,
      seoTitle: s.portalSeoTitle,
      seoDescription: s.portalSeoDescription,
      retentionDays: s.defaultRetentionDays,
    };
  }

  /** Só vagas publicadas, externas e ainda dentro do prazo. */
  private publishedWhere(tenantId: string): Prisma.VacancyWhereInput {
    return {
      tenantId,
      status: 'PUBLISHED',
      visibility: 'EXTERNAL',
      OR: [{ closingDate: null }, { closingDate: { gte: new Date() } }],
    };
  }

  private maskSalary<
    T extends {
      salaryMin: Prisma.Decimal | null;
      salaryMax: Prisma.Decimal | null;
      salaryVisible: boolean;
    },
  >(v: T): T {
    return v.salaryVisible ? v : { ...v, salaryMin: null, salaryMax: null };
  }

  /**
   * Cria o candidato ou reutiliza o existente SEM alterar os seus dados pessoais (um pedido
   * anónimo não pode reescrever o perfil de outra pessoa). Regista sempre um consentimento novo.
   */
  private async upsertCandidate(
    ctx: PortalContext,
    dto: PublicApplicantDto,
    source: 'PORTAL' | 'SPONTANEOUS',
  ) {
    const email = dto.email.trim().toLowerCase();
    const retentionUntil = new Date(Date.now() + ctx.retentionDays * DAY_MS);
    const consent = {
      tenantId: ctx.tenantId,
      purpose: 'RECRUITMENT_PROCESS',
      policyVersion: POLICY_VERSION,
      retentionUntil,
    };
    const document = {
      tenantId: ctx.tenantId,
      type: 'CV' as const,
      fileName: dto.cvFileName,
      fileUrl: dto.cv,
      mimeType: dto.cv.slice(5, dto.cv.indexOf(';')) || null,
    };

    const existing = await this.prisma.candidate.findFirst({
      where: { tenantId: ctx.tenantId, email },
    });
    if (existing) {
      if (existing.anonymizedAt) {
        throw new BadRequestException('Não foi possível processar a candidatura com este e-mail.');
      }
      return this.prisma.candidate.update({
        where: { id: existing.id },
        data: { consents: { create: consent }, documents: { create: document } },
      });
    }
    return this.prisma.candidate.create({
      data: {
        tenantId: ctx.tenantId,
        fullName: dto.fullName.trim(),
        email,
        phone: dto.phone,
        nationality: dto.nationality,
        residence: dto.residence,
        source,
        sourceDetail: dto.portfolioUrl ? `Portefólio: ${dto.portfolioUrl}` : undefined,
        consents: { create: consent },
        documents: { create: document },
        currency: platformCurrency(),
      },
    });
  }

  private rejectBots(dto: { website?: string }): void {
    // Honeypot: resposta idêntica a um sucesso genérico seria melhor, mas um 400 simples chega.
    if (dto.website && dto.website.trim() !== '') {
      throw new BadRequestException('Pedido inválido.');
    }
  }

  private evaluateKnockout(
    questions: Prisma.JsonValue | null,
    answers?: { question: string; answer: string }[],
  ): boolean | null {
    if (!Array.isArray(questions) || questions.length === 0) return null;
    let passed = true;
    for (const raw of questions) {
      const q = raw as {
        question?: string;
        type?: string;
        expected?: string;
        eliminatory?: boolean;
      };
      if (!q.question || q.eliminatory === false || !q.expected) continue;
      const given = answers?.find(a => a.question === q.question)?.answer?.trim();
      if (!given) passed = false;
      else if (q.type === 'YES_NO' && given.toUpperCase() !== q.expected.toUpperCase())
        passed = false;
      else if (q.type === 'NUMBER' && !(Number(given) >= Number(q.expected))) passed = false;
    }
    return passed;
  }

  private async confirmByEmail(to: string, name: string, title: string, token: string) {
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    const link = `${base}/carreiras/estado/${token}`;
    try {
      await this.mail.sendNotification(
        to,
        'Recebemos a sua candidatura',
        `Olá ${name},\n\nRecebemos a sua candidatura (${title}). ` +
          `Pode acompanhar o estado em qualquer altura através deste link pessoal:\n${link}\n\n` +
          `Não partilhe este link: quem o tiver vê o estado da sua candidatura.\n\nEquipa de Recrutamento`,
      );
    } catch (e) {
      // O e-mail nunca desfaz a candidatura (o token também é devolvido ao candidato).
      this.logger.warn(`Falha ao enviar confirmação de candidatura: ${(e as Error).message}`);
    }
  }

  private async findByToken(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException('Candidatura não encontrada.');
    const app = await this.prisma.jobApplication.findUnique({
      where: { accessTokenHash: this.hash(token) },
      include: {
        vacancy: { select: { title: true } },
        stage: { select: { name: true } },
        candidate: { select: { fullName: true, email: true, anonymizedAt: true } },
      },
    });
    if (!app || app.candidate.anonymizedAt)
      throw new NotFoundException('Candidatura não encontrada.');
    return app;
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }
}
