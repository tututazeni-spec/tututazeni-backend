// src/recruitment/applications/applications.service.ts
// Aba 2.5 — Gestão de candidaturas: Kanban por etapa, mover/reprovar, notas, pontuação,
// ações em massa, histórico de movimentações e alertas de SLA.
// Decisões sobre o candidato (mover, reprovar, pontuar) são SEMPRE humanas (ADMIN/RH).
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
import { AssessmentsService } from '../assessments/assessments.service';
import { TalentPoolService } from '../talent-pool/talent-pool.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, pageParams, roleNameOf } from '../recruitment-access';
import {
  AddNoteDto,
  ApplicationAnswerDto,
  ApplicationQueryDto,
  BulkMoveDto,
  BulkRejectDto,
  CreateApplicationDto,
  MoveApplicationDto,
  RejectApplicationDto,
} from './applications.dto';

const DAY_MS = 86_400_000;

const CANDIDATE_BRIEF = {
  select: { id: true, fullName: true, email: true, phone: true, headline: true, skills: true },
} as const;

type ApplicationRow = Prisma.JobApplicationGetPayload<{
  include: { stage: true; vacancy: true; candidate: typeof CANDIDATE_BRIEF };
}>;

export interface BulkResult {
  ok: number;
  failed: { id: string; error: string }[];
}

@Injectable()
export class ApplicationsService {
  private readonly logger = new Logger(ApplicationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly mail: MailService,
    private readonly assessments: AssessmentsService,
    private readonly talentPool: TalentPoolService,
  ) {}

