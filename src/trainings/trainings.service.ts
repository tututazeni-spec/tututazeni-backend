// src/trainings/trainings.service.ts
import { formatAmount, formatMoney } from '../common/utils/money-format.util';
import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { Prisma, TrainingAssessmentRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertCanAccess, isPrivileged } from '../common/authz/ownership';
import { CurrentUserData } from '../common/types/current-user';
import { AuditService } from '../common/services/audit.service';
import { CompetenciesService } from '../competencies/competencies.service';
import { CertificateIssuanceService } from '../certificates/certificate-issuance.service';
import { LearningPathCertificationService } from '../certificates/learning-path-certification.service';
import { EnrollmentsService } from '../enrollments/enrollments.service';
import {
  JoinDestination,
  JoinSessionResult,
  courseLearnRoute,
  remainingSharePercent,
  sessionJoinWindow,
} from './training-join';
import {
  CreateTrainingDto,
  UpdateTrainingDto,
  TrainingFilterDto,
  CreateTrainingSessionDto,
  UpdateTrainingSessionDto,
  RegisterParticipantDto,
  TrainingsUpdateParticipantStatusDto,
  BulkAttendanceDto,
  BulkCompleteParticipantsDto,
  RateTrainingDto,
  RejectParticipantDto,
  NotifyTrainingDto,
  CreateTrainingDocumentDto,
  LinkTrainingAssessmentDto,
  ParticipantStatus,
  CancelTrainingDto,
  TrainingCalendarFilterDto,
  TransferParticipantDto,
  BulkRegisterParticipantsDto,
  TrainingReportFilterDto,
} from './trainings.dto';
import { buildCsvString } from '../common/utils/csv-export.util';

import { ADMIN_RH_ROLES } from '../auth/enums/role-groups';

// Papéis com acesso total de gestão a QUALQUER formação. Os restantes
// papéis autorizados a criar formações (GESTOR, INSTRUCTOR, DIRECTOR,
// LIDER — ver TrainingController) só gerem as que criaram (createdById),
// mesmo padrão de src/common/authz/ownership.ts usado noutros módulos.
const PRIVILEGED_ROLES = ADMIN_RH_ROLES;

@Injectable()
export class TrainingService {
  private readonly logger = new Logger(TrainingService.name);

  constructor(
    private prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly competencies: CompetenciesService,
    private readonly certificates: CertificateIssuanceService,
    private readonly learningPaths: LearningPathCertificationService,
    private readonly enrollments: EnrollmentsService,
  ) {}

  // ─── HISTÓRICO (docs/trainings-detalhado.md pt.11 — aba "Histórico") ──────
  // Wrapper fino sobre AuditService.log(): nunca deve rebentar a acção
  // principal (mesmo padrão de tolerância a falha do resto do módulo, ex.
  // notificações via notificationLog.create().catch(...)).
  private logHistory(action: string, trainingId: number, userId: number, metadata?: object) {
    return this.audit
      .log({ action, entity: 'Training', entityId: trainingId, userId, metadata })
      .catch(e =>
        this.logger.warn({
          trainingId,
          action,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao registar histórico de formação em AuditLog',
        }),
      );
  }

  // ─── OWNERSHIP ────────────────────────────────────────────────────────────

  private async assertCanManage(trainingId: number, user: CurrentUserData) {
    const training = await this.prisma.read.training.findUnique({
      where: { id: trainingId },
      select: { id: true, createdById: true },
    });
    if (!training) throw new NotFoundException('Treinamento não encontrado');
    assertCanAccess(training, training.createdById ?? -1, user, PRIVILEGED_ROLES);
    return training;
  }

