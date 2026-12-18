// src/recruitment/assessments/assessments.service.ts
// Aba 2.8 — Testes de recrutamento: biblioteca versionada, convites por link único com
// validade, realização pelo candidato, correção automática + manual e resultados.
// Segurança: o token só existe em claro no e-mail/resposta do convite (na BD fica o hash);
// as respostas certas nunca saem para o candidato; tentativas e validade são aplicadas
// no servidor.
import { createHash, randomBytes } from 'crypto';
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
import { MailService } from '../../mail/mail.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, pageParams } from '../recruitment-access';
import {
  AssessmentQueryDto,
  CreateAssessmentDto,
  GradeDto,
  QuestionDto,
  SendInviteDto,
  SubmitAssessmentDto,
  UpdateAssessmentDto,
} from './assessments.dto';

const DAY_MS = 86_400_000;
const GRACE_MS = 60_000;
const MANUAL_TYPES = ['CODE'];

type StoredQuestion = QuestionDto;
interface GradeOutcome {
  totalPoints: number;
  autoPoints: number;
  manualPointsMax: number;
}

@Injectable()
export class AssessmentsService {
  private readonly logger = new Logger(AssessmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly mail: MailService,
  ) {}

  // ─── Biblioteca (ADMIN/RH) ───────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateAssessmentDto) {
    this.assertAdmin(user);
    this.validateQuestions(dto.questions);
    const tenantId = await this.settings.resolveTenantId();
    const { questions, ...rest } = dto;
    const created = await this.prisma.recruitmentAssessment.create({
      data: {
        ...rest,
        tenantId,
        questions: questions as unknown as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.assessment, created.id, {});
    return created;
  }

  async list(user: CurrentUserData, query: AssessmentQueryDto) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.RecruitmentAssessmentWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.type) where.type = query.type;
    if (query.q) where.title = { contains: query.q, mode: 'insensitive' };
    const [rows, total] = await Promise.all([
      this.prisma.recruitmentAssessment.findMany({
        where,
        select: {
          id: true,
          title: true,
          type: true,
          status: true,
          version: true,
          timeLimitMinutes: true,
          passScore: true,
          createdAt: true,
          _count: { select: { invites: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.recruitmentAssessment.count({ where }),
    ]);
    return buildPaginatedResponse(rows, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    this.assertCanRead(user);
    return this.findOrThrow(id);
  }

  async update(user: CurrentUserData, id: string, dto: UpdateAssessmentDto) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (a.status !== 'DRAFT') {
      throw new ConflictException(
        'Só testes em rascunho podem ser editados. Crie uma nova versão.',
      );
    }
    if (dto.questions) this.validateQuestions(dto.questions);
    const { questions, ...rest } = dto;
    const updated = await this.prisma.recruitmentAssessment.update({
      where: { id },
      data: {
        ...rest,
        questions: questions ? (questions as unknown as Prisma.InputJsonValue) : undefined,
      },
    });
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.assessment, id, {
      changed: Object.keys(dto),
    });
    return updated;
  }

  async setStatus(user: CurrentUserData, id: string, status: 'ACTIVE' | 'ARCHIVED') {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (status === 'ACTIVE' && a.status !== 'DRAFT') {
      throw new ConflictException('Só testes em rascunho podem ser ativados.');
    }
    if (status === 'ARCHIVED' && a.status === 'ARCHIVED') {
      throw new ConflictException('O teste já está arquivado.');
    }
    this.validateQuestions(a.questions as unknown as StoredQuestion[]);
    const updated = await this.prisma.recruitmentAssessment.update({
      where: { id },
      data: { status },
    });
    await this.audit.log(user.id, status, RECRUITMENT_AUDIT.assessment, id, {});
    return updated;
  }

  /** Nova versão (rascunho) de um teste existente; a anterior mantém-se para os convites já enviados. */
  async newVersion(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    const latest = await this.prisma.recruitmentAssessment.aggregate({
      where: {
        tenantId: a.tenantId,
        OR: [{ id: a.parentId ?? a.id }, { parentId: a.parentId ?? a.id }],
      },
      _max: { version: true },
    });
    const copy = await this.prisma.recruitmentAssessment.create({
      data: {
        tenantId: a.tenantId,
        title: a.title,
        description: a.description,
        type: a.type,
        timeLimitMinutes: a.timeLimitMinutes,
        passScore: a.passScore,
        randomize: a.randomize,
        questions: a.questions as Prisma.InputJsonValue,
        version: (latest._max.version ?? a.version) + 1,
        parentId: a.parentId ?? a.id,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'NEW_VERSION', RECRUITMENT_AUDIT.assessment, copy.id, {
      from: id,
    });
    return copy;
  }

  async duplicate(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    const copy = await this.prisma.recruitmentAssessment.create({
      data: {
        tenantId: a.tenantId,
        title: `${a.title} (cópia)`.slice(0, 200),
        description: a.description,
        type: a.type,
        timeLimitMinutes: a.timeLimitMinutes,
        passScore: a.passScore,
        randomize: a.randomize,
        questions: a.questions as Prisma.InputJsonValue,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'DUPLICATE', RECRUITMENT_AUDIT.assessment, copy.id, { from: id });
    return copy;
  }

  // ─── Convites ────────────────────────────────────────────────────────────

  async sendInvite(user: CurrentUserData, assessmentId: string, dto: SendInviteDto) {
    this.assertAdmin(user);
    return this.createInvite(assessmentId, dto.applicationId, dto.validDays ?? 7, user.id);
  }

  /** Envio automático ao entrar numa etapa com teste associado; nunca lança (só regista). */
  async sendAutomatic(applicationId: string, assessmentId: string, actorId: number): Promise<void> {
    try {
      await this.createInvite(assessmentId, applicationId, 7, actorId);
    } catch (e) {
      if (!(e instanceof ConflictException)) {
        this.logger.warn(
          `Falha no envio automático do teste (${applicationId}): ${(e as Error).message}`,
        );
      }
    }
  }

  async listInvites(user: CurrentUserData, applicationId: string) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.recruitmentAssessmentInvite.findMany({
      where: { tenantId, applicationId },
      select: {
        id: true,
        status: true,
        attempts: true,
        expiresAt: true,
        sentAt: true,
        startedAt: true,
        submittedAt: true,
        assessment: { select: { id: true, title: true, version: true, passScore: true } },
        result: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async cancelInvite(user: CurrentUserData, inviteId: string) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const { count } = await this.prisma.recruitmentAssessmentInvite.updateMany({
      where: { id: inviteId, tenantId, status: { in: ['PENDING', 'STARTED'] } },
      data: { status: 'CANCELLED' },
    });
    if (count === 0) throw new NotFoundException('Convite não encontrado ou já concluído.');
    await this.audit.log(user.id, 'INVITE_CANCEL', RECRUITMENT_AUDIT.assessment, inviteId, {});
    return { cancelled: true };
  }

  /** Correção manual das respostas abertas: soma ao resultado automático. */
  async grade(user: CurrentUserData, inviteId: string, dto: GradeDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const invite = await this.prisma.recruitmentAssessmentInvite.findFirst({
      where: { id: inviteId, tenantId },
      include: { assessment: true, result: true },
    });
    if (!invite?.result) throw new NotFoundException('Resultado não encontrado.');
    const questions = invite.assessment.questions as unknown as StoredQuestion[];
    const { totalPoints, manualPointsMax } = this.totals(questions);
    if (manualPointsMax === 0) {
      throw new ConflictException('Este teste não tem respostas para correção manual.');
    }
    if (dto.manualPoints > manualPointsMax) {
      throw new BadRequestException(
        `Máximo de ${manualPointsMax} pontos para as respostas abertas.`,
      );
    }
    const manualScore = this.round((dto.manualPoints / totalPoints) * 100);
    const finalScore = this.round(Number(invite.result.autoScore ?? 0) + manualScore);
    const passed =
      invite.assessment.passScore == null ? null : finalScore >= invite.assessment.passScore;
    const result = await this.prisma.recruitmentAssessmentResult.update({
      where: { id: invite.result.id },
      data: { manualScore, finalScore, passed, gradedById: user.id, gradedAt: new Date() },
    });
    await this.audit.log(user.id, 'GRADE', RECRUITMENT_AUDIT.assessment, inviteId, {
      manualPoints: dto.manualPoints,
      finalScore,
    });
    return result;
  }

  // ─── Candidato (público, por token) ──────────────────────────────────────

  async start(token: string) {
    const invite = await this.findInviteByToken(token);
    this.assertUsable(invite);
    const a = invite.assessment;
    const now = new Date();

    if (invite.status === 'STARTED') {
      if (this.timeExpired(invite.startedAt, a.timeLimitMinutes)) {
        await this.prisma.recruitmentAssessmentInvite.update({
          where: { id: invite.id },
          data: { status: 'EXPIRED' },
        });
        throw new ConflictException('O tempo deste teste terminou.');
      }
    } else {
      if (invite.attempts >= invite.maxAttempts) {
        throw new ConflictException('Já utilizou todas as tentativas deste teste.');
      }
      await this.prisma.recruitmentAssessmentInvite.update({
        where: { id: invite.id },
        data: { status: 'STARTED', startedAt: now, attempts: { increment: 1 } },
      });
      invite.startedAt = now;
    }
    return {
      title: a.title,
      description: a.description,
      timeLimitMinutes: a.timeLimitMinutes,
      startedAt: invite.startedAt,
      questions: this.publicQuestions(
        a.questions as unknown as StoredQuestion[],
        a.randomize,
        token,
      ),
    };
  }

  async submit(token: string, dto: SubmitAssessmentDto) {
    const invite = await this.findInviteByToken(token);
    if (invite.status !== 'STARTED')
      throw new ConflictException('Inicie o teste antes de o submeter.');
    this.assertUsable(invite);
    const a = invite.assessment;
    if (this.timeExpired(invite.startedAt, a.timeLimitMinutes)) {
      await this.prisma.recruitmentAssessmentInvite.update({
        where: { id: invite.id },
        data: { status: 'EXPIRED' },
      });
      throw new ConflictException('O tempo deste teste terminou.');
    }

    const questions = a.questions as unknown as StoredQuestion[];
    const answers = this.sanitizeAnswers(questions, dto.answers);
    const { totalPoints, autoPoints, manualPointsMax } = this.autoGrade(questions, answers);
    const autoScore = this.round((autoPoints / totalPoints) * 100);
    const needsManual = manualPointsMax > 0;
    const finalScore = needsManual ? null : autoScore;
    const passed = finalScore == null || a.passScore == null ? null : finalScore >= a.passScore;

    await this.prisma.$transaction([
      this.prisma.recruitmentAssessmentResult.create({
        data: {
          tenantId: invite.tenantId,
          inviteId: invite.id,
          answers: answers as unknown as Prisma.InputJsonValue,
          autoScore,
          finalScore,
          passed,
          gradedAt: needsManual ? null : new Date(),
        },
      }),
      this.prisma.recruitmentAssessmentInvite.update({
        where: { id: invite.id },
        data: { status: 'SUBMITTED', submittedAt: new Date() },
      }),
      this.prisma.jobApplication.update({
        where: { id: invite.applicationId },
        data: { lastActivityAt: new Date() },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: invite.tenantId,
          applicationId: invite.applicationId,
          reason: `Teste submetido: ${a.title}`,
        },
      }),
    ]);
    // O candidato NÃO vê a nota (a decisão e a comunicação são do recrutador).
    return { submitted: true };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async createInvite(
    assessmentId: string,
    applicationId: string,
    validDays: number,
    actorId: number,
  ) {
    const tenantId = await this.settings.resolveTenantId();
    const [assessment, app] = await Promise.all([
      this.prisma.recruitmentAssessment.findFirst({ where: { id: assessmentId, tenantId } }),
      this.prisma.jobApplication.findFirst({
        where: { id: applicationId, tenantId },
        include: { candidate: { select: { fullName: true, email: true, anonymizedAt: true } } },
      }),
    ]);
    if (!assessment) throw new NotFoundException('Teste não encontrado.');
    if (assessment.status !== 'ACTIVE')
      throw new ConflictException('Só testes ativos podem ser enviados.');
    if (!app || app.candidate.anonymizedAt)
      throw new NotFoundException('Candidatura não encontrada.');
    if (app.status !== 'ACTIVE') throw new ConflictException('A candidatura não está activa.');

    const open = await this.prisma.recruitmentAssessmentInvite.count({
      where: { tenantId, applicationId, assessmentId, status: { in: ['PENDING', 'STARTED'] } },
    });
    if (open > 0) throw new ConflictException('Já existe um convite em aberto para este teste.');

    const token = randomBytes(32).toString('hex');
    const invite = await this.prisma.recruitmentAssessmentInvite.create({
      data: {
        tenantId,
        assessmentId,
        applicationId,
        tokenHash: this.hash(token),
        expiresAt: new Date(Date.now() + validDays * DAY_MS),
        sentAt: new Date(),
      },
    });
    await this.audit.log(actorId, 'INVITE', RECRUITMENT_AUDIT.assessment, assessmentId, {
      inviteId: invite.id,
      applicationId,
    });
    await this.sendInviteEmail(
      app,
      assessment.title,
      assessment.timeLimitMinutes,
      invite.expiresAt,
      token,
      actorId,
    );
    // O link também é devolvido ao recrutador (copiar/colar se o e-mail falhar).
    return { inviteId: invite.id, link: this.link(token), expiresAt: invite.expiresAt };
  }

  private async sendInviteEmail(
    app: {
      id: string;
      tenantId: string;
      candidateId: string;
      candidate: { fullName: string; email: string };
    },
    title: string,
    minutes: number | null,
    expiresAt: Date,
    token: string,
    actorId: number,
  ) {
    const body =
      `Olá ${app.candidate.fullName},\n\nConvidamo-lo/a a realizar o teste "${title}"` +
      `${minutes ? ` (duração: ${minutes} minutos, a contar a partir do momento em que o iniciar)` : ''}.\n` +
      `Link pessoal (válido até ${expiresAt.toLocaleDateString('pt-PT')}):\n${this.link(token)}\n\n` +
      `Só pode fazer o teste uma vez. Não partilhe este link.\n\nEquipa de Recrutamento`;
    let status = 'SENT';
    try {
      await this.mail.sendNotification(app.candidate.email, `Teste — ${title}`, body);
    } catch (e) {
      status = 'FAILED';
      this.logger.warn(`Falha ao enviar convite de teste: ${(e as Error).message}`);
    }
    await this.prisma.recruitmentCommunication.create({
      data: {
        tenantId: app.tenantId,
        candidateId: app.candidateId,
        applicationId: app.id,
        channel: 'EMAIL',
        subject: `Teste — ${title}`,
        // O link com o token não é guardado em claro no histórico.
        body: `Convite para o teste "${title}" enviado.`,
        status,
        createdById: actorId,
      },
    });
  }

  private link(token: string): string {
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    return `${base}/carreiras/teste/${token}`;
  }

  private validateQuestions(questions: StoredQuestion[]): void {
    const ids = new Set<string>();
    let total = 0;
    for (const q of questions) {
      if (ids.has(q.id)) throw new BadRequestException(`Questão repetida: ${q.id}.`);
      ids.add(q.id);
      total += q.points;
      const opts = q.options?.map(o => o.id) ?? [];
      if (q.type === 'SINGLE' || q.type === 'MULTIPLE') {
        if (opts.length < 2)
          throw new BadRequestException(
            `A questão «${q.text.slice(0, 40)}» precisa de pelo menos 2 opções.`,
          );
        if (new Set(opts).size !== opts.length)
          throw new BadRequestException('Opções com ids repetidos.');
        const correct = q.correct ?? [];
        if (correct.length === 0 || correct.some(c => !opts.includes(c))) {
          throw new BadRequestException(
            `Indique a(s) resposta(s) certa(s) de «${q.text.slice(0, 40)}».`,
          );
        }
        if (q.type === 'SINGLE' && correct.length !== 1) {
          throw new BadRequestException('Escolha única tem exatamente uma resposta certa.');
        }
      }
      if (
        q.type === 'TRUE_FALSE' &&
        !(q.correct?.length === 1 && ['true', 'false'].includes(q.correct[0]))
      ) {
        throw new BadRequestException(`Indique se «${q.text.slice(0, 40)}» é verdadeira ou falsa.`);
      }
    }
    if (total <= 0) throw new BadRequestException('O teste não tem pontos.');
  }

  /** Só aceita respostas a questões que existem; limita tamanho. */
  private sanitizeAnswers(
    questions: StoredQuestion[],
    raw: Record<string, string | string[]>,
  ): Record<string, string | string[]> {
    const out: Record<string, string | string[]> = {};
    for (const q of questions) {
      const v = raw[q.id];
      if (v == null) continue;
      if (Array.isArray(v)) out[q.id] = v.slice(0, 10).map(x => String(x).slice(0, 300));
      else out[q.id] = String(v).slice(0, q.type === 'CODE' ? 20_000 : 2_000);
    }
    return out;
  }

  private totals(questions: StoredQuestion[]): GradeOutcome {
    let totalPoints = 0;
    let manualPointsMax = 0;
    for (const q of questions) {
      totalPoints += q.points;
      if (this.isManual(q)) manualPointsMax += q.points;
    }
    return { totalPoints, autoPoints: 0, manualPointsMax };
  }

  private isManual(q: StoredQuestion): boolean {
    return MANUAL_TYPES.includes(q.type) || (q.type === 'SHORT' && !(q.correct?.length ?? 0));
  }

  private autoGrade(
    questions: StoredQuestion[],
    answers: Record<string, string | string[]>,
  ): GradeOutcome {
    const base = this.totals(questions);
    let autoPoints = 0;
    for (const q of questions) {
      if (this.isManual(q)) continue;
      const given = answers[q.id];
      if (given == null) continue;
      const correct = q.correct ?? [];
      let ok = false;
      if (q.type === 'MULTIPLE') {
        const g = (Array.isArray(given) ? given : [given]).slice().sort();
        ok = g.length === correct.length && g.every((x, i) => x === [...correct].sort()[i]);
      } else if (q.type === 'SHORT') {
        const g = String(given).trim().toLowerCase();
        ok = correct.some(c => c.trim().toLowerCase() === g);
      } else {
        ok = String(given) === correct[0];
      }
      if (ok) autoPoints += q.points;
    }
    return { ...base, autoPoints };
  }

  /** Questões sem respostas certas; ordem estável por convite quando `randomize`. */
  private publicQuestions(questions: StoredQuestion[], randomize: boolean, token: string) {
    const list = questions.map(q => ({
      id: q.id,
      type: q.type,
      text: q.text,
      points: q.points,
      options: q.options?.map(o => ({ id: o.id, text: o.text })),
    }));
    if (!randomize) return list;
    // Baralhar de forma determinística (mesmo candidato vê sempre a mesma ordem ao retomar).
    return list
      .map(q => ({
        q,
        k: createHash('sha256')
          .update(token + q.id)
          .digest('hex'),
      }))
      .sort((a, b) => (a.k < b.k ? -1 : 1))
      .map(x => x.q);
  }

  private timeExpired(startedAt: Date | null, minutes: number | null): boolean {
    if (!startedAt || !minutes) return false;
    return Date.now() > startedAt.getTime() + minutes * 60_000 + GRACE_MS;
  }

  private assertUsable(invite: { status: string; expiresAt: Date }) {
    if (invite.status === 'SUBMITTED') throw new ConflictException('Este teste já foi submetido.');
    if (invite.status === 'CANCELLED') throw new NotFoundException('Convite não encontrado.');
    if (invite.status === 'EXPIRED' || invite.expiresAt.getTime() < Date.now()) {
      throw new ConflictException('Este convite expirou.');
    }
  }

  private async findInviteByToken(token: string) {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException('Convite não encontrado.');
    const invite = await this.prisma.recruitmentAssessmentInvite.findUnique({
      where: { tokenHash: this.hash(token) },
      include: { assessment: true },
    });
    if (!invite) throw new NotFoundException('Convite não encontrado.');
    return invite;
  }

  private round(n: number): number {
    return Math.round(n * 100) / 100;
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem testes de recrutamento.');
    }
  }

  private assertCanRead(user: CurrentUserData) {
    if (isRecruitmentAdmin(user) || user.role?.name === 'AUDITOR') return;
    throw new ForbiddenException('Sem acesso aos testes de recrutamento.');
  }

  private async findOrThrow(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const a = await this.prisma.recruitmentAssessment.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Teste não encontrado.');
    return a;
  }
}