  // ─── Criação ─────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateApplicationDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const [candidate, vacancy] = await Promise.all([
      this.prisma.candidate.findFirst({ where: { id: dto.candidateId, tenantId } }),
      this.prisma.vacancy.findFirst({
        where: { id: dto.vacancyId, tenantId },
        include: { stages: { orderBy: { order: 'asc' } } },
      }),
    ]);
    if (!candidate || candidate.anonymizedAt)
      throw new NotFoundException('Candidato não encontrado.');
    if (!vacancy) throw new NotFoundException('Vaga não encontrada.');
    if (vacancy.status !== 'PUBLISHED' && vacancy.status !== 'PAUSED') {
      throw new ConflictException('Só é possível candidatar a vagas publicadas ou pausadas.');
    }
    await this.assertValidConsent(tenantId, candidate.id);

    const knockoutPassed = this.evaluateKnockout(vacancy.knockoutQuestions, dto.answers);
    const first = dto.stageId
      ? vacancy.stages.find(st => st.id === dto.stageId)
      : vacancy.stages[0];
    if (dto.stageId && !first) throw new NotFoundException('Etapa não encontrada nesta vaga.');
    try {
      const created = await this.prisma.jobApplication.create({
        data: {
          tenantId,
          vacancyId: vacancy.id,
          candidateId: candidate.id,
          stageId: first?.id,
          recruiterId: dto.recruiterId,
          priority: dto.priority,
          coverLetter: dto.coverLetter,
          answers: dto.answers ? (dto.answers as unknown as Prisma.InputJsonValue) : undefined,
          knockoutPassed,
          history: { create: { tenantId, toStageId: first?.id, movedById: user.id } },
        },
      });
      await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.application, created.id, {
        vacancyId: vacancy.id,
        candidateId: candidate.id,
        knockoutPassed,
      });
      return this.findOne(user, created.id);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Este candidato já está inscrito nesta vaga.');
      }
      throw e;
    }
  }

  // ─── Consulta ────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, query: ApplicationQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.JobApplicationWhereInput = { tenantId };
    if (query.vacancyId) where.vacancyId = query.vacancyId;
    if (query.stageId) where.stageId = query.stageId;
    if (query.status) where.status = query.status;
    if (query.minScore !== undefined) where.score = { gte: query.minScore };
    if (query.q) {
      where.candidate = {
        OR: [
          { fullName: { contains: query.q, mode: 'insensitive' } },
          { email: { contains: query.q, mode: 'insensitive' } },
        ],
      };
    }
    const cfg = await this.settings.get();
    if (query.stalled) {
      where.status = 'ACTIVE';
      where.stageEnteredAt = { lt: new Date(Date.now() - cfg.applicationSlaDays * DAY_MS) };
    }
    this.applyScope(where, user);

    const [rows, total] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where,
        include: {
          stage: true,
          vacancy: { select: { id: true, code: true, title: true } },
          candidate: CANDIDATE_BRIEF,
        },
        orderBy: { appliedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.jobApplication.count({ where }),
    ]);
    const data = rows.map(r => ({ ...r, stalled: this.isStalled(r, cfg.applicationSlaDays) }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  /** Vista Kanban de uma vaga: etapas por ordem, cada uma com as candidaturas activas. */
  async board(user: CurrentUserData, vacancyId: string) {
    const tenantId = await this.settings.resolveTenantId();
    const vacancy = await this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId },
      include: { stages: { orderBy: { order: 'asc' } } },
    });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada.');
    this.assertVacancyAccess(user, vacancy);
    const cfg = await this.settings.get();

    const apps = await this.prisma.jobApplication.findMany({
      where: { tenantId, vacancyId, status: 'ACTIVE' },
      include: { candidate: CANDIDATE_BRIEF, stage: true },
      orderBy: { appliedAt: 'asc' },
      take: 500,
    });
    const byStage = new Map<string | null, typeof apps>();
    for (const a of apps) {
      const key = a.stageId ?? null;
      byStage.set(key, [...(byStage.get(key) ?? []), a]);
    }
    return {
      vacancy: { id: vacancy.id, code: vacancy.code, title: vacancy.title, status: vacancy.status },
      stages: vacancy.stages.map(s => ({
        ...s,
        applications: (byStage.get(s.id) ?? []).map(a => ({
          ...a,
          stalled: this.isStalled(a, cfg.applicationSlaDays),
        })),
      })),
    };
  }

  async findOne(user: CurrentUserData, id: string) {
    const a = await this.findOrThrow(id);
    this.assertVacancyAccess(user, a.vacancy);
    const admin = isRecruitmentAdmin(user);
    const [history, notes, screenings] = await Promise.all([
      this.prisma.applicationStageHistory.findMany({
        where: { tenantId: a.tenantId, applicationId: id },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.applicationNote.findMany({
        where: {
          tenantId: a.tenantId,
          applicationId: id,
          // Notas privadas: só o autor e o RH/ADMIN.
          ...(admin ? {} : { OR: [{ isPrivate: false }, { authorId: user.id }] }),
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.cvScreening.findMany({
        where: { tenantId: a.tenantId, applicationId: id },
        orderBy: { createdAt: 'desc' },
        take: 1,
      }),
    ]);
    const cfg = await this.settings.get();
    const { accessTokenHash: _t, ...safe } = a;
    return {
      ...safe,
      stalled: this.isStalled(a, cfg.applicationSlaDays),
      history,
      notes,
      screening: screenings[0] ?? null,
    };
  }

  async stats(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get();
    const scope: Prisma.JobApplicationWhereInput = { tenantId };
    this.applyScope(scope, user);
    const week = new Date(Date.now() - 7 * DAY_MS);
    const sla = new Date(Date.now() - cfg.applicationSlaDays * DAY_MS);
    const [active, newThisWeek, stalled, rejected, hired] = await Promise.all([
      this.prisma.jobApplication.count({ where: { ...scope, status: 'ACTIVE' } }),
      this.prisma.jobApplication.count({ where: { ...scope, appliedAt: { gte: week } } }),
      this.prisma.jobApplication.count({
        where: { ...scope, status: 'ACTIVE', stageEnteredAt: { lt: sla } },
      }),
      this.prisma.jobApplication.count({ where: { ...scope, status: 'REJECTED' } }),
      this.prisma.jobApplication.count({ where: { ...scope, status: 'HIRED' } }),
    ]);
    return { active, newThisWeek, stalled, rejected, hired };
  }

  // ─── Ações (humanas: ADMIN/RH) ───────────────────────────────────────────

  async move(user: CurrentUserData, id: string, dto: MoveApplicationDto) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (a.status !== 'ACTIVE') {
      throw new ConflictException('Só candidaturas activas podem mudar de etapa.');
    }
    const stage = await this.prisma.applicationStage.findFirst({
      where: {
        id: dto.stageId,
        tenantId: a.tenantId,
        OR: [{ vacancyId: a.vacancyId }, { vacancyId: null }],
      },
    });
    if (!stage) throw new NotFoundException('Etapa não encontrada para esta vaga.');
    if (stage.kind === 'HIRED') {
      throw new ConflictException(
        'A contratação é concluída quando o candidato aceita a proposta — não se move manualmente.',
      );
    }
    if (stage.id === a.stageId) return this.findOne(user, id);

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.jobApplication.update({
        where: { id },
        data: { stageId: stage.id, stageEnteredAt: now, lastActivityAt: now },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: a.tenantId,
          applicationId: id,
          fromStageId: a.stageId,
          toStageId: stage.id,
          movedById: user.id,
          reason: dto.reason,
        },
      }),
    ]);
    await this.audit.log(user.id, 'MOVE', RECRUITMENT_AUDIT.application, id, {
      from: a.stageId,
      to: stage.id,
    });
    // Etapa com teste associado: envia o convite automaticamente (não bloqueia a movimentação).
    if (stage.assessmentId) await this.assessments.sendAutomatic(id, stage.assessmentId, user.id);
    return this.findOne(user, id);
  }

  async reject(user: CurrentUserData, id: string, dto: RejectApplicationDto) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (a.status !== 'ACTIVE')
      throw new ConflictException('Só candidaturas activas podem ser reprovadas.');
    if (!dto.reason.trim()) throw new BadRequestException('O motivo da reprovação é obrigatório.');

    await this.prisma.$transaction([
      this.prisma.jobApplication.update({
        where: { id },
        data: {
          status: 'REJECTED',
          rejectionReason: dto.reason.trim(),
          rejectionNote: dto.note,
          lastActivityAt: new Date(),
        },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: a.tenantId,
          applicationId: id,
          fromStageId: a.stageId,
          movedById: user.id,
          reason: `Reprovada: ${dto.reason.trim()}`,
        },
      }),
    ]);
    if (dto.notifyCandidate) await this.notifyRejection(user, a);
    await this.audit.log(user.id, 'REJECT', RECRUITMENT_AUDIT.application, id, {
      reason: dto.reason,
      notified: Boolean(dto.notifyCandidate),
    });
    return this.findOne(user, id);
  }

  async withdraw(user: CurrentUserData, id: string, reason?: string) {
    return this.closeActive(user, id, 'WITHDRAWN', 'Desistiu', reason);
  }

  async toTalentPool(user: CurrentUserData, id: string, reason?: string) {
    return this.closeActive(user, id, 'TALENT_POOL', 'Movida para o banco de talentos', reason);
  }

  async reactivate(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (a.status === 'ACTIVE' || a.status === 'HIRED') {
      throw new ConflictException('Esta candidatura já está activa ou concluída.');
    }
    await this.assertValidConsent(a.tenantId, a.candidateId);
    await this.prisma.$transaction([
      this.prisma.jobApplication.update({
        where: { id },
        data: {
          status: 'ACTIVE',
          rejectionReason: null,
          rejectionNote: null,
          stageEnteredAt: new Date(),
          lastActivityAt: new Date(),
        },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: a.tenantId,
          applicationId: id,
          toStageId: a.stageId,
          movedById: user.id,
          reason: 'Candidatura reativada',
        },
      }),
    ]);
    await this.audit.log(user.id, 'REACTIVATE', RECRUITMENT_AUDIT.application, id, {
      from: a.status,
    });
    return this.findOne(user, id);
  }

  async setScore(user: CurrentUserData, id: string, score: number) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    await this.prisma.jobApplication.update({
      where: { id },
      data: { score, lastActivityAt: new Date() },
    });
    await this.audit.log(user.id, 'SCORE', RECRUITMENT_AUDIT.application, id, {
      before: a.score?.toString() ?? null,
      after: score,
    });
    return this.findOne(user, id);
  }

  /** Notas: qualquer perfil com acesso à vaga (gestores avaliam candidatos). */
  async addNote(user: CurrentUserData, id: string, dto: AddNoteDto) {
    assertCanWrite(user);
    const a = await this.findOrThrow(id);
    this.assertVacancyAccess(user, a.vacancy);
    const note = await this.prisma.applicationNote.create({
      data: {
        tenantId: a.tenantId,
        applicationId: id,
        authorId: user.id,
        body: dto.body,
        isPrivate: dto.isPrivate ?? true,
      },
    });
    await this.audit.log(user.id, 'NOTE', RECRUITMENT_AUDIT.application, id, { noteId: note.id });
    return note;
  }

  async bulkMove(user: CurrentUserData, dto: BulkMoveDto): Promise<BulkResult> {
    return this.bulk(dto.ids, id => this.move(user, id, { stageId: dto.stageId }));
  }

  async bulkReject(user: CurrentUserData, dto: BulkRejectDto): Promise<BulkResult> {
    const { ids, ...body } = dto;
    return this.bulk(ids, id => this.reject(user, id, body));
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async bulk(ids: string[], action: (id: string) => Promise<unknown>): Promise<BulkResult> {
    const out: BulkResult = { ok: 0, failed: [] };
    for (const id of [...new Set(ids)]) {
      try {
        await action(id);
        out.ok++;
      } catch (e) {
        out.failed.push({ id, error: e instanceof Error ? e.message : 'Erro desconhecido' });
      }
    }
    return out;
  }

  private async closeActive(
    user: CurrentUserData,
    id: string,
    status: 'WITHDRAWN' | 'TALENT_POOL',
    label: string,
    reason?: string,
  ) {
    this.assertAdmin(user);
    const a = await this.findOrThrow(id);
    if (a.status !== 'ACTIVE')
      throw new ConflictException('Só candidaturas activas podem ser alteradas.');
    await this.prisma.$transaction([
      this.prisma.jobApplication.update({
        where: { id },
        data: { status, lastActivityAt: new Date() },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: a.tenantId,
          applicationId: id,
          fromStageId: a.stageId,
          movedById: user.id,
          reason: reason ? `${label}: ${reason}` : label,
        },
      }),
    ]);
    await this.audit.log(user.id, status, RECRUITMENT_AUDIT.application, id, { reason });
    // Entrada automática no banco geral de talentos (só se houver consentimento válido).
    if (status === 'TALENT_POOL')
      await this.talentPool.addToDefaultPool(a.candidateId, 'END_OF_PROCESS', user.id);
    return this.findOne(user, id);
  }

  /** E-mail de reprovação ao candidato; falha de envio nunca desfaz a reprovação. */
  private async notifyRejection(user: CurrentUserData, a: ApplicationRow): Promise<void> {
    const title = a.vacancy?.title ?? 'a vaga';
    const subject = `Candidatura a ${title}`;
    const body =
      `Olá ${a.candidate.fullName},\n\n` +
      `Agradecemos o interesse demonstrado em "${title}". Após analisar o seu perfil, ` +
      `não será possível avançar com a sua candidatura neste momento.\n\n` +
      `Os seus dados ficam guardados de acordo com o consentimento que nos deu e pode pedir a ` +
      `sua eliminação a qualquer momento.\n\nCom os melhores cumprimentos,\nEquipa de Recrutamento`;
    let status = 'SENT';
    try {
      await this.mail.sendNotification(a.candidate.email, subject, body);
    } catch (e) {
      status = 'FAILED';
      this.logger.warn(`Falha ao enviar e-mail de reprovação (${a.id}): ${(e as Error).message}`);
    }
    await this.prisma.recruitmentCommunication.create({
      data: {
        tenantId: a.tenantId,
        candidateId: a.candidateId,
        applicationId: a.id,
        channel: 'EMAIL',
        subject,
        body,
        status,
        createdById: user.id,
      },
    });
  }

  /** Perguntas eliminatórias: devolve `false` se alguma resposta falhar; `null` sem perguntas. */
  private evaluateKnockout(
    questions: Prisma.JsonValue | null,
    answers?: ApplicationAnswerDto[],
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
      const given = answers?.find(x => x.question === q.question)?.answer?.trim();
      if (!given) {
        passed = false;
        continue;
      }
      if (q.type === 'YES_NO') {
        if (given.toUpperCase() !== q.expected.toUpperCase()) passed = false;
      } else if (q.type === 'NUMBER') {
        if (!(Number(given) >= Number(q.expected))) passed = false;
      }
    }
    return passed;
  }

  private async assertValidConsent(tenantId: string, candidateId: string): Promise<void> {
    const valid = await this.prisma.candidateConsent.count({
      where: {
        tenantId,
        candidateId,
        revokedAt: null,
        OR: [{ retentionUntil: null }, { retentionUntil: { gt: new Date() } }],
      },
    });
    if (valid === 0) {
      throw new ConflictException(
        'O candidato não tem um consentimento válido. Registe ou renove o consentimento primeiro.',
      );
    }
  }

  private isStalled(
    a: { status: string; stageEnteredAt: Date; stage?: { slaDays: number | null } | null },
    defaultSlaDays: number,
  ): boolean {
    if (a.status !== 'ACTIVE') return false;
    const days = a.stage?.slaDays ?? defaultSlaDays;
    return Date.now() - a.stageEnteredAt.getTime() > days * DAY_MS;
  }

  /** Admin/RH/auditoria vêem tudo; os restantes só candidaturas a vagas que gerem. */
  private applyScope(where: Prisma.JobApplicationWhereInput, user: CurrentUserData): void {
    if (
      isRecruitmentAdmin(user) ||
      roleNameOf(user) === 'AUDITOR' ||
      roleNameOf(user) === 'DIRECTOR'
    ) {
      return;
    }
    where.vacancy = {
      OR: [{ hiringManagerId: user.id }, { createdById: user.id }, { recruiterId: user.id }],
    };
  }

  private assertVacancyAccess(
    user: CurrentUserData,
    v: { hiringManagerId: number | null; createdById: number; recruiterId: number | null } | null,
  ): void {
    if (
      isRecruitmentAdmin(user) ||
      roleNameOf(user) === 'AUDITOR' ||
      roleNameOf(user) === 'DIRECTOR'
    ) {
      return;
    }
    if (v && [v.hiringManagerId, v.createdById, v.recruiterId].includes(user.id)) return;
    throw new ForbiddenException('Sem acesso a esta candidatura.');
  }

  private assertAdmin(user: CurrentUserData): void {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador decidem sobre candidaturas.');
    }
  }

  private async findOrThrow(id: string): Promise<ApplicationRow> {
    const tenantId = await this.settings.resolveTenantId();
    const a = await this.prisma.jobApplication.findFirst({
      where: { id, tenantId },
      include: { stage: true, vacancy: true, candidate: CANDIDATE_BRIEF },
    });
    if (!a) throw new NotFoundException('Candidatura não encontrada.');
    return a;
  }
}