  /** Ownership a partir de uma sessão (para gerir sessões/participantes). */
  private async assertCanManageSession(sessionId: number, user: CurrentUserData) {
    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: sessionId },
      select: { id: true, trainingId: true, training: { select: { createdById: true } } },
    });
    if (!session) throw new NotFoundException('Sessão não encontrada');
    assertCanAccess(session, session.training.createdById ?? -1, user, PRIVILEGED_ROLES);
    return session;
  }

  // ─── CATÁLOGO ─────────────────────────────────────────────────────────────

  async findAll(filters: TrainingFilterDto) {
    const {
      page = 1,
      limit = 20,
      search,
      type,
      level,
      status,
      category,
      instructorId,
      mandatory,
      trainingPlanId,
      priority,
    } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.TrainingWhereInput = {};
    if (status) where.status = status;
    else where.status = 'PUBLISHED';
    if (type) where.type = type;
    if (level) where.level = level;
    if (category) where.category = category;
    if (instructorId) where.instructorId = instructorId;
    if (mandatory !== undefined) where.mandatory = mandatory;
    if (trainingPlanId) where.trainingPlanId = trainingPlanId;
    if (priority) where.priority = priority;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { shortDescription: { contains: search, mode: 'insensitive' } },
        { tags: { has: search } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.read.training.findMany({
        where,
        skip,
        take: limit,
        include: {
          instructor: {
            select: {
              id: true,
              fullName: true,
              avatarUrl: true,
              position: { select: { name: true } },
            },
          },
          _count: { select: { sessions: true, participants: true, ratings: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.training.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  // ─── GESTÃO (separador "Gestão") ────────────────────────────────────────────
  // Ao contrário de findAll() (catálogo público, default status=PUBLISHED),
  // aqui não há default de estado e o resultado é sempre scoped por
  // ownership: ADMIN/RH vêem tudo, os restantes papéis que podem criar
  // formações (GESTOR/INSTRUCTOR/DIRECTOR/LIDER) só vêem as suas.
  async findForManagement(filters: TrainingFilterDto, user: CurrentUserData) {
    const { page = 1, limit = 20, status, type, category, trainingPlanId, priority } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.TrainingWhereInput = {};
    if (status) where.status = status;
    if (type) where.type = type;
    if (category) where.category = category;
    if (trainingPlanId) where.trainingPlanId = trainingPlanId;
    if (priority) where.priority = priority;
    if (!isPrivileged(user, PRIVILEGED_ROLES)) where.createdById = user.id;

    const [data, total] = await Promise.all([
      this.prisma.read.training.findMany({
        where,
        skip,
        take: limit,
        include: {
          instructor: { select: { id: true, fullName: true } },
          createdBy: { select: { id: true, fullName: true } },
          _count: { select: { sessions: true, participants: true, ratings: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.training.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: number, user?: CurrentUserData) {
    const t = await this.prisma.read.training.findUnique({
      where: { id },
      include: {
        instructor: {
          select: {
            id: true,
            fullName: true,
            email: true,
            avatarUrl: true,
            position: { select: { name: true } },
          },
        },
        externalInstructor: {
          select: {
            id: true,
            name: true,
            entity: true,
            photoUrl: true,
            user: { select: { avatarUrl: true } },
          },
        },
        createdBy: { select: { id: true, fullName: true } },
        coInstructors: {
          include: { user: { select: { id: true, fullName: true, avatarUrl: true } } },
        },
        competencies: { include: { competency: { select: { id: true, name: true } } } },
        documents: {
          include: { uploadedBy: { select: { id: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
        assessmentLinks: {
          include: { assessment: { select: { id: true, title: true, type: true, status: true } } },
        },
        sessions: {
          include: {
            _count: { select: { participants: true } },
          },
          orderBy: { sessionDate: 'asc' },
        },
        ratings: {
          include: { user: { select: { id: true, fullName: true, avatarUrl: true } } },
          take: 10,
          orderBy: { createdAt: 'desc' },
        },
        _count: { select: { sessions: true, participants: true, ratings: true } },
      },
    });
    if (!t) throw new NotFoundException('Treinamento não encontrado');

    // Calcular rating médio
    const avgRating = await this.prisma.read.trainingRating.aggregate({
      where: { trainingId: id },
      _avg: { rating: true },
    });

    const totalCost = this.computeTotalCost(t);
    // canManage: calculado no servidor (em vez de reimplementado no
    // frontend) para o botão "Gerir" da UI — nunca confiar num cálculo de
    // autorização feito no cliente.
    const canManage = user
      ? String(user.id) === String(t.createdById ?? -1) || isPrivileged(user, PRIVILEGED_ROLES)
      : false;

    // Sessões em que o utilizador autenticado já tem inscrição activa (ou em
    // espera/aprovação) — o frontend esconde «Inscrever-me» nessas.
    const mine = user
      ? await this.prisma.read.trainingParticipant.findMany({
          where: {
            session: { trainingId: id },
            userId: Number(user.id),
            status: { notIn: ['CANCELLED', 'REJECTED'] },
          },
          select: {
            sessionId: true,
            status: true,
            joinedAt: true,
            session: { select: { sessionDate: true, durationMinutes: true } },
          },
        })
      : [];

    return {
      ...t,
      // Rascunhos de sessão só são visíveis a quem gere a formação.
      sessions: canManage ? t.sessions : t.sessions.filter(s => s.published),
      avgRating: Math.round((avgRating._avg.rating ?? 0) * 10) / 10,
      totalCost,
      canManage,
      mySessionIds: mine.map(p => p.sessionId),
      // Janela de entrada calculada no servidor (o frontend não replica a regra).
      myParticipations: mine.map(p => {
        const w = sessionJoinWindow(p.session);
        return {
          sessionId: p.sessionId,
          status: p.status,
          joinedAt: p.joinedAt,
          joinOpensAt: w.opensAt,
          joinClosesAt: w.closesAt,
        };
      }),
    };
  }

  private computeTotalCost(t: {
    instructorCost: number | null;
    materialCost: number | null;
    transportCost: number | null;
    foodCost: number | null;
    lodgingCost: number | null;
    otherCosts: number | null;
    cost: number | null;
  }): number {
    const parts = [
      t.instructorCost,
      t.materialCost,
      t.transportCost,
      t.foodCost,
      t.lodgingCost,
      t.otherCosts,
    ];
    const anySet = parts.some(p => p != null);
    if (!anySet) return t.cost ?? 0;
    return parts.reduce((sum: number, p) => sum + (p ?? 0), 0);
  }

  async create(dto: CreateTrainingDto, creatorId: number) {
    const { competencyIds, coInstructorIds, ...data } = dto;

    const training = await this.prisma.training.create({
      data: {
        title: data.title,
        code: data.code,
        shortDescription: data.shortDescription,
        description: data.description,
        objectives: data.objectives,
        targetAudience: data.targetAudience,
        type: data.type,
        level: data.level,
        status: data.status ?? 'DRAFT',
        category: data.category,
        thematicArea: data.thematicArea,
        tags: data.tags ?? [],
        language: data.language ?? 'pt',
        workloadHours: data.workloadHours,
        thumbnailUrl: data.thumbnailUrl,
        colorIndex: data.colorIndex,
        prerequisites: data.prerequisites,
        instructorId: data.instructorId,
        externalInstructorId: data.externalInstructorId,
        trainingEntity: data.trainingEntity,
        classDescription: data.classDescription,
        modalityDetails: data.modalityDetails,
        mandatory: data.mandatory ?? false,
        passingScore: data.passingScore ?? 70,
        issueCertificate: data.issueCertificate ?? false,
        completionMode: data.completionMode,
        minAttendancePercent: data.minAttendancePercent,
        cost: data.cost,
        startDate: data.startDate ? new Date(data.startDate) : null,
        endDate: data.endDate ? new Date(data.endDate) : null,
        completionDeadlineDays: data.completionDeadlineDays,
        schedule: data.schedule,
        roomLocation: data.roomLocation,
        capacity: data.capacity,
        plannedSessionsCount: data.plannedSessionsCount,
        requiresApproval: data.requiresApproval ?? false,
        requiredResources: data.requiredResources ?? [],
        instructorCost: data.instructorCost,
        materialCost: data.materialCost,
        transportCost: data.transportCost,
        foodCost: data.foodCost,
        lodgingCost: data.lodgingCost,
        otherCosts: data.otherCosts,
        plannedBudget: data.plannedBudget,
        priority: data.priority ?? 'MEDIUM',
        responsibleId: data.responsibleId,
        trainingPlanId: data.trainingPlanId,
        courseId: data.courseId,
        learningPathId: data.learningPathId,
        targetDeptIds: data.targetDeptIds ?? [],
        targetUnitIds: data.targetUnitIds ?? [],
        targetPositionIds: data.targetPositionIds ?? [],
        createdById: creatorId,
      },
      include: { instructor: { select: { id: true, fullName: true } } },
    });

    await this.syncCompetencies(training.id, competencyIds);
    await this.syncCoInstructors(training.id, coInstructorIds);
    this.logHistory('CREATE', training.id, creatorId, { title: training.title });

    return training;
  }

  async update(id: number, dto: UpdateTrainingDto, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const { competencyIds, coInstructorIds, ...data } = dto;

    const training = await this.prisma.training.update({
      where: { id },
      data: {
        ...data,
        tags: data.tags ?? undefined,
        requiredResources: data.requiredResources ?? undefined,
        targetDeptIds: data.targetDeptIds ?? undefined,
        targetUnitIds: data.targetUnitIds ?? undefined,
        targetPositionIds: data.targetPositionIds ?? undefined,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        endDate: data.endDate ? new Date(data.endDate) : undefined,
      },
    });

    if (competencyIds !== undefined) await this.syncCompetencies(id, competencyIds);
    if (coInstructorIds !== undefined) await this.syncCoInstructors(id, coInstructorIds);
    this.logHistory('UPDATE', id, user.id, { fields: Object.keys(data) });

    return training;
  }

  private async syncCompetencies(trainingId: number, competencyIds?: number[]) {
    if (competencyIds === undefined) return;
    await this.prisma.trainingCompetency.deleteMany({ where: { trainingId } });
    if (competencyIds.length === 0) return;
    await this.prisma.trainingCompetency.createMany({
      data: competencyIds.map(competencyId => ({ trainingId, competencyId })),
      skipDuplicates: true,
    });
  }

  private async syncCoInstructors(trainingId: number, coInstructorIds?: number[]) {
    if (coInstructorIds === undefined) return;
    await this.prisma.trainingCoInstructor.deleteMany({ where: { trainingId } });
    if (coInstructorIds.length === 0) return;
    await this.prisma.trainingCoInstructor.createMany({
      data: coInstructorIds.map(userId => ({ trainingId, userId })),
      skipDuplicates: true,
    });
  }

  async publish(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const training = await this.prisma.training.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    this.logHistory('PUBLISH', id, user.id);
    await this.notifyTrainingPublished(id, training.title);
    return training;
  }

  /** Notifica os participantes (não cancelados/rejeitados) de que a formação foi publicada. */
  private async notifyTrainingPublished(trainingId: number, title: string) {
    try {
      const participants = await this.prisma.read.trainingParticipant.findMany({
        where: {
          session: { trainingId },
          status: { notIn: ['CANCELLED', 'REJECTED'] },
        },
        select: { userId: true },
        distinct: ['userId'],
      });
      if (participants.length === 0) return;
      await this.prisma.notificationLog.createMany({
        data: participants.map(p => ({
          userId: p.userId,
          type: 'TRAINING_PUBLISHED',
          title: 'Formação publicada',
          message: `A formação "${title}" foi publicada e estás incluído nela.`,
          category: 'LMS' as const,
          actionUrl: '/trainings',
          metadata: JSON.stringify({ trainingId }),
        })),
      });
    } catch (e) {
      this.logger.warn({
        trainingId,
        action: 'TRAINING_PUBLISHED',
        err: { message: e instanceof Error ? e.message : String(e) },
        msg: 'Falha ao notificar participantes da formação publicada',
      });
    }
  }

  async archive(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const training = await this.prisma.training.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
    this.logHistory('ARCHIVE', id, user.id);
    return training;
  }

  // docs/trainings-detalhado.md pt.3 — acções "cancelar"/"concluir" da
  // formação (distintas de cancelParticipant/updateParticipantStatus, que
  // operam ao nível do participante).
  async cancel(id: number, dto: CancelTrainingDto, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const t = await this.prisma.read.training.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!t) throw new NotFoundException('Treinamento não encontrado');
    if (t.status === 'CANCELLED' || t.status === 'COMPLETED') {
      throw new ConflictException('Formação já terminada — não pode ser cancelada');
    }
    const training = await this.prisma.training.update({
      where: { id },
      data: { status: 'CANCELLED', cancellationReason: dto.reason },
    });
    this.logHistory('CANCEL', id, user.id, { reason: dto.reason ?? null });
    return training;
  }

  async complete(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const t = await this.prisma.read.training.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!t) throw new NotFoundException('Treinamento não encontrado');
    if (t.status !== 'PUBLISHED') {
      throw new ConflictException('Só uma formação publicada pode ser concluída');
    }
    const training = await this.prisma.training.update({
      where: { id },
      data: { status: 'COMPLETED' },
    });
    this.logHistory('COMPLETE', id, user.id);
    return training;
  }

  async remove(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    // FIX: `as any` desnecessário — findOne() já devolve `_count`/`status`
    // totalmente tipados via o `include` da própria query.
    const t = await this.findOne(id);
    if (t._count.participants > 0 && t.status === 'PUBLISHED') {
      throw new ForbiddenException(
        'Treinamento com participantes não pode ser eliminado. Archive-o primeiro.',
      );
    }
    // TrainingRating.trainingId → Training é ON DELETE RESTRICT (só as
    // sessões/participantes cascateiam) — um treinamento ARCHIVED (que passa
    // no guard acima) pode perfeitamente já ter avaliações, e o delete()
    // rebentava com uma violação de FK em bruto (500) em vez de um 4xx limpo.
    if (t._count.ratings > 0) {
      throw new ForbiddenException('Treinamento com avaliações não pode ser eliminado.');
    }
    await this.prisma.training.delete({ where: { id } });
    // AuditLog.entityId não tem FK para Training — o registo de eliminação
    // sobrevive ao delete() acima e continua consultável via getHistory(),
    // ainda que a formação já não exista.
    this.logHistory('DELETE', id, user.id, { title: t.title });
    return { message: 'Treinamento eliminado' };
  }

  // ─── SESSÕES ──────────────────────────────────────────────────────────────

  async createSession(dto: CreateTrainingSessionDto, user: CurrentUserData) {
    await this.assertCanManage(dto.trainingId, user);
    const session = await this.prisma.trainingSession.create({
      data: {
        trainingId: dto.trainingId,
        title: dto.title,
        sessionDate: new Date(dto.sessionDate),
        sessionEndDate: dto.sessionEndDate ? new Date(dto.sessionEndDate) : null,
        durationMinutes: dto.durationMinutes,
        modality: dto.modality,
        location: dto.location,
        meetingUrl: dto.meetingUrl,
        maxParticipants: dto.maxParticipants ?? 0,
        waitlistEnabled: dto.waitlistEnabled ?? true,
        notes: dto.notes,
        // Nasce em rascunho; só fica visível e inscrevível depois de publicada.
        published: false,
      },
    });
    this.logHistory('SESSION_CREATE', dto.trainingId, user.id, {
      sessionId: session.id,
      sessionDate: session.sessionDate,
    });
    return session;
  }

  /** Publica uma sessão em rascunho: passa a visível e a aceitar inscrições. */
  async publishSession(id: number, user: CurrentUserData) {
    const session = await this.assertCanManageSession(id, user);
    const current = await this.prisma.read.trainingSession.findUnique({
      where: { id: session.id },
      select: { published: true },
    });
    if (current?.published) {
      throw new ConflictException('A sessão já está publicada');
    }
    const updated = await this.prisma.trainingSession.update({
      where: { id },
      data: { published: true },
    });
    this.logHistory('SESSION_PUBLISH', session.trainingId, user.id, { sessionId: id });
    return updated;
  }

  async updateSession(id: number, dto: UpdateTrainingSessionDto, user: CurrentUserData) {
    const session = await this.assertCanManageSession(id, user);
    const updated = await this.prisma.trainingSession.update({ where: { id }, data: dto });
    this.logHistory('SESSION_UPDATE', session.trainingId, user.id, { sessionId: id });
    return updated;
  }

  async removeSession(id: number, user: CurrentUserData) {
    const session = await this.assertCanManageSession(id, user);
    const withCount = await this.prisma.read.trainingSession.findUnique({
      where: { id: session.id },
      include: { _count: { select: { participants: true } } },
    });
    // FIX: `as any` desnecessário — `_count` já vem tipado do `include` acima.
    if (withCount && withCount._count.participants > 0) {
      throw new BadRequestException('Sessão com participantes não pode ser eliminada');
    }
    await this.prisma.trainingSession.delete({ where: { id } });
    this.logHistory('SESSION_REMOVE', session.trainingId, user.id, { sessionId: id });
    return { message: 'Sessão eliminada' };
  }

  // ─── INSCRIÇÕES ───────────────────────────────────────────────────────────

  // NOTA: inscrever outra pessoa (POST /trainings/sessions/register) é
  // operacional — não scoped por ownership da formação — mesmo padrão
  // (deliberadamente amplo) de getSessionParticipants/getAttendanceReport
  // abaixo: um GESTOR pode gerir inscrições de sessões de formações que
  // não criou, tal como já podia antes de este módulo ganhar mais criadores.
  async registerParticipant(dto: RegisterParticipantDto) {
    // Verificar se já está inscrito
    const existing = await this.prisma.trainingParticipant.findFirst({
      where: { sessionId: dto.sessionId, userId: dto.userId, status: { not: 'CANCELLED' } },
    });
    if (existing) throw new ConflictException('Utilizador já inscrito nesta sessão');

    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: dto.sessionId },
      // Contar apenas participantes activos — sem este filtro, uma vaga
      // liberta por cancelamento nunca era recuperada, esgotando
      // permanentemente a sessão para futuras inscrições.
      include: {
        _count: { select: { participants: { where: { status: { not: 'CANCELLED' } } } } },
        training: { select: { requiresApproval: true } },
      },
    });
    if (!session) throw new NotFoundException('Sessão não encontrada');
    if (!session.published) {
      throw new ConflictException('A sessão ainda não foi publicada');
    }

    // Formação com aprovação obrigatória: a inscrição fica PENDING_APPROVAL
    // sem reservar vaga (a vaga só é verificada quando um gestor aprova, ver
    // approveParticipant()) — não faz sentido decidir vaga/lista de espera
    // para um pedido que ainda pode ser rejeitado.
    if (session.training.requiresApproval) {
      const participant = await this.prisma.trainingParticipant.upsert({
        where: { sessionId_userId: { sessionId: dto.sessionId, userId: dto.userId } },
        create: { sessionId: dto.sessionId, userId: dto.userId, status: 'PENDING_APPROVAL' },
        update: {
          status: 'PENDING_APPROVAL',
          cancellationReason: null,
          completedAt: null,
          finalScore: null,
          attendedHours: null,
        },
        include: { user: { select: { id: true, fullName: true } } },
      });
      this.logHistory('PARTICIPANT_REGISTER', session.trainingId, dto.userId, {
        sessionId: dto.sessionId,
        status: participant.status,
      });
      return participant;
    }

    // FIX: casts `as any` desnecessários — `session` já vem tipado do
    // findUnique() acima (maxParticipants/waitlistEnabled são colunas
    // directas de TrainingSession; `_count.participants` vem do `include`).
    // Verificar vagas
    const hasVacancy =
      session.maxParticipants === 0 || session._count.participants < session.maxParticipants;

    const status =
      !hasVacancy && session.waitlistEnabled
        ? ParticipantStatus.WAITLIST
        : !hasVacancy
          ? (() => {
              throw new BadRequestException('Sessão sem vagas disponíveis');
            })()
          : ParticipantStatus.REGISTERED;

    // upsert em vez de create: (sessionId, userId) é @@unique, e uma
    // inscrição cancelada anteriormente já ocupa essa combinação — um
    // create() directo rebentava sempre com violação de unicidade ao
    // tentar reinscrever-se na mesma sessão após cancelar.
    const participant = await this.prisma.trainingParticipant.upsert({
      where: { sessionId_userId: { sessionId: dto.sessionId, userId: dto.userId } },
      create: { sessionId: dto.sessionId, userId: dto.userId, status },
      update: {
        status,
        cancellationReason: null,
        completedAt: null,
        finalScore: null,
        attendedHours: null,
      },
      include: { user: { select: { id: true, fullName: true } } },
    });
    this.logHistory('PARTICIPANT_REGISTER', session.trainingId, dto.userId, {
      sessionId: dto.sessionId,
      status: participant.status,
    });

    // Notificar
    await this.prisma.notificationLog
      .create({
        data: {
          userId: dto.userId,
          type: 'TRAINING_REGISTERED',
          message:
            status === 'WAITLIST'
              ? 'Ficaste na lista de espera para um treinamento'
              : 'Inscrição confirmada num treinamento',
          metadata: JSON.stringify({}),
        },
      })
      .catch(e =>
        this.logger.warn({
          userId: dto.userId,
          sessionId: dto.sessionId,
          action: 'TRAINING_REGISTERED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao notificar utilizador de inscrição em treinamento',
        }),
      );

    return participant;
  }

  async cancelParticipant(participantId: number, userId: number, reason?: string) {
    const p = await this.prisma.read.trainingParticipant.findUnique({
      where: { id: participantId },
      include: { session: { select: { trainingId: true } } },
    });
    if (!p) throw new NotFoundException('Inscrição não encontrada');
    // FIX: casts `as any` desnecessários — `p` já vem tipado do findUnique()
    // acima (userId/sessionId são colunas directas de TrainingParticipant).
    if (p.userId !== userId) throw new ForbiddenException('Sem permissão');

    await this.prisma.trainingParticipant.update({
      where: { id: participantId },
      data: { status: 'CANCELLED', cancellationReason: reason },
    });
    this.logHistory('PARTICIPANT_CANCEL', p.session.trainingId, userId, { reason: reason ?? null });

    // Promover o primeiro da lista de espera
    const nextWaitlist = await this.prisma.read.trainingParticipant.findFirst({
      where: { sessionId: p.sessionId, status: 'WAITLIST' },
      orderBy: { createdAt: 'asc' },
    });
    if (nextWaitlist) {
      await this.prisma.trainingParticipant.update({
        where: { id: nextWaitlist.id },
        data: { status: 'REGISTERED' },
      });
      await this.prisma.notificationLog
        .create({
          data: {
            userId: nextWaitlist.userId,
            type: 'TRAINING_WAITLIST_PROMOTED',
            message: '🎉 Saíste da lista de espera! Inscrição confirmada.',
            metadata: JSON.stringify({}),
          },
        })
        .catch(e =>
          this.logger.warn({
            userId: nextWaitlist.userId,
            participantId,
            action: 'TRAINING_WAITLIST_PROMOTED',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao notificar promoção de lista de espera',
          }),
        );
    }

    return { message: 'Inscrição cancelada', waitlistPromoted: !!nextWaitlist };
  }

  // docs/trainings-detalhado.md pt.5/6 — "transferir de turma": move um
  // participante de uma sessão/turma para outra, reutilizando as mesmas
  // regras de vagas/lista de espera do registerParticipant() (em vez de só
  // trocar sessionId, o que ignoraria capacidade da turma de destino).
  async transferParticipant(participantId: number, dto: TransferParticipantDto) {
    const p = await this.prisma.read.trainingParticipant.findUnique({
      where: { id: participantId },
    });
    if (!p) throw new NotFoundException('Inscrição não encontrada');
    if (p.sessionId === dto.targetSessionId) {
      throw new ConflictException('O participante já está nesta turma/sessão');
    }

    const registered = await this.registerParticipant({
      sessionId: dto.targetSessionId,
      userId: p.userId,
      allowWaitlist: true,
    });

    await this.prisma.trainingParticipant.update({
      where: { id: participantId },
      data: { status: 'CANCELLED', cancellationReason: 'Transferido para outra turma/sessão' },
    });

    // Promover lista de espera da sessão de origem (mesma lógica de
    // cancelParticipant — a vaga libertada não pode ficar perdida).
    const nextWaitlist = await this.prisma.read.trainingParticipant.findFirst({
      where: { sessionId: p.sessionId, status: 'WAITLIST' },
      orderBy: { createdAt: 'asc' },
    });
    if (nextWaitlist) {
      await this.prisma.trainingParticipant.update({
        where: { id: nextWaitlist.id },
        data: { status: 'REGISTERED' },
      });
    }

    return registered;
  }

  // docs/trainings-detalhado.md pt.6 — "inscrever em massa". Reutiliza
  // registerParticipant() por utilizador em vez de um createMany, para
  // manter as mesmas regras de vaga/lista de espera/aprovação por pessoa.
  async bulkRegisterParticipants(dto: BulkRegisterParticipantsDto) {
    const results: { userId: number; status: string; error?: string }[] = [];
    for (const userId of dto.userIds) {
      try {
        const p = await this.registerParticipant({
          sessionId: dto.sessionId,
          userId,
          allowWaitlist: dto.allowWaitlist,
        });
        results.push({ userId, status: p.status });
      } catch (e) {
        results.push({
          userId,
          status: 'ERROR',
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    return {
      registered: results.filter(r => r.status !== 'ERROR').length,
      failed: results.filter(r => r.status === 'ERROR').length,
      results,
    };
  }

  // NOTA: sem ownership — mesmo motivo de getSessionParticipants acima.
  async updateParticipantStatus(
    id: number,
    dto: TrainingsUpdateParticipantStatusDto,
    actorId?: number,
  ) {
    const p = await this.prisma.read.trainingParticipant.findUnique({ where: { id } });
    if (!p) throw new NotFoundException('Participante não encontrado');

    const updated = await this.prisma.trainingParticipant.update({
      where: { id },
      data: {
        status: dto.status,
        finalScore: dto.finalScore,
        attendedHours: dto.attendedHours,
        cancellationReason: dto.cancellationReason,
        completedAt: dto.status === 'COMPLETED' ? new Date() : undefined,
      },
    });

    // FIX: casts `as any` desnecessários — `p` já vem tipado do findUnique()
    // acima, e `session`/`session.training` já vêm tipados do `include`.
    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: p.sessionId },
      include: { training: true },
    });
    const training = session?.training;
    if (training) {
      this.logHistory(
        dto.status === 'COMPLETED' ? 'PARTICIPANT_COMPLETE' : 'PARTICIPANT_STATUS_UPDATE',
        training.id,
        actorId ?? p.userId,
        { participantId: id, userId: p.userId, status: dto.status },
      );
    }

    // Emissão centralizada: a regra (formação com `issueCertificate`), a nota mínima e a
    // idempotência são revalidadas no servidor a partir da BD.
    // Nos modos ATTENDANCE/HYBRID a presença registada também pode tornar o participante elegível.
    if (
      dto.status === 'ATTENDED' &&
      training &&
      training.completionMode !== 'MANUAL' &&
      training.issueCertificate
    ) {
      await this.issueCertificate(p.userId, training.id, actorId);
    }
    if (dto.status === 'COMPLETED') {
      if (training) await this.issueCertificate(p.userId, training.id, actorId);

      // docs/trainings-detalhado.md — Fluxo completo: Conclusão →
      // Certificação → Competências → PDI/Carreira (ver comentário em
      // CompetenciesService.updateFromTraining).
      if (training) {
        await this.competencies.updateFromTraining(p.userId, training.id).catch(e =>
          this.logger.warn({
            userId: p.userId,
            trainingId: training.id,
            action: 'TRAINING_COMPLETED_COMPETENCIES',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao actualizar competências após conclusão de treinamento',
          }),
        );
      }

      // XP
      await this.prisma.userPoints
        .upsert({
          where: { userId: p.userId },
          create: { userId: p.userId, points: 100 },
          update: { points: { increment: 100 } },
        })
        .catch(e =>
          this.logger.warn({
            userId: p.userId,
            participantId: id,
            action: 'TRAINING_COMPLETED_XP',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao atribuir XP por conclusão de treinamento',
          }),
        );
    }

    return updated;
  }

  /** Marca vários participantes como concluídos; cada um é tratado à parte (um erro não perde os outros). */
  async bulkComplete(dto: BulkCompleteParticipantsDto, actorId: number) {
    const results: { participantId: number; ok: boolean; error?: string }[] = [];
    for (const participantId of dto.participantIds) {
      try {
        await this.updateParticipantStatus(
          participantId,
          { status: 'COMPLETED', finalScore: dto.finalScore },
          actorId,
        );
        results.push({ participantId, ok: true });
      } catch (e) {
        results.push({
          participantId,
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }
    const completed = results.filter(r => r.ok).length;
    return { total: results.length, completed, failed: results.length - completed, results };
  }

  // ─── PRESENÇA EM MASSA ────────────────────────────────────────────────────

  // NOTA: sem ownership — mesmo motivo de getSessionParticipants acima.
  async bulkAttendance(dto: BulkAttendanceDto, registrarId: number) {
    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: dto.sessionId },
    });
    if (!session) throw new NotFoundException('Sessão não encontrada');

    const participants = await this.prisma.read.trainingParticipant.findMany({
      where: { sessionId: dto.sessionId, status: 'REGISTERED' },
    });

    const presentSet = new Set(dto.presentUserIds);
    let attended = 0;
    let absent = 0;

    for (const p of participants) {
      const isPresent = presentSet.has(p.userId);
      await this.prisma.trainingParticipant.update({
        where: { id: p.id },
        data: { status: isPresent ? 'ATTENDED' : 'ABSENT' },
      });
      isPresent ? attended++ : absent++;
    }

    // Registar no log de auditoria
    await this.prisma.notificationLog
      .create({
        data: {
          userId: registrarId,
          type: 'TRAINING_ATTENDANCE_RECORDED',
          message: `Presença registada: ${attended} presentes, ${absent} ausentes`,
          metadata: JSON.stringify({}),
        },
      })
      .catch(e =>
        this.logger.warn({
          userId: registrarId,
          sessionId: dto.sessionId,
          action: 'TRAINING_ATTENDANCE_RECORDED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao registar notificação de presença em massa',
        }),
      );

    // Nos modos ATTENDANCE/HYBRID a presença pode completar os critérios da formação.
    const training = await this.prisma.read.training.findUnique({
      where: { id: session.trainingId },
      select: { completionMode: true, issueCertificate: true },
    });
    if (training) {
      for (const p of participants) {
        if (presentSet.has(p.userId)) {
          await this.certifyIfAttendanceCounts(p.userId, session.trainingId, training, registrarId);
        }
      }
    }

    this.logHistory('BULK_ATTENDANCE', session.trainingId, registrarId, {
      sessionId: dto.sessionId,
      attended,
      absent,
    });

    return { sessionId: dto.sessionId, attended, absent, total: participants.length };
  }

  /** Presença só conta para certificado nos modos ATTENDANCE/HYBRID de formações que o emitem. */
  private async certifyIfAttendanceCounts(
    userId: number,
    trainingId: number,
    training: { completionMode: string; issueCertificate: boolean },
    actorId?: number,
  ) {
    if (training.completionMode !== 'MANUAL' && training.issueCertificate) {
      await this.issueCertificate(userId, trainingId, actorId);
    }
  }

  // ─── ENTRAR / INICIAR (ponte formação → execução) ─────────────────────────

  /**
   * POST /trainings/sessions/:sessionId/join — o utilizador autenticado entra na
   * sessão em que está inscrito. Só actua sobre a inscrição do PRÓPRIO utilizador
   * (o userId vem do token, nunca do pedido).
   *
   * - Janela: abre TRAINING_JOIN_EARLY_MINUTES antes do início e fecha no fim.
   * - Online/híbrida com link → devolve o link; com curso → garante a matrícula.
   * - Presencial (ou híbrida sem link nem curso) → só grava `joinedAt` (check-in
   *   pedido); a presença (ATTENDED) é confirmada pelo formador em bulkAttendance.
   * - Online sem link nem curso → erro, sem registar nada.
   * - Idempotente: `joinedAt` só é escrito uma vez e o estado nunca retrocede.
   */
  async joinSession(sessionId: number, user: CurrentUserData): Promise<JoinSessionResult> {
    const userId = Number(user.id);

    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: sessionId },
      include: {
        training: {
          select: {
            id: true,
            courseId: true,
            completionMode: true,
            minAttendancePercent: true,
            issueCertificate: true,
          },
        },
      },
    });
    if (!session) throw new NotFoundException('Sessão não encontrada');

    // Ownership: a inscrição é procurada pela chave (sessão, utilizador do token).
    const participant = await this.prisma.trainingParticipant.findUnique({
      where: { sessionId_userId: { sessionId, userId } },
    });
    if (!participant || participant.userId !== userId) {
      throw new NotFoundException('Não estás inscrito nesta sessão');
    }
    if (!['REGISTERED', 'ATTENDED', 'COMPLETED'].includes(participant.status)) {
      throw new ForbiddenException(
        participant.status === 'WAITLIST'
          ? 'Estás em lista de espera para esta sessão'
          : participant.status === 'PENDING_APPROVAL'
            ? 'A tua inscrição ainda aguarda aprovação'
            : 'A tua inscrição nesta sessão não está activa',
      );
    }

    const now = new Date();
    const window = sessionJoinWindow(session);
    if (now < window.opensAt) {
      // A hora de abertura vai no payload de GET /trainings/:id e /trainings/my
      // (joinOpensAt); o filtro global de exceções só propaga `message`.
      throw new BadRequestException('A entrada ainda não está aberta para esta sessão');
    }
    if (now > window.closesAt) {
      throw new BadRequestException('A sessão já terminou');
    }

    const training = session.training;
    const meetingUrl = session.meetingUrl?.trim() || null;
    const courseId = training.courseId;

    // Destino. Presencial nunca abre nada: só check-in.
    let kind: 'MEETING' | 'COURSE' | 'CHECKIN';
    if (session.modality === 'PRESENTIAL') kind = 'CHECKIN';
    else if (meetingUrl) kind = 'MEETING';
    else if (courseId) kind = 'COURSE';
    else if (session.modality === 'ONLINE') {
      throw new BadRequestException('Link ainda não disponível');
    } else kind = 'CHECKIN';

    // Matrícula no curso associado. Se o curso é o destino principal, uma falha
    // impede a entrada (antes de registar presença); se o destino é a reunião,
    // o curso é só um extra e a falha não bloqueia.
    let courseRoute: string | undefined;
    if (courseId && kind !== 'CHECKIN') {
      if (kind === 'COURSE') {
        await this.ensureCourseEnrollment(userId, courseId);
        courseRoute = courseLearnRoute(courseId);
      } else {
        try {
          await this.ensureCourseEnrollment(userId, courseId);
          courseRoute = courseLearnRoute(courseId);
        } catch (e) {
          this.logger.warn({
            userId,
            sessionId,
            courseId,
            err: { message: e instanceof Error ? e.message : 'erro desconhecido' },
            msg: 'Matrícula no curso associado falhou; a entrada na reunião segue',
          });
        }
      }
    }

    // joinedAt: escrito uma única vez (condição joinedAt = null → seguro com cliques repetidos).
    let joinedAt = participant.joinedAt;
    let firstJoin = false;
    if (!joinedAt) {
      const claimed = await this.prisma.trainingParticipant.updateMany({
        where: { id: participant.id, joinedAt: null },
        data: { joinedAt: now },
      });
      if (claimed.count === 1) {
        joinedAt = now;
        firstJoin = true;
      } else {
        const fresh = await this.prisma.trainingParticipant.findUnique({
          where: { id: participant.id },
          select: { joinedAt: true },
        });
        joinedAt = fresh?.joinedAt ?? now;
      }
    }

    // Presença automática (online/curso): só quando o atraso não compromete
    // minAttendancePercent; caso contrário fica REGISTERED para o formador decidir.
    let status: string = participant.status;
    if (kind !== 'CHECKIN' && participant.status === 'REGISTERED') {
      if (remainingSharePercent(session, joinedAt) >= training.minAttendancePercent) {
        const moved = await this.prisma.trainingParticipant.updateMany({
          where: { id: participant.id, status: 'REGISTERED' },
          data: { status: 'ATTENDED' },
        });
        status = 'ATTENDED';
        if (moved.count === 1) {
          await this.certifyIfAttendanceCounts(userId, training.id, training, userId);
        }
      }
    }

    const late = joinedAt.getTime() > session.sessionDate.getTime();

    if (firstJoin) {
      this.logHistory('SESSION_JOIN', training.id, userId, {
        sessionId,
        destination: kind,
        late,
        status,
      });
    }

    const destination: JoinDestination =
      kind === 'MEETING'
        ? { type: 'MEETING', url: meetingUrl }
        : kind === 'COURSE'
          ? { type: 'COURSE', route: courseRoute }
          : { type: 'CHECKIN' };

    return {
      sessionId,
      trainingId: training.id,
      status,
      joinedAt,
      late,
      destination,
      ...(kind === 'MEETING' && courseRoute ? { courseRoute } : {}),
    };
  }

  /** Garante a matrícula no curso associado (chave composta courseId_userId). */
  private async ensureCourseEnrollment(userId: number, courseId: number) {
    const course = await this.prisma.course.findUnique({
      where: { id: courseId },
      select: { id: true, status: true },
    });
    if (!course) throw new NotFoundException('O curso associado a esta formação já não existe');
    if (course.status !== 'PUBLISHED') {
      throw new BadRequestException('O curso associado a esta formação ainda não está publicado');
    }

    const existing = await this.prisma.enrollment.findUnique({
      where: { courseId_userId: { courseId, userId } },
      select: { status: true },
    });
    if (existing) {
      if (existing.status === 'CANCELLED' || existing.status === 'EXPIRED') {
        throw new BadRequestException(
          'A tua matrícula neste curso está cancelada ou expirada. Fala com o RH.',
        );
      }
      return;
    }

    try {
      await this.enrollments.enroll({ userId, courseId, origin: 'SELF_ENROLL' });
    } catch (e) {
      // Corrida com outro pedido que matriculou entretanto: já está matriculado.
      if (!(e instanceof ConflictException)) throw e;
    }
  }

  // ─── APROVAÇÕES ───────────────────────────────────────────────────────────

  async approveParticipant(participantId: number, user: CurrentUserData) {
    const p = await this.prisma.read.trainingParticipant.findUnique({
      where: { id: participantId },
      include: {
        session: {
          include: {
            _count: { select: { participants: { where: { status: { not: 'CANCELLED' } } } } },
          },
        },
      },
    });
    if (!p) throw new NotFoundException('Participante não encontrado');
    await this.assertCanManageSession(p.sessionId, user);
    if (p.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Inscrição não está pendente de aprovação');
    }

    const session = p.session;
    const hasVacancy =
      session.maxParticipants === 0 || session._count.participants < session.maxParticipants;
    const status = hasVacancy
      ? ParticipantStatus.REGISTERED
      : session.waitlistEnabled
        ? ParticipantStatus.WAITLIST
        : (() => {
            throw new BadRequestException('Sessão sem vagas disponíveis');
          })();

    const updated = await this.prisma.trainingParticipant.update({
      where: { id: participantId },
      data: { status },
      include: { user: { select: { id: true, fullName: true } } },
    });

    await this.prisma.notificationLog
      .create({
        data: {
          userId: p.userId,
          type: 'TRAINING_REGISTRATION_APPROVED',
          message:
            status === 'WAITLIST'
              ? 'Inscrição aprovada — ficaste na lista de espera'
              : 'Inscrição aprovada! Já estás inscrito no treinamento.',
          metadata: JSON.stringify({}),
        },
      })
      .catch(e =>
        this.logger.warn({
          userId: p.userId,
          participantId,
          action: 'TRAINING_REGISTRATION_APPROVED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao notificar aprovação de inscrição',
        }),
      );

    this.logHistory('PARTICIPANT_APPROVE', session.trainingId, user.id, {
      participantId,
      userId: p.userId,
      status,
    });

    return updated;
  }

  async rejectParticipant(participantId: number, dto: RejectParticipantDto, user: CurrentUserData) {
    const p = await this.prisma.read.trainingParticipant.findUnique({
      where: { id: participantId },
      include: { session: { select: { trainingId: true } } },
    });
    if (!p) throw new NotFoundException('Participante não encontrado');
    await this.assertCanManageSession(p.sessionId, user);
    if (p.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Inscrição não está pendente de aprovação');
    }

    const updated = await this.prisma.trainingParticipant.update({
      where: { id: participantId },
      data: { status: 'REJECTED', cancellationReason: dto.reason },
    });
    this.logHistory('PARTICIPANT_REJECT', p.session.trainingId, user.id, {
      participantId,
      userId: p.userId,
      reason: dto.reason ?? null,
    });

    await this.prisma.notificationLog
      .create({
        data: {
          userId: p.userId,
          type: 'TRAINING_REGISTRATION_REJECTED',
          message: 'Inscrição num treinamento foi rejeitada',
          metadata: JSON.stringify({ reason: dto.reason ?? null }),
        },
      })
      .catch(e =>
        this.logger.warn({
          userId: p.userId,
          participantId,
          action: 'TRAINING_REGISTRATION_REJECTED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao notificar rejeição de inscrição',
        }),
      );

    return updated;
  }

  // ─── COMUNICAÇÃO / NOTIFICAÇÕES ───────────────────────────────────────────

  async notifyParticipants(trainingId: number, dto: NotifyTrainingDto, user: CurrentUserData) {
    await this.assertCanManage(trainingId, user);

    const participants = await this.prisma.read.trainingParticipant.findMany({
      where: {
        session: { trainingId },
        status: { notIn: ['CANCELLED', 'REJECTED'] },
      },
      select: { userId: true },
      distinct: ['userId'],
    });

    let sent = 0;
    const batchId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    for (const p of participants) {
      await this.prisma.notificationLog
        .create({
          data: {
            userId: p.userId,
            type: 'TRAINING_ANNOUNCEMENT',
            message: dto.message,
            metadata: JSON.stringify({ trainingId, batchId, sentById: user.id }),
          },
        })
        .then(() => sent++)
        .catch(e =>
          this.logger.warn({
            userId: p.userId,
            trainingId,
            action: 'TRAINING_ANNOUNCEMENT',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao notificar participante (comunicação da formação)',
          }),
        );
    }

    return { message: 'Notificações enviadas', sent, total: participants.length };
  }

  /** Comunicações já enviadas aos participantes (uma entrada por envio). */
  async listCommunications(trainingId: number, user: CurrentUserData) {
    await this.assertCanManage(trainingId, user);
    const rows = await this.prisma.read.notificationLog.findMany({
      where: {
        type: 'TRAINING_ANNOUNCEMENT',
        metadata: { contains: `"trainingId":${trainingId}` },
      },
      select: { message: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });
    const groups = new Map<
      string,
      { message: string; sentAt: Date; recipients: number; sentById: number | null }
    >();
    for (const r of rows) {
      let meta: { trainingId?: number; batchId?: string; sentById?: number } = {};
      try {
        meta = JSON.parse(r.metadata ?? '{}');
      } catch {
        continue;
      }
      if (meta.trainingId !== trainingId) continue;
      // Envios antigos não têm batchId: agrupa por mensagem + minuto.
      const key = meta.batchId ?? `${r.message}|${r.createdAt.toISOString().slice(0, 16)}`;
      const g = groups.get(key);
      if (g) g.recipients++;
      else
        groups.set(key, {
          message: r.message,
          sentAt: r.createdAt,
          recipients: 1,
          sentById: meta.sentById ?? null,
        });
    }
    const list = [...groups.values()].slice(0, 50);
    const ids = [...new Set(list.map(g => g.sentById).filter((x): x is number => x != null))];
    const users = ids.length
      ? await this.prisma.read.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, fullName: true },
        })
      : [];
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return list.map(g => ({
      message: g.message,
      sentAt: g.sentAt,
      recipients: g.recipients,
      sentBy: g.sentById != null ? (names.get(g.sentById) ?? null) : null,
    }));
  }

  // ─── DOCUMENTOS ADMINISTRATIVOS ────────────────────────────────────────────

  async addDocument(trainingId: number, dto: CreateTrainingDocumentDto, user: CurrentUserData) {
    await this.assertCanManage(trainingId, user);
    const doc = await this.prisma.trainingDocument.create({
      data: {
        trainingId,
        name: dto.name,
        fileUrl: dto.fileUrl,
        category: dto.category,
        uploadedById: user.id,
      },
    });
    this.logHistory('DOCUMENT_ADD', trainingId, user.id, { name: dto.name });
    return doc;
  }

  async removeDocument(documentId: number, user: CurrentUserData) {
    const doc = await this.prisma.read.trainingDocument.findUnique({ where: { id: documentId } });
    if (!doc) throw new NotFoundException('Documento não encontrado');
    await this.assertCanManage(doc.trainingId, user);
    await this.prisma.trainingDocument.delete({ where: { id: documentId } });
    return { message: 'Documento eliminado' };
  }

  // ─── AVALIAÇÃO — associar avaliações existentes ───────────────────────────

  async linkAssessment(trainingId: number, dto: LinkTrainingAssessmentDto, user: CurrentUserData) {
    await this.assertCanManage(trainingId, user);
    const assessment = await this.prisma.read.assessment.findUnique({
      where: { id: dto.assessmentId },
    });
    if (!assessment) throw new NotFoundException('Avaliação (Assessment) não encontrada');

    // upsert por [trainingId, role] — @@unique garante no máximo uma
    // avaliação associada por papel (inicial/final/satisfação/formador).
    const link = await this.prisma.trainingAssessment.upsert({
      where: { trainingId_role: { trainingId, role: dto.role } },
      create: { trainingId, assessmentId: dto.assessmentId, role: dto.role },
      update: { assessmentId: dto.assessmentId },
      include: { assessment: { select: { id: true, title: true, type: true, status: true } } },
    });
    this.logHistory('ASSESSMENT_LINK', trainingId, user.id, {
      role: dto.role,
      assessmentId: dto.assessmentId,
    });
    return link;
  }

  async unlinkAssessment(trainingId: number, role: TrainingAssessmentRole, user: CurrentUserData) {
    await this.assertCanManage(trainingId, user);
    const existing = await this.prisma.read.trainingAssessment.findUnique({
      where: { trainingId_role: { trainingId, role } },
    });
    if (!existing) throw new NotFoundException('Associação não encontrada');
    await this.prisma.trainingAssessment.delete({ where: { id: existing.id } });
    return { message: 'Avaliação desassociada' };
  }

  // ─── RESULTADOS ────────────────────────────────────────────────────────────

  // NOTA: sem ownership — mesmo motivo de getSessionParticipants acima
  // (leitura agregada, não uma acção de gestão da formação).
  async getResults(trainingId: number) {
    const training = await this.prisma.read.training.findUnique({
      where: { id: trainingId },
      select: {
        id: true,
        title: true,
        cost: true,
        instructorCost: true,
        materialCost: true,
        transportCost: true,
        foodCost: true,
        lodgingCost: true,
        otherCosts: true,
        passingScore: true,
      },
    });
    if (!training) throw new NotFoundException('Treinamento não encontrado');

    // FIX: `training: { id: trainingId }` filtrava pela relação
    // TrainingParticipant.trainingId, que nenhum write deste serviço alguma
    // vez preenche (só sessionId é gravado) — devolvia sempre 0 registos.
    // A formação de um participante é sempre alcançada via session.trainingId.
    const participants = await this.prisma.read.trainingParticipant.findMany({
      where: { session: { trainingId } },
      select: { status: true, finalScore: true },
    });

    // "Inscritos"/"Participantes": qualquer inscrição activa (exclui
    // cancelados/rejeitados/lista de espera/pendentes de aprovação).
    const active = participants.filter(p =>
      ['REGISTERED', 'ATTENDED', 'ABSENT', 'COMPLETED'].includes(p.status),
    );
    const enrolled = active.length;
    const attended = active.filter(p => p.status === 'ATTENDED' || p.status === 'COMPLETED').length;
    const completed = active.filter(p => p.status === 'COMPLETED').length;
    const scored = active.filter(p => p.finalScore != null);
    const avgScore =
      scored.length > 0
        ? Math.round((scored.reduce((s, p) => s + (p.finalScore ?? 0), 0) / scored.length) * 10) /
          10
        : null;

    const avgRating = await this.prisma.read.trainingRating.aggregate({
      where: { trainingId },
      _avg: { rating: true },
      _count: { rating: true },
    });

    // docs/trainings-detalhado.md pt.9 — "Taxa de aprovação" (nota final >=
    // nota mínima da formação) e "NPS", adaptado da escala 1-5 de
    // TrainingRating (não existe uma escala 0-10 dedicada): promotor = 5
    // estrelas, detrator = 1-3 estrelas, mesma lógica do NPS clássico
    // (%promotores - %detratores).
    const approved = scored.filter(p => (p.finalScore ?? 0) >= (training.passingScore ?? 70));
    const approvalRate =
      scored.length > 0 ? Math.round((approved.length / scored.length) * 100) : null;
    const responseRate =
      enrolled > 0 ? Math.round(((avgRating._count?.rating ?? 0) / enrolled) * 100) : 0;

    const ratings = await this.prisma.read.trainingRating.findMany({
      where: { trainingId },
      select: { rating: true },
    });
    const nps =
      ratings.length > 0
        ? Math.round(
            ((ratings.filter(r => r.rating === 5).length -
              ratings.filter(r => r.rating <= 3).length) /
              ratings.length) *
              100,
          )
        : null;

    const totalCost = this.computeTotalCost(training);

    return {
      trainingId,
      title: training.title,
      enrolled,
      participants: attended,
      completed,
      completionRate: enrolled > 0 ? Math.round((completed / enrolled) * 100) : 0,
      attendanceRate: enrolled > 0 ? Math.round((attended / enrolled) * 100) : 0,
      avgScore,
      approvalRate,
      satisfaction: Math.round((avgRating._avg.rating ?? 0) * 10) / 10,
      responseRate,
      nps,
      totalCost,
      costPerParticipant: enrolled > 0 ? Math.round((totalCost / enrolled) * 100) / 100 : totalCost,
    };
  }

  // ─── CERTIFICADO ──────────────────────────────────────────────────────────

  /** Nunca falha a conclusão: um erro de emissão fica registado e a reconciliação recupera-o. */
  private async issueCertificate(userId: number, trainingId: number, actorId?: number) {
    try {
      await this.certificates.issue({
        userId,
        activityKind: 'TRAINING',
        activityId: trainingId,
        actorId,
        trigger: 'AUTO',
      });
      // A formação pode ser a última unidade obrigatória de uma trilha.
      await this.learningPaths.onTrainingCompleted(userId, trainingId);
    } catch (e) {
      this.logger.error({
        userId,
        trainingId,
        action: 'CERTIFICATE_ISSUE',
        err: { message: e instanceof Error ? e.message : String(e) },
        msg: 'Falha ao emitir certificado de treinamento',
      });
    }
  }

  // ─── RATING ───────────────────────────────────────────────────────────────

  async rateTraining(userId: number, dto: RateTrainingDto) {
    await this.findOne(dto.trainingId);

    const rating = await this.prisma.trainingRating.upsert({
      where: { userId_trainingId: { userId, trainingId: dto.trainingId } },
      create: { userId, trainingId: dto.trainingId, rating: dto.rating, comment: dto.comment },
      update: { rating: dto.rating, comment: dto.comment },
    });
    this.logHistory('RATE', dto.trainingId, userId, { rating: dto.rating });
    return rating;
  }

  // ─── HISTÓRICO DA FORMAÇÃO (docs/trainings-detalhado.md pt.11) ────────────

  // NOTA: sem ownership — mesmo motivo de getResults/getAttendanceReport
  // acima (leitura agregada disponível a qualquer papel que possa gerir
  // formações, não scoped à que criou).
  async getHistory(trainingId: number) {
    const logs = await this.prisma.read.auditLog.findMany({
      where: { entity: 'Training', entityId: trainingId },
      include: { user: { select: { id: true, fullName: true, avatarUrl: true } } },
      orderBy: { timestamp: 'desc' },
      take: 200,
    });

    return logs.map(l => ({
      id: l.id,
      action: l.action,
      user: l.user,
      timestamp: l.timestamp,
      metadata: l.metadata ? JSON.parse(l.metadata) : null,
    }));
  }

  // ─── HISTÓRICO DO UTILIZADOR ──────────────────────────────────────────────

  async getMyTrainings(userId: number) {
    const rows = await this.prisma.read.trainingParticipant.findMany({
      where: { userId },
      include: {
        session: {
          include: {
            training: {
              select: {
                id: true,
                title: true,
                type: true,
                level: true,
                category: true,
                mandatory: true,
                shortDescription: true,
                thumbnailUrl: true,
                workloadHours: true,
                issueCertificate: true,
                courseId: true,
                instructor: { select: { id: true, fullName: true, avatarUrl: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map(r => {
      const w = r.session ? sessionJoinWindow(r.session) : null;
      return { ...r, joinOpensAt: w?.opensAt ?? null, joinClosesAt: w?.closesAt ?? null };
    });
  }

  // ─── PARTICIPANTES DE UMA SESSÃO ──────────────────────────────────────────

  // NOTA: deliberadamente sem ownership — participantes/presenças são geridos
  // por qualquer um dos papéis abaixo (ADMIN/RH/GESTOR/INSTRUCTOR/DIRECTOR/
  // LIDER), mesmo em sessões de formações que não criaram. Restringir aqui
  // partia o fluxo já existente de um GESTOR gerir presenças de formações
  // criadas por RH (ver test/integration/trainings).
  async getSessionParticipants(sessionId: number) {
    const rows = await this.prisma.read.trainingParticipant.findMany({
      where: { sessionId },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            avatarUrl: true,
            department: { select: { name: true } },
            position: { select: { name: true } },
          },
        },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    });
    if (rows.length === 0) return rows.map(p => ({ ...p, certificate: null as unknown }));

    // Certificado da formação de cada participante (a lista só mostra o mais recente).
    const session = await this.prisma.read.trainingSession.findUnique({
      where: { id: sessionId },
      select: { trainingId: true },
    });
    const certs = session
      ? await this.prisma.read.certificate.findMany({
          where: {
            activityKind: 'TRAINING',
            activityId: session.trainingId,
            deletedAt: null,
            userId: { in: rows.map(p => p.userId) },
          },
          select: { id: true, userId: true, status: true },
          orderBy: { issuedAt: 'desc' },
        })
      : [];
    return rows.map(p => ({
      ...p,
      certificate: certs.find(c => c.userId === p.userId) ?? null,
    }));
  }

  // docs/trainings-detalhado.md pt.6 — "exportar participantes". Agrega
  // todas as sessões da formação (não só uma), mesmo padrão de
  // getAttendanceReport/getResults abaixo.
  /** Inscritos de uma formação (todas as sessões), sem repetir colaboradores. */
  async getTrainingParticipants(trainingId: number) {
    const rows = await this.prisma.read.trainingParticipant.findMany({
      where: { trainingId },
      select: {
        id: true,
        status: true,
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            avatarUrl: true,
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    const seen = new Set<number>();
    return rows.filter(r => (seen.has(r.user.id) ? false : (seen.add(r.user.id), true)));
  }

  async exportParticipantsCsv(trainingId: number): Promise<string> {
    const training = await this.prisma.read.training.findUnique({
      where: { id: trainingId },
      select: { id: true },
    });
    if (!training) throw new NotFoundException('Treinamento não encontrado');

    const participants = await this.prisma.read.trainingParticipant.findMany({
      where: { session: { trainingId } },
      include: {
        user: {
          select: {
            fullName: true,
            email: true,
            department: { select: { name: true } },
          },
        },
        session: { select: { sessionDate: true } },
      },
      orderBy: [{ session: { sessionDate: 'asc' } }, { createdAt: 'asc' }],
    });

    const rows = participants.map(p => ({
      colaborador: p.user.fullName,
      email: p.user.email,
      departamento: p.user.department?.name ?? '',
      sessao: p.session.sessionDate.toISOString().slice(0, 16).replace('T', ' '),
      estado: p.status,
      nota: p.finalScore ?? '',
      horas: p.attendedHours ?? '',
    }));

    return buildCsvString(rows, [
      'colaborador',
      'email',
      'departamento',
      'sessao',
      'estado',
      'nota',
      'horas',
    ]);
  }

  // ─── RELATÓRIO DE PRESENÇA ────────────────────────────────────────────────

  // NOTA: sem ownership — mesmo motivo de getSessionParticipants acima.
  async getAttendanceReport(trainingId: number) {
    // FIX: `as any` desnecessário — findOne() já devolve title/type/
    // workloadHours totalmente tipados.
    const training = await this.findOne(trainingId);

    const sessions = await this.prisma.read.trainingSession.findMany({
      where: { trainingId },
      include: {
        participants: {
          include: {
            user: { select: { id: true, fullName: true, department: { select: { name: true } } } },
          },
        },
      },
      orderBy: { sessionDate: 'asc' },
    });

    const report = sessions.map(session => {
      // FIX: `as any[]` desnecessário — `session.participants` já vem
      // tipado do `include` acima.
      const participants = session.participants;
      const total = participants.filter(p => p.status !== 'WAITLIST').length;
      const attended = participants.filter(
        p => p.status === 'ATTENDED' || p.status === 'COMPLETED',
      ).length;
      const completed = participants.filter(p => p.status === 'COMPLETED').length;
      const waitlist = participants.filter(p => p.status === 'WAITLIST').length;

      return {
        sessionId: session.id,
        sessionDate: session.sessionDate,
        modality: session.modality,
        location: session.location,
        durationMinutes: session.durationMinutes,
        maxParticipants: session.maxParticipants,
        totalRegistered: total,
        attended,
        absent: total - attended,
        completed,
        waitlist,
        attendanceRate: total > 0 ? Math.round((attended / total) * 100) : 0,
        completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
        participants: participants,
      };
    });

    const totalAttended = report.reduce((s, r) => s + r.attended, 0);
    const totalRegistered = report.reduce((s, r) => s + r.totalRegistered, 0);

    return {
      trainingId,
      title: training.title,
      type: training.type,
      workloadHours: training.workloadHours,
      sessions: report,
      summary: {
        totalSessions: sessions.length,
        totalRegistered,
        totalAttended,
        globalAttendanceRate:
          totalRegistered > 0 ? Math.round((totalAttended / totalRegistered) * 100) : 0,
      },
    };
  }

  // ─── DASHBOARD ADMIN ──────────────────────────────────────────────────────

  // ─── CALENDÁRIO (docs/trainings-detalhado.md pt.4) ─────────────────────────
  // Este schema não separa Formação/Turma em dois modelos (ver comentário de
  // `classDescription` na Training acima) — os "eventos" do calendário são
  // as TrainingSession (têm data concreta); uma formação já com startDate
  // mas ainda sem nenhuma sessão marcada também aparece, para não desaparecer
  // do calendário enquanto está só "planeada"/"agendada".
  async getCalendar(filters: TrainingCalendarFilterDto) {
    const from = filters.from ? new Date(filters.from) : new Date();
    const to = filters.to
      ? new Date(filters.to)
      : new Date(from.getTime() + 90 * 24 * 60 * 60 * 1000);

    const trainingFilter: Prisma.TrainingWhereInput = {};
    if (filters.instructorId) trainingFilter.instructorId = filters.instructorId;
    if (filters.status) trainingFilter.status = filters.status;
    if (filters.departmentId) trainingFilter.targetDeptIds = { has: filters.departmentId };

    const sessionWhere: Prisma.TrainingSessionWhereInput = {
      sessionDate: { gte: from, lte: to },
    };
    if (filters.trainingId) sessionWhere.trainingId = filters.trainingId;
    if (filters.modality) sessionWhere.modality = filters.modality;
    if (filters.location)
      sessionWhere.location = { contains: filters.location, mode: 'insensitive' };
    if (Object.keys(trainingFilter).length) sessionWhere.training = trainingFilter;

    const sessions = await this.prisma.read.trainingSession.findMany({
      where: sessionWhere,
      include: {
        training: {
          select: {
            id: true,
            title: true,
            type: true,
            status: true,
            colorIndex: true,
            roomLocation: true,
            instructor: { select: { id: true, fullName: true } },
          },
        },
        _count: { select: { participants: true } },
      },
      orderBy: { sessionDate: 'asc' },
    });

    const unscheduledWhere: Prisma.TrainingWhereInput = {
      ...trainingFilter,
      startDate: { gte: from, lte: to },
      sessions: { none: {} },
    };
    if (filters.trainingId) unscheduledWhere.id = filters.trainingId;
    if (filters.location)
      unscheduledWhere.roomLocation = { contains: filters.location, mode: 'insensitive' };

    const unscheduled = filters.modality
      ? [] // sem sessão -> sem modalidade de sessão para filtrar
      : await this.prisma.read.training.findMany({
          where: unscheduledWhere,
          select: {
            id: true,
            title: true,
            type: true,
            status: true,
            colorIndex: true,
            startDate: true,
            endDate: true,
            roomLocation: true,
            instructor: { select: { id: true, fullName: true } },
          },
        });

    const events = [
      ...sessions.map(s => ({
        kind: 'session' as const,
        id: s.id,
        trainingId: s.trainingId,
        title: s.training.title,
        trainingType: s.training.type,
        status: s.training.status,
        colorIndex: s.training.colorIndex,
        start: s.sessionDate,
        end: s.sessionEndDate,
        modality: s.modality,
        location: s.location ?? s.training.roomLocation,
        instructor: s.training.instructor,
        participants: s._count.participants,
        maxParticipants: s.maxParticipants,
      })),
      ...unscheduled.map(t => ({
        kind: 'training' as const,
        id: t.id,
        trainingId: t.id,
        title: t.title,
        trainingType: t.type,
        status: t.status,
        colorIndex: t.colorIndex,
        start: t.startDate,
        end: t.endDate,
        modality: null as string,
        location: t.roomLocation,
        instructor: t.instructor,
        participants: 0,
        maxParticipants: null as number,
      })),
    ].sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));

    return { from, to, events };
  }

  // ─── DASHBOARD (docs/trainings-detalhado.md pt.1 — Visão Geral) ────────────

  async getAdminDashboard() {
    const now = new Date();

    const [
      total,
      planned,
      cancelled,
      completedExplicit,
      publishedScheduled,
      publishedInProgress,
      publishedPastEnd,
      mandatory,
      registeredParticipants,
      inTrainingParticipants,
      completedParticipants,
      totalNonWaitlist,
      attendedOrCompleted,
      avgRating,
      distinctInstructors,
      publishedTrainingsForRooms,
      upcomingSessions,
      hoursAgg,
      publishedPlans,
      plansWithTrainings,
    ] = await Promise.all([
      this.prisma.read.training.count(),
      this.prisma.read.training.count({ where: { status: 'DRAFT' } }),
      this.prisma.read.training.count({ where: { status: 'CANCELLED' } }),
      this.prisma.read.training.count({ where: { status: 'COMPLETED' } }),
      this.prisma.read.training.count({
        where: { status: 'PUBLISHED', OR: [{ startDate: null }, { startDate: { gt: now } }] },
      }),
      this.prisma.read.training.count({
        where: {
          status: 'PUBLISHED',
          startDate: { lte: now },
          OR: [{ endDate: null }, { endDate: { gte: now } }],
        },
      }),
      this.prisma.read.training.count({
        where: { status: 'PUBLISHED', endDate: { lt: now } },
      }),
      this.prisma.read.training.count({ where: { status: 'PUBLISHED', mandatory: true } }),
      this.prisma.read.trainingParticipant.count({
        where: { status: { in: ['REGISTERED', 'WAITLIST', 'PENDING_APPROVAL'] } },
      }),
      this.prisma.read.trainingParticipant.count({
        // "Em formação": só participantes cuja formação está efectivamente a decorrer.
        where: {
          status: { in: ['REGISTERED', 'ATTENDED'] },
          training: {
            status: 'PUBLISHED',
            startDate: { lte: now },
            OR: [{ endDate: null }, { endDate: { gte: now } }],
          },
        },
      }),
      this.prisma.read.trainingParticipant.count({ where: { status: 'COMPLETED' } }),
      this.prisma.read.trainingParticipant.count({ where: { status: { not: 'WAITLIST' } } }),
      this.prisma.read.trainingParticipant.count({
        where: { status: { in: ['ATTENDED', 'COMPLETED'] } },
      }),
      this.prisma.read.trainingRating.aggregate({ _avg: { rating: true } }),
      this.prisma.read.training.findMany({
        where: { status: 'PUBLISHED', instructorId: { not: null } },
        select: { instructorId: true },
        distinct: ['instructorId'],
      }),
      this.prisma.read.training.findMany({
        where: { status: 'PUBLISHED', roomLocation: { not: null } },
        select: { roomLocation: true },
        distinct: ['roomLocation'],
      }),
      this.prisma.read.trainingSession.findMany({
        where: { sessionDate: { gt: now } },
        select: {
          id: true,
          sessionDate: true,
          location: true,
          training: { select: { id: true, title: true } },
        },
        orderBy: { sessionDate: 'asc' },
        take: 5,
      }),
      this.prisma.read.trainingParticipant.aggregate({
        _sum: { attendedHours: true },
        _count: { _all: true },
        where: { attendedHours: { not: null } },
      }),
      this.prisma.read.trainingPlan.count({ where: { status: 'PUBLISHED' } }),
      this.prisma.read.trainingPlan.count({
        where: { status: 'PUBLISHED', trainings: { some: {} } },
      }),
    ]);

    const completed = completedExplicit + publishedPastEnd;

    // Custo/hora e custo/participante — computados sobre as formações
    // publicadas (mesma fórmula de computeTotalCost, agregada em memória
    // porque os custos são a soma de 6 colunas opcionais, não uma coluna
    // única sobre a qual o Prisma possa agregar).
    const costRows = await this.prisma.read.training.findMany({
      where: { status: { in: ['PUBLISHED', 'COMPLETED', 'ARCHIVED'] } },
      select: {
        cost: true,
        instructorCost: true,
        materialCost: true,
        transportCost: true,
        foodCost: true,
        lodgingCost: true,
        otherCosts: true,
        workloadHours: true,
      },
    });
    const totalCost = costRows.reduce((sum, t) => sum + this.computeTotalCost(t), 0);
    const totalHours = costRows.reduce((sum, t) => sum + (t.workloadHours ?? 0), 0);

    // Taxa de aprovação — nota final do participante vs. passingScore da
    // sua formação (varia por formação, por isso não é agregável em SQL).
    const scored = await this.prisma.read.trainingParticipant.findMany({
      where: { finalScore: { not: null } },
      select: { finalScore: true, training: { select: { passingScore: true } } },
    });
    const approved = scored.filter(
      p => (p.finalScore ?? 0) >= (p.training?.passingScore ?? 70),
    ).length;

    // Execução orçamental — orçamento previsto (Training.plannedBudget +
    // TrainingPlan.plannedBudget das que não têm o próprio) vs. custo real.
    const plansWithBudget = await this.prisma.read.trainingPlan.aggregate({
      _sum: { plannedBudget: true },
    });
    const trainingsBudget = await this.prisma.read.training.aggregate({
      _sum: { plannedBudget: true },
    });
    const plannedBudgetTotal =
      (plansWithBudget._sum.plannedBudget ?? 0) + (trainingsBudget._sum.plannedBudget ?? 0);

    const topTrainings = await this.prisma.read.training.findMany({
      where: { status: 'PUBLISHED' },
      include: { _count: { select: { participants: true, ratings: true } } },
      orderBy: { participants: { _count: 'desc' } },
      take: 5,
    });

    return {
      trainings: {
        total,
        planned,
        scheduled: publishedScheduled,
        inProgress: publishedInProgress,
        completed,
        cancelled,
        mandatory,
        activeClasses: publishedInProgress,
      },
      participants: {
        registered: registeredParticipants,
        inTraining: inTrainingParticipants,
        completed: completedParticipants,
      },
      upcomingSessions: upcomingSessions.map(s => ({
        id: s.id,
        trainingId: s.training.id,
        title: s.training.title,
        date: s.sessionDate,
        location: s.location,
      })),
      activeInstructors: distinctInstructors.length,
      roomsInUse: publishedTrainingsForRooms.length,
      completionRate: totalNonWaitlist > 0 ? Math.round((completed / totalNonWaitlist) * 100) : 0,
      participationRate:
        totalNonWaitlist > 0 ? Math.round((attendedOrCompleted / totalNonWaitlist) * 100) : 0,
      avgRating: Math.round((avgRating._avg.rating ?? 0) * 10) / 10,
      hoursPerEmployee:
        hoursAgg._count._all > 0
          ? Math.round(((hoursAgg._sum.attendedHours ?? 0) / hoursAgg._count._all) * 10) / 10
          : 0,
      costPerParticipant: totalNonWaitlist > 0 ? Math.round(totalCost / totalNonWaitlist) : 0,
      costPerHour: totalHours > 0 ? Math.round(totalCost / totalHours) : 0,
      approvalRate: scored.length > 0 ? Math.round((approved / scored.length) * 100) : 0,
      budgetExecutionRate:
        plannedBudgetTotal > 0 ? Math.round((totalCost / plannedBudgetTotal) * 100) : 0,
      planExecutionRate:
        publishedPlans > 0 ? Math.round((plansWithTrainings / publishedPlans) * 100) : 0,
      topTrainings,
    };
  }

  // ─── RELATÓRIOS (docs/trainings-detalhado.md pt.10) ────────────────────────
  // Ao contrário do dashboard (getAdminDashboard, sempre global e restrito a
  // ADMIN/RH), esta aba serve Academia+RH+Administração com filtros
  // (ano/departamento/unidade/categoria/modalidade/formador/plano) — mesmos
  // papéis de CAN_CREATE_TRAININGS no controller.

  private buildReportTrainingWhere(filters: TrainingReportFilterDto): Prisma.TrainingWhereInput {
    const where: Prisma.TrainingWhereInput = {};
    if (filters.year) {
      where.startDate = {
        gte: new Date(filters.year, 0, 1),
        lt: new Date(filters.year + 1, 0, 1),
      };
    }
    if (filters.departmentId) where.targetDeptIds = { has: filters.departmentId };
    if (filters.unitId) where.targetUnitIds = { has: filters.unitId };
    if (filters.category) where.category = filters.category;
    if (filters.modality) where.type = filters.modality;
    if (filters.instructorId) where.instructorId = filters.instructorId;
    if (filters.trainingPlanId) where.trainingPlanId = filters.trainingPlanId;
    return where;
  }

  async getReports(filters: TrainingReportFilterDto) {
    const where = this.buildReportTrainingWhere(filters);

    const trainings = await this.prisma.read.training.findMany({
      where,
      select: {
        id: true,
        title: true,
        category: true,
        type: true,
        status: true,
        workloadHours: true,
        plannedBudget: true,
        passingScore: true,
        cost: true,
        instructorCost: true,
        materialCost: true,
        transportCost: true,
        foodCost: true,
        lodgingCost: true,
        otherCosts: true,
        instructor: { select: { id: true, fullName: true } },
      },
    });
    const trainingIds = trainings.map(t => t.id);
    const dateRange = filters.year
      ? { gte: new Date(filters.year, 0, 1), lt: new Date(filters.year + 1, 0, 1) }
      : undefined;

    const [participants, ratings, certificatesIssued, competencyLinks, plans] = await Promise.all([
      this.prisma.read.trainingParticipant.findMany({
        where: { session: { trainingId: { in: trainingIds } } },
        select: {
          status: true,
          finalScore: true,
          attendedHours: true,
          training: { select: { passingScore: true } },
          session: { select: { trainingId: true } },
          user: { select: { department: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.read.trainingRating.findMany({
        where: { trainingId: { in: trainingIds } },
        select: { rating: true },
      }),
      this.prisma.read.certificate.count({
        where: { type: 'TRAINING', ...(dateRange ? { issuedAt: dateRange } : {}) },
      }),
      this.prisma.read.trainingCompetency.findMany({
        where: { trainingId: { in: trainingIds } },
        select: { competencyId: true },
        distinct: ['competencyId'],
      }),
      this.prisma.read.trainingPlan.findMany({
        where: filters.year ? { year: filters.year } : {},
        select: {
          id: true,
          plannedBudget: true,
          status: true,
          _count: { select: { trainings: true } },
        },
      }),
    ]);

    // Participantes/presenças/conclusão — mesma classificação de getResults().
    const active = participants.filter(p =>
      ['REGISTERED', 'ATTENDED', 'ABSENT', 'COMPLETED'].includes(p.status),
    );
    const attended = active.filter(p => p.status === 'ATTENDED' || p.status === 'COMPLETED');
    const completed = active.filter(p => p.status === 'COMPLETED');
    const cancelled = participants.filter(p => p.status === 'CANCELLED');
    const scored = active.filter(p => p.finalScore != null);
    const approved = scored.filter(p => (p.finalScore ?? 0) >= (p.training?.passingScore ?? 70));

    // Horas — total e por departamento (do participante, não da formação:
    // targetDeptIds é "público-alvo previsto", não quem realmente compareceu).
    const hoursByDeptMap = new Map<string, number>();
    let totalHours = 0;
    for (const p of active) {
      if (!p.attendedHours) continue;
      totalHours += p.attendedHours;
      const deptName = p.user.department?.name ?? 'Sem departamento';
      hoursByDeptMap.set(deptName, (hoursByDeptMap.get(deptName) ?? 0) + p.attendedHours);
    }
    const hoursByDepartment = Array.from(hoursByDeptMap.entries())
      .map(([department, hours]) => ({ department, hours: Math.round(hours * 10) / 10 }))
      .sort((a, b) => b.hours - a.hours);

    // Custos — mesma fórmula de computeTotalCost, agregada por formação.
    const totalCost = trainings.reduce((sum, t) => sum + this.computeTotalCost(t), 0);
    const plannedBudgetTotal =
      trainings.reduce((sum, t) => sum + (t.plannedBudget ?? 0), 0) +
      plans.reduce((sum, p) => sum + (p.plannedBudget ?? 0), 0);

    const nps =
      ratings.length > 0
        ? Math.round(
            ((ratings.filter(r => r.rating === 5).length -
              ratings.filter(r => r.rating <= 3).length) /
              ratings.length) *
              100,
          )
        : null;
    const avgSatisfaction =
      ratings.length > 0
        ? Math.round((ratings.reduce((s, r) => s + r.rating, 0) / ratings.length) * 10) / 10
        : null;

    const byCategoryMap = new Map<string, number>();
    const byModalityMap = new Map<string, number>();
    const byInstructorMap = new Map<string, number>();
    for (const t of trainings) {
      const cat = t.category ?? 'Sem categoria';
      byCategoryMap.set(cat, (byCategoryMap.get(cat) ?? 0) + 1);
      byModalityMap.set(t.type, (byModalityMap.get(t.type) ?? 0) + 1);
      const instructorName = t.instructor?.fullName ?? 'Sem formador';
      byInstructorMap.set(instructorName, (byInstructorMap.get(instructorName) ?? 0) + 1);
    }
    const toSortedArray = (m: Map<string, number>, key: string) =>
      Array.from(m.entries())
        .map(([k, count]) => ({ [key]: k, count }))
        .sort((a, b) => b.count - a.count);

    const plansPublished = plans.filter(p => p.status === 'PUBLISHED');
    const plansExecuted = plansPublished.filter(p => p._count.trainings > 0);

    return {
      filters,
      totals: {
        trainings: trainings.length,
        planned: trainings.filter(t => t.status === 'DRAFT').length,
        published: trainings.filter(t => t.status === 'PUBLISHED').length,
        completed: trainings.filter(t => t.status === 'COMPLETED').length,
        cancelled: trainings.filter(t => t.status === 'CANCELLED').length,
      },
      participants: {
        enrolled: active.length,
        attended: attended.length,
        completed: completed.length,
        notCompleted: active.length - completed.length,
        cancelled: cancelled.length,
        participationRate:
          active.length > 0 ? Math.round((attended.length / active.length) * 100) : 0,
        completionRate:
          active.length > 0 ? Math.round((completed.length / active.length) * 100) : 0,
      },
      hours: {
        total: Math.round(totalHours * 10) / 10,
        byDepartment: hoursByDepartment,
      },
      byCategory: toSortedArray(byCategoryMap, 'category'),
      byModality: toSortedArray(byModalityMap, 'modality'),
      byInstructor: toSortedArray(byInstructorMap, 'instructor'),
      costs: {
        total: Math.round(totalCost * 100) / 100,
        perParticipant: active.length > 0 ? Math.round((totalCost / active.length) * 100) / 100 : 0,
        perHour: totalHours > 0 ? Math.round((totalCost / totalHours) * 100) / 100 : 0,
        budgetPlanned: Math.round(plannedBudgetTotal * 100) / 100,
        budgetExecutionRate:
          plannedBudgetTotal > 0 ? Math.round((totalCost / plannedBudgetTotal) * 100) : 0,
      },
      satisfaction: {
        avgRating: avgSatisfaction,
        nps,
        responses: ratings.length,
      },
      efficacy: {
        approvalRate: scored.length > 0 ? Math.round((approved.length / scored.length) * 100) : 0,
        scoredParticipants: scored.length,
      },
      competenciesDeveloped: competencyLinks.length,
      certificatesIssued,
      planExecution: {
        plans: plansPublished.length,
        executed: plansExecuted.length,
        rate:
          plansPublished.length > 0
            ? Math.round((plansExecuted.length / plansPublished.length) * 100)
            : 0,
      },
    };
  }

  // "Relatório anual da Academia" — mesmo relatório acima, sempre com o ano
  // corrente (ou o pedido) e sem os restantes filtros, exportado em CSV.
  async exportReportsCsv(filters: TrainingReportFilterDto): Promise<string> {
    const report = await this.getReports(filters);
    const rows = [
      { metrica: 'Formações (total)', valor: report.totals.trainings },
      { metrica: 'Formações planeadas', valor: report.totals.planned },
      { metrica: 'Formações publicadas', valor: report.totals.published },
      { metrica: 'Formações concluídas', valor: report.totals.completed },
      { metrica: 'Formações canceladas', valor: report.totals.cancelled },
      { metrica: 'Participantes inscritos', valor: report.participants.enrolled },
      { metrica: 'Participantes concluídos', valor: report.participants.completed },
      { metrica: 'Taxa de participação (%)', valor: report.participants.participationRate },
      { metrica: 'Taxa de conclusão (%)', valor: report.participants.completionRate },
      { metrica: 'Horas de formação (total)', valor: report.hours.total },
      { metrica: 'Custo total', valor: formatMoney(report.costs.total) },
      { metrica: 'Custo por participante', valor: formatMoney(report.costs.perParticipant) },
      { metrica: 'Custo por hora', valor: formatMoney(report.costs.perHour) },
      { metrica: 'Orçamento previsto', valor: formatMoney(report.costs.budgetPlanned) },
      { metrica: 'Execução orçamental (%)', valor: report.costs.budgetExecutionRate },
      { metrica: 'Satisfação média', valor: report.satisfaction.avgRating ?? '' },
      { metrica: 'NPS', valor: report.satisfaction.nps ?? '' },
      { metrica: 'Taxa de aprovação (%)', valor: report.efficacy.approvalRate },
      { metrica: 'Competências desenvolvidas', valor: report.competenciesDeveloped },
      { metrica: 'Certificados emitidos', valor: report.certificatesIssued },
      { metrica: 'Execução do plano de formação (%)', valor: report.planExecution.rate },
    ];
    return buildCsvString(rows, ['metrica', 'valor']);
  }
}
