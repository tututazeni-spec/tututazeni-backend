// src/recruitment/interviews/interviews.service.ts
// Aba 2.7 — Entrevistas: agendamento com verificação de conflitos, convites, fichas de
// avaliação (scorecards) cegas entre entrevistadores, consolidação e comparação.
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
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, pageParams, roleNameOf } from '../recruitment-access';
import {
  CancelInterviewDto,
  CreateInterviewDto,
  InterviewQueryDto,
  RescheduleInterviewDto,
  SubmitScorecardDto,
} from './interviews.dto';

const MIN_MS = 60_000;
const GLOBAL_CRITERION = 'Avaliação global';

const INCLUDE = {
  participants: true,
  scorecards: true,
  application: {
    select: {
      id: true,
      vacancyId: true,
      candidate: { select: { id: true, fullName: true, email: true, photoUrl: true } },
      vacancy: { select: { id: true, code: true, title: true, scorecardCriteria: true } },
    },
  },
} satisfies Prisma.RecruitmentInterviewInclude;

type InterviewRow = Prisma.RecruitmentInterviewGetPayload<{ include: typeof INCLUDE }>;

interface Criterion {
  name: string;
  weight: number;
}

@Injectable()
export class InterviewsService {
  private readonly logger = new Logger(InterviewsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {}

  // ─── Agendamento ─────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateInterviewDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: dto.applicationId, tenantId },
      select: { id: true, status: true },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    if (app.status !== 'ACTIVE') {
      throw new ConflictException('Só é possível agendar entrevistas em candidaturas activas.');
    }
    const start = this.futureDate(dto.scheduledAt);
    const duration = dto.durationMinutes ?? 60;
    const participantIds = [...new Set(dto.participantIds)];
    await this.assertUsersExist(participantIds);
    await this.assertNoConflict(tenantId, start, duration, participantIds, dto.applicationId);

    const created = await this.prisma.recruitmentInterview.create({
      data: {
        tenantId,
        applicationId: dto.applicationId,
        type: dto.type,
        mode: dto.mode,
        scheduledAt: start,
        durationMinutes: duration,
        location: dto.location,
        meetingUrl: dto.meetingUrl,
        scorecardDueAt: dto.scorecardDueAt ? new Date(dto.scorecardDueAt) : undefined,
        notes: dto.notes,
        createdById: user.id,
        participants: {
          create: participantIds.map((userId, i) => ({ tenantId, userId, isLead: i === 0 })),
        },
      },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'SCHEDULE', RECRUITMENT_AUDIT.interview, created.id, {
      applicationId: dto.applicationId,
      scheduledAt: start.toISOString(),
    });
    await this.notifyInvite(created, 'convite');
    return this.present(user, created, await this.names([created]));
  }

  async reschedule(user: CurrentUserData, id: string, dto: RescheduleInterviewDto) {
    this.assertAdmin(user);
    const row = await this.findOrThrow(id);
    if (row.status !== 'SCHEDULED') {
      throw new ConflictException('Só entrevistas agendadas podem ser reagendadas.');
    }
    const start = this.futureDate(dto.scheduledAt);
    const duration = dto.durationMinutes ?? row.durationMinutes;
    await this.assertNoConflict(
      row.tenantId,
      start,
      duration,
      row.participants.map(p => p.userId),
      row.applicationId,
      id,
    );
    const updated = await this.prisma.recruitmentInterview.update({
      where: { id },
      data: {
        scheduledAt: start,
        durationMinutes: duration,
        location: dto.location ?? row.location,
        meetingUrl: dto.meetingUrl ?? row.meetingUrl,
      },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'RESCHEDULE', RECRUITMENT_AUDIT.interview, id, {
      from: row.scheduledAt.toISOString(),
      to: start.toISOString(),
    });
    await this.notifyInvite(updated, 'reagendamento');
    return this.present(user, updated, await this.names([updated]));
  }

  async cancel(user: CurrentUserData, id: string, dto: CancelInterviewDto) {
    this.assertAdmin(user);
    const row = await this.findOrThrow(id);
    if (row.status !== 'SCHEDULED')
      throw new ConflictException('Esta entrevista já não está agendada.');
    const updated = await this.prisma.recruitmentInterview.update({
      where: { id },
      data: {
        status: 'CANCELLED',
        notes: dto.reason ? `${row.notes ?? ''}\nCancelada: ${dto.reason}`.trim() : row.notes,
      },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'CANCEL', RECRUITMENT_AUDIT.interview, id, {
      reason: dto.reason,
    });
    await this.notifyInvite(updated, 'cancelamento');
    return this.present(user, updated, await this.names([updated]));
  }

  async markNoShow(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const row = await this.findOrThrow(id);
    if (row.status !== 'SCHEDULED')
      throw new ConflictException('Esta entrevista já não está agendada.');
    const updated = await this.prisma.recruitmentInterview.update({
      where: { id },
      data: { status: 'NO_SHOW' },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'NO_SHOW', RECRUITMENT_AUDIT.interview, id, {});
    return this.present(user, updated, await this.names([updated]));
  }

  // ─── Consulta ────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, query: InterviewQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.RecruitmentInterviewWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.applicationId) where.applicationId = query.applicationId;
    if (query.from || query.to) {
      where.scheduledAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    const seesAll = isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR';
    if (query.mine === 'true' || !seesAll) {
      where.participants = { some: { userId: user.id } };
    }
    const [rows, total] = await Promise.all([
      this.prisma.recruitmentInterview.findMany({
        where,
        include: INCLUDE,
        orderBy: { scheduledAt: 'asc' },
        skip,
        take,
      }),
      this.prisma.recruitmentInterview.count({ where }),
    ]);
    const names = await this.names(rows);
    return buildPaginatedResponse(
      rows.map(r => this.present(user, r, names)),
      total,
      page,
      limit,
    );
  }

  async findOne(user: CurrentUserData, id: string) {
    const row = await this.findOrThrow(id);
    this.assertCanSee(user, row);
    return this.present(user, row, await this.names([row]));
  }

  /** Critérios da ficha: os da vaga ou, sem configuração, uma avaliação global. */
  criteriaFor(row: InterviewRow): Criterion[] {
    const raw = row.application.vacancy?.scorecardCriteria;
    const list = Array.isArray(raw)
      ? raw
          .map(c => c as { name?: string; weight?: number })
          .filter(c => c.name)
          .map(c => ({ name: String(c.name), weight: Number(c.weight ?? 1) || 1 }))
      : [];
    return list.length > 0 ? list : [{ name: GLOBAL_CRITERION, weight: 1 }];
  }

  // ─── Fichas de avaliação ─────────────────────────────────────────────────

  async submitScorecard(user: CurrentUserData, id: string, dto: SubmitScorecardDto) {
    assertCanWrite(user);
    const row = await this.findOrThrow(id);
    if (!row.participants.some(p => p.userId === user.id)) {
      throw new ForbiddenException('Só os entrevistadores desta entrevista preenchem a ficha.');
    }
    if (row.status === 'CANCELLED' || row.status === 'NO_SHOW') {
      throw new ConflictException('Esta entrevista foi cancelada.');
    }
    if (row.scheduledAt.getTime() > Date.now()) {
      throw new ConflictException('A ficha só pode ser preenchida depois da entrevista.');
    }
    const criteria = this.criteriaFor(row);
    let weighted = 0;
    let totalWeight = 0;
    for (const c of criteria) {
      const v = dto.scores[c.name];
      if (!Number.isInteger(v) || v < 1 || v > 5) {
        throw new BadRequestException(`Indique uma nota de 1 a 5 para «${c.name}».`);
      }
      weighted += v * c.weight;
      totalWeight += c.weight;
    }
    const weightedScore = Math.round((weighted / totalWeight) * 100) / 100;
    const data = {
      scores: dto.scores as Prisma.InputJsonValue,
      comments: dto.comments,
      recommendation: dto.recommendation,
      weightedScore,
      submittedAt: new Date(),
    };
    const card = await this.prisma.interviewScorecard.upsert({
      where: { interviewId_evaluatorId: { interviewId: id, evaluatorId: user.id } },
      update: data,
      create: { ...data, tenantId: row.tenantId, interviewId: id, evaluatorId: user.id },
    });

    // Todos os entrevistadores submeteram → entrevista concluída.
    const submitted = await this.prisma.interviewScorecard.count({ where: { interviewId: id } });
    if (row.status === 'SCHEDULED' && submitted >= row.participants.length) {
      await this.prisma.recruitmentInterview.update({
        where: { id },
        data: { status: 'COMPLETED' },
      });
    }
    await this.prisma.jobApplication.update({
      where: { id: row.applicationId },
      data: { lastActivityAt: new Date() },
    });
    await this.audit.log(user.id, 'SCORECARD', RECRUITMENT_AUDIT.interview, id, {
      recommendation: dto.recommendation,
      weightedScore,
    });
    return card;
  }

  /** Média ponderada e recomendações de todos os entrevistadores (só após submeter a sua). */
  async consolidated(user: CurrentUserData, id: string) {
    const row = await this.findOrThrow(id);
    this.assertCanSee(user, row);
    const mine = row.scorecards.some(s => s.evaluatorId === user.id);
    if (!isRecruitmentAdmin(user) && !mine) {
      throw new ForbiddenException('Submeta primeiro a sua ficha para ver as dos colegas.');
    }
    return this.summarize(row.scorecards, this.criteriaFor(row));
  }

  /** Compara candidaturas lado a lado com base nas fichas de todas as entrevistas. */
  async compare(user: CurrentUserData, applicationIds: string[]) {
    this.assertAdmin(user);
    const ids = [...new Set(applicationIds)];
    if (ids.length < 2 || ids.length > 6) {
      throw new BadRequestException('Escolha entre 2 e 6 candidaturas para comparar.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const apps = await this.prisma.jobApplication.findMany({
      where: { tenantId, id: { in: ids } },
      select: {
        id: true,
        score: true,
        candidate: { select: { fullName: true } },
        interviews: { select: { scorecards: true } },
      },
    });
    return apps.map(a => {
      const cards = a.interviews.flatMap(i => i.scorecards);
      const s = this.summarize(cards, []);
      return {
        applicationId: a.id,
        candidate: a.candidate.fullName,
        score: a.score,
        interviews: a.interviews.length,
        averageScore: s.averageScore,
        recommendations: s.recommendations,
      };
    });
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private summarize(
    cards: {
      weightedScore: Prisma.Decimal | null;
      recommendation: string;
      evaluatorId: number;
      scores: Prisma.JsonValue;
      comments: string | null;
    }[],
    criteria: Criterion[],
  ) {
    const scores = cards.map(c => Number(c.weightedScore ?? 0)).filter(n => n > 0);
    const averageScore = scores.length
      ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 100) / 100
      : null;
    const recommendations = { ADVANCE: 0, MAYBE: 0, NO_ADVANCE: 0 } as Record<string, number>;
    for (const c of cards)
      recommendations[c.recommendation] = (recommendations[c.recommendation] ?? 0) + 1;
    return { criteria, averageScore, recommendations, scorecards: cards };
  }

  /** Esconde as fichas dos colegas a quem ainda não submeteu a sua (avaliação cega). */
  /** Nomes dos entrevistadores (os participantes guardam só o id do utilizador). */
  private async names(rows: InterviewRow[]): Promise<Map<number, string>> {
    const ids = [...new Set(rows.flatMap(r => r.participants.map(p => p.userId)))];
    if (ids.length === 0) return new Map();
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true },
    });
    return new Map(users.map(u => [u.id, u.fullName]));
  }

  private present(user: CurrentUserData, row: InterviewRow, names: Map<number, string>) {
    const admin = isRecruitmentAdmin(user);
    const mine = row.scorecards.some(s => s.evaluatorId === user.id);
    const { application, ...rest } = row;
    const vac = application.vacancy;
    return {
      ...rest,
      participants: row.participants.map(p => ({ ...p, fullName: names.get(p.userId) ?? null })),
      candidate: application.candidate,
      vacancy: vac ? { id: vac.id, code: vac.code, title: vac.title } : null,
      criteria: this.criteriaFor(row),
      scorecards:
        admin || mine ? row.scorecards : row.scorecards.filter(s => s.evaluatorId === user.id),
      scorecardsSubmitted: row.scorecards.length,
    };
  }

  private async assertNoConflict(
    tenantId: string,
    start: Date,
    durationMinutes: number,
    participantIds: number[],
    applicationId: string,
    exceptId?: string,
  ) {
    const end = new Date(start.getTime() + durationMinutes * MIN_MS);
    const near = await this.prisma.recruitmentInterview.findMany({
      where: {
        tenantId,
        status: 'SCHEDULED',
        ...(exceptId ? { id: { not: exceptId } } : {}),
        // Janela larga (entrevistas até 8 h); a sobreposição exacta calcula-se abaixo.
        scheduledAt: { gte: new Date(start.getTime() - 8 * 60 * MIN_MS), lt: end },
        OR: [{ participants: { some: { userId: { in: participantIds } } } }, { applicationId }],
      },
      include: { participants: true },
    });
    const clash = near.find(
      i => i.scheduledAt.getTime() + i.durationMinutes * MIN_MS > start.getTime(),
    );
    if (clash) {
      const who =
        clash.applicationId === applicationId ? 'o candidato já tem' : 'um entrevistador já tem';
      throw new ConflictException(
        `Conflito de agenda: ${who} uma entrevista às ${clash.scheduledAt.toISOString()}.`,
      );
    }
  }

  private async assertUsersExist(ids: number[]) {
    const found = await this.prisma.user.count({ where: { id: { in: ids }, active: true } });
    if (found !== ids.length)
      throw new BadRequestException('Algum entrevistador não existe ou está inactivo.');
  }

  private futureDate(iso: string): Date {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime()) || d.getTime() < Date.now() - 5 * MIN_MS) {
      throw new BadRequestException('A data da entrevista tem de ser futura.');
    }
    return d;
  }

  /** Notifica entrevistadores (app) e candidato (e-mail); falhas nunca bloqueiam o agendamento. */
  private async notifyInvite(
    row: InterviewRow,
    kind: 'convite' | 'reagendamento' | 'cancelamento',
  ) {
    const when = row.scheduledAt.toLocaleString('pt-PT', { timeZone: 'Africa/Luanda' });
    const title = row.application.vacancy?.title ?? 'candidatura espontânea';
    try {
      await Promise.all(
        row.participants.map(p =>
          this.notifications.sendToUser(p.userId, {
            type: 'RECRUITMENT_INTERVIEW',
            title: `Entrevista — ${kind}`,
            message: `${row.application.candidate.fullName} · ${title} · ${when}`.slice(0, 500),
            metadata: { interviewId: row.id },
          }),
        ),
      );
      const where = row.meetingUrl ?? row.location ?? 'a confirmar';
      await this.mail.sendNotification(
        row.application.candidate.email,
        `Entrevista — ${kind}`,
        kind === 'cancelamento'
          ? `Olá ${row.application.candidate.fullName},\n\nA entrevista prevista para ${when} foi cancelada. Entraremos em contacto para reagendar.\n\nEquipa de Recrutamento`
          : `Olá ${row.application.candidate.fullName},\n\nA sua entrevista para "${title}" está marcada para ${when} (${row.durationMinutes} min).\nLocal/ligação: ${where}\n\nEquipa de Recrutamento`,
      );
    } catch (e) {
      this.logger.warn(`Falha ao notificar entrevista ${row.id}: ${(e as Error).message}`);
    }
  }

  private assertCanSee(user: CurrentUserData, row: InterviewRow) {
    if (isRecruitmentAdmin(user) || roleNameOf(user) === 'AUDITOR') return;
    if (row.participants.some(p => p.userId === user.id)) return;
    throw new ForbiddenException('Sem acesso a esta entrevista.');
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem entrevistas.');
    }
  }

  private async findOrThrow(id: string): Promise<InterviewRow> {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.recruitmentInterview.findFirst({
      where: { id, tenantId },
      include: INCLUDE,
    });
    if (!row) throw new NotFoundException('Entrevista não encontrada.');
    return row;
  }
}
