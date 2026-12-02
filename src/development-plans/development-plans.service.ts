// src/development-plans/development-plans.service.ts
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateDevelopmentPlanDto,
  UpdateDevelopmentPlanDto,
  DevelopmentPlanFilterDto,
  CreatePlanActionDto,
  UpdatePlanActionDto,
  AddEvidenceDto,
  CreatePlanGoalDto,
  UpdatePlanGoalProgressDto,
  CreateCheckpointDto,
  CompleteCheckpointDto,
  ApprovePlanDto,
  CompletePlanDto,
  MarkAtRiskDto,
  AcceptPlanDto,
  AddCompetencyGapDto,
} from './development-plans.dto';
import { assertCanAccess } from '../common/authz/ownership';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/decorators';

@Injectable()
export class DevelopmentPlansService {
  private readonly logger = new Logger(DevelopmentPlansService.name);

  constructor(private prisma: PrismaService) {}

  // ─── PLANOS ───────────────────────────────────────────────────────────────

  async findAll(filters: DevelopmentPlanFilterDto) {
    const { page = 1, limit = 20, userId, managerId, status, priority, period, overdue } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.DevelopmentPlanWhereInput = {};
    if (userId) where.userId = userId;
    if (managerId) where.managerId = managerId;
    if (status) where.status = status;
    if (priority) where.priority = priority;
    if (period) where.period = period;
    if (overdue) where.endDate = { lt: new Date() };

    const [data, total] = await Promise.all([
      this.prisma.read.developmentPlan.findMany({
        where,
        skip,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              avatarUrl: true,
              position: { select: { name: true } },
            },
          },
          manager: { select: { id: true, fullName: true, avatarUrl: true } },
          actions: { select: { id: true, status: true } },
          goals: { select: { id: true, progress: true } },
          _count: { select: { actions: true, goals: true, checkpoints: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.developmentPlan.count({ where }),
    ]);

    const enriched = data.map(p => {
      const actions = p.actions;
      const goals = p.goals;
      const completed = actions.filter(a => a.status === 'COMPLETED').length;
      const total_a = actions.length;
      const avgGoal =
        goals.length > 0 ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0;
      return {
        ...p,
        actionProgress: total_a > 0 ? Math.round((completed / total_a) * 100) : 0,
        avgGoalProgress: avgGoal,
      };
    });

    return { data: enriched, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: number, user?: CurrentUserData) {
    const plan = await this.prisma.read.developmentPlan.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            avatarUrl: true,
            position: { select: { name: true, level: true } },
            department: { select: { name: true } },
          },
        },
        manager: { select: { id: true, fullName: true, avatarUrl: true } },
        actions: {
          include: { evidence: true, goal: { select: { id: true, title: true } } },
          orderBy: { seq: 'asc' },
        },
        goals: {
          orderBy: { createdAt: 'asc' },
          include: {
            actions: { select: { id: true, title: true, status: true, progress: true } },
            careerGoal: { select: { id: true, title: true, progress: true } },
          },
        },
        checkpoints: {
          orderBy: { scheduledAt: 'asc' },
          include: { goal: { select: { id: true, title: true } } },
        },
        approvals: { orderBy: { createdAt: 'desc' }, take: 5 },
        certificates: { select: { id: true, validationCode: true, issuedAt: true } },
        competencyGaps: {
          include: { competency: { select: { id: true, name: true, category: true } } },
        },
        sourceReview: { select: { id: true, score: true, category: true, cycleId: true } },
        careerPlan: {
          select: {
            id: true,
            title: true,
            targetDate: true,
            currentRole: { select: { id: true, name: true } },
            targetRole: { select: { id: true, name: true } },
          },
        },
        _count: { select: { actions: true, goals: true, checkpoints: true } },
      },
    });
    // Ownership (A3): dono OU ADMIN/RH/GESTOR; senão 404.
    // Quando chamado sem user (contexto interno de confiança), não filtra.
    if (user) {
      assertCanAccess(plan, plan?.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);
    } else if (!plan) {
      throw new NotFoundException('Plano de desenvolvimento não encontrado');
    }

    // Progresso derivado de outros módulos (curso inscrito, meta de carreira)
    // sobrepõe-se ao valor gravado — sem escrever na réplica de leitura.
    if (plan) await this.applyDerivedProgress(plan);

    const actions = plan.actions;
    const completed = actions.filter(a => a.status === 'COMPLETED').length;
    const total_a = actions.length;
    const goals = plan.goals;
    const avgGoal =
      goals.length > 0 ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0;

    return {
      ...plan,
      actionProgress: total_a > 0 ? Math.round((completed / total_a) * 100) : 0,
      avgGoalProgress: avgGoal,
    };
  }

  async create(dto: CreateDevelopmentPlanDto) {
    const { competencyGaps, ...data } = dto;

    // Sem managerId explícito, herda o gestor directo do colaborador — é por
    // este campo que o plano aparece no dashboard de equipa do gestor.
    if (data.managerId == null) {
      const owner = await this.prisma.user.findUnique({
        where: { id: data.userId },
        select: { managerId: true },
      });
      data.managerId = owner?.managerId ?? undefined;
    }

    // Transacção: o plano e os gaps de competência iniciais (secção 5 do doc)
    // nascem juntos — sem isto um gap podia ficar "meio-criado" se a segunda
    // escrita falhasse (ex.: competencyId inexistente).
    const plan = await this.prisma.$transaction(async tx => {
      const created = await tx.developmentPlan.create({
        data: {
          name: data.name,
          goal: data.goal,
          userId: data.userId,
          managerId: data.managerId,
          priority: data.priority ?? 'MEDIUM',
          period: data.period,
          startDate: data.startDate ? new Date(data.startDate) : null,
          endDate: data.endDate ? new Date(data.endDate) : null,
          performanceCycleId: data.performanceCycleId,
          isTemplate: data.isTemplate ?? false,
          notes: data.notes,
          status: 'DRAFT',
          origin: data.origin,
          imageUrl: data.imageUrl,
          originJustification: data.originJustification,
          strengths: data.strengths,
          developmentNeeds: data.developmentNeeds,
          sourceReviewId: data.sourceReviewId,
          careerPlanId: data.careerPlanId,
          careerReadinessPercent: data.careerReadinessPercent,
          successionPlanId: data.successionPlanId,
        },
      });

      if (competencyGaps?.length) {
        await tx.pdiCompetencyGap.createMany({
          data: competencyGaps.map(g => ({
            planId: created.id,
            competencyId: g.competencyId,
            currentLevel: g.currentLevel,
            targetLevel: g.targetLevel,
            priority: g.priority ?? 'MEDIUM',
          })),
        });
      }

      return created;
    });

    const withRelations = await this.prisma.developmentPlan.findUnique({
      where: { id: plan.id },
      include: {
        user: { select: { id: true, fullName: true } },
        manager: { select: { id: true, fullName: true } },
        competencyGaps: { include: { competency: { select: { id: true, name: true } } } },
      },
    });
    // Não deveria acontecer (mesma ligação primary, sem lag de réplica, a
    // seguir à própria transacção que criou a linha) — mas um `!` aqui
    // escondia silenciosamente um null em vez de sinalizar claramente que
    // algo de anormal se passou.
    if (!withRelations) {
      throw new InternalServerErrorException(
        `Plano de desenvolvimento ${plan.id} criado mas não encontrado no re-fetch subsequente`,
      );
    }

    // Notificar colaborador
    await this.prisma.notificationLog
      .create({
        data: {
          userId: data.userId,
          type: 'PDI_CREATED',
          message: `Um novo Plano de Desenvolvimento foi criado para si: "${data.name}"`,
          metadata: JSON.stringify({}),
        },
      })
      .catch(e => {
        this.logger.warn({
          userId: data.userId,
          action: 'PDI_CREATED',
          planId: plan.id,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao criar notificação de PDI criado',
        });
      });

    return withRelations;
  }

  async update(id: number, dto: UpdateDevelopmentPlanDto) {
    await this.findOne(id);
    const { competencyGaps, ...data } = dto;

    if (competencyGaps) {
      // Substituição total da lista — mesmo padrão de "replace" usado no
      // resto do módulo para colecções pequenas e sem histórico próprio
      // (ao contrário de goals/actions/checkpoints, que têm o seu próprio
      // ciclo de vida e por isso têm endpoints dedicados de add/remove).
      await this.prisma.pdiCompetencyGap.deleteMany({ where: { planId: id } });
      if (competencyGaps.length) {
        await this.prisma.pdiCompetencyGap.createMany({
          data: competencyGaps.map(g => ({
            planId: id,
            competencyId: g.competencyId,
            currentLevel: g.currentLevel,
            targetLevel: g.targetLevel,
            priority: g.priority ?? 'MEDIUM',
          })),
        });
      }
    }

    return this.prisma.developmentPlan.update({
      where: { id },
      data: {
        ...data,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        endDate: data.endDate ? new Date(data.endDate) : undefined,
      },
    });
  }

  async submitForApproval(id: number, user: CurrentUserData) {
    // Sem isto, qualquer autenticado podia submeter o PDI de outra pessoa para
    // aprovação (a rota não tinha @Roles nem verificação de dono nenhuma).
    const plan = await this.findOne(id, user);
    if (plan.status !== 'DRAFT') {
      throw new BadRequestException('Apenas planos em DRAFT podem ser submetidos');
    }
    return this.prisma.developmentPlan.update({
      where: { id },
      data: { status: 'PENDING_APPROVAL' },
    });
  }

  async approvePlan(dto: ApprovePlanDto, approver: CurrentUserData) {
    const plan = await this.findOne(dto.planId);
    // Ownership: só o gestor designado do plano (managerId) OU ADMIN/RH podem
    // aprovar — um GESTOR de outra equipa não deve poder decidir sobre um PDI
    // que não gere. `findOne` sem `user` não filtra por dono (userId), o que
    // aqui seria a relação errada de qualquer forma: quem aprova é o managerId,
    // não o dono do plano. Mesma classe de bug já encontrada em
    // leader.service.approvePlan (ver memory ownership-check-gaps).
    assertCanAccess(plan, plan.managerId, approver, [Role.ADMIN, Role.RH]);
    const approverId = approver.id;
    if (plan.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Plano não está pendente de aprovação');
    }

    const newStatus = dto.decision === 'approve' ? 'ACTIVE' : 'DRAFT';

    await this.prisma.pdiApproval.create({
      data: {
        planId: dto.planId,
        approverId,
        decision: dto.decision === 'approve' ? 'APPROVE' : 'REJECT',
        comment: dto.comment,
      },
    });

    const updated = await this.prisma.developmentPlan.update({
      where: { id: dto.planId },
      data: { status: newStatus, activatedAt: dto.decision === 'approve' ? new Date() : undefined },
    });

    // Notificar colaborador
    await this.prisma.notificationLog
      .create({
        data: {
          userId: plan.userId,
          type: dto.decision === 'approve' ? 'PDI_APPROVED' : 'PDI_REJECTED',
          message:
            dto.decision === 'approve'
              ? `✅ O seu PDI "${plan.name}" foi aprovado!`
              : `⚠️ O seu PDI "${plan.name}" foi devolvido para revisão`,
          metadata: JSON.stringify({}),
        },
      })
      .catch(e => {
        this.logger.warn({
          userId: plan.userId,
          approverId,
          action: dto.decision === 'approve' ? 'PDI_APPROVED' : 'PDI_REJECTED',
          planId: dto.planId,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao criar notificação de decisão de aprovação de PDI',
        });
      });

    return updated;
  }

  // Secção 19-20 do doc: avaliação final (resultado, comentários) e próximos
  // passos ficam gravados no encerramento; `partial` cobre "Concluído
  // parcialmente" — sem certificado e com metade do XP, já que o plano não
  // foi cumprido na íntegra.
  async complete(id: number, dto?: CompletePlanDto) {
    const plan = await this.findOne(id);
    // PENDING_APPROVAL estava na lista de estados permitidos, contradizendo a
    // própria mensagem de erro ("apenas planos activos") — permitia concluir
    // (com certificado + XP) um PDI que ainda nem tinha sido aprovado pelo
    // gestor/RH, saltando approvePlan() por completo. AT_RISK é um PDI activo
    // sob acompanhamento apertado, continua concluível.
    if (!['ACTIVE', 'AT_RISK'].includes(plan.status)) {
      throw new BadRequestException('Apenas planos activos podem ser concluídos');
    }

    const partial = dto?.partial ?? false;
    const xp = partial ? 150 : 300;

    const updated = await this.prisma.developmentPlan.update({
      where: { id },
      data: {
        status: partial ? 'PARTIALLY_COMPLETED' : 'COMPLETED',
        completedAt: new Date(),
        overallProgress: partial ? plan.overallProgress : 100,
        finalResult: dto?.finalResult,
        overallResult: dto?.overallResult,
        employeeComment: dto?.employeeComment,
        managerComment: dto?.managerComment,
        rhComment: dto?.rhComment,
        nextSteps: dto?.nextSteps,
      },
    });

    // Certificado — só em conclusão total
    if (!partial) {
      const code = `PDI-${Date.now()}-${id}`;
      await this.prisma.certificate
        .create({
          data: {
            type: 'DEVELOPMENT',
            userId: plan.userId,
            developmentPlanId: id,
            validationCode: code,
            fileUrl: `/certificates/${code}.pdf`,
          },
        })
        .catch(e => {
          this.logger.warn({
            userId: plan.userId,
            planId: id,
            action: 'complete.issueCertificate',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao emitir certificado de conclusão de PDI',
          });
        });
    }

    // XP
    await this.prisma.userPoints
      .upsert({
        where: { userId: plan.userId },
        create: { userId: plan.userId, points: xp },
        update: { points: { increment: xp } },
      })
      .catch(e => {
        this.logger.warn({
          userId: plan.userId,
          planId: id,
          action: 'complete.awardXp',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao atribuir XP por conclusão de PDI',
        });
      });

    // Notificar
    await this.prisma.notificationLog
      .create({
        data: {
          userId: plan.userId,
          type: 'PDI_COMPLETED',
          message: partial
            ? `PDI "${plan.name}" concluído parcialmente. +${xp} XP.`
            : `🎉 PDI "${plan.name}" concluído! +${xp} XP e certificado emitido.`,
          metadata: JSON.stringify({}),
        },
      })
      .catch(e => {
        this.logger.warn({
          userId: plan.userId,
          planId: id,
          action: 'PDI_COMPLETED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao criar notificação de PDI concluído',
        });
      });

    return updated;
  }

  // Secção 1 (estados) — transição ACTIVE → AT_RISK, sinalizada pelo gestor/RH
  // quando o acompanhamento detecta desvio ao plano.
  async markAtRisk(id: number, dto: MarkAtRiskDto, user: CurrentUserData) {
    const plan = await this.findOne(id, user);
    if (plan.status !== 'ACTIVE') {
      throw new BadRequestException('Apenas planos activos podem ser marcados como em risco');
    }
    return this.prisma.developmentPlan.update({
      where: { id },
      data: {
        status: 'AT_RISK',
        notes: dto.reason
          ? `${plan.notes ? plan.notes + '\n' : ''}[EM RISCO ${new Date().toLocaleDateString('pt')}] ${dto.reason}`
          : plan.notes,
      },
    });
  }

  // Volta a ACTIVE a partir de AT_RISK ou PAUSED — acompanhamento normalizou.
  async resume(id: number, user: CurrentUserData) {
    const plan = await this.findOne(id, user);
    if (!['AT_RISK', 'PAUSED'].includes(plan.status)) {
      throw new BadRequestException('Só planos em risco ou pausados podem retomar');
    }
    return this.prisma.developmentPlan.update({
      where: { id },
      data: { status: 'ACTIVE' },
    });
  }

  // Secção 22 — aceite do colaborador. Só o próprio dono do plano aceita;
  // não é uma decisão de aprovação (essa é do gestor/RH via approvePlan).
  async acceptPlan(id: number, dto: AcceptPlanDto, user: CurrentUserData) {
    const plan = await this.findOne(id, user);
    if (plan.userId !== user.id) {
      throw new ForbiddenException('Só o colaborador dono do PDI pode dar o seu aceite');
    }
    return this.prisma.developmentPlan.update({
      where: { id },
      data: {
        employeeAcceptedAt: new Date(),
        notes: dto.comment
          ? `${plan.notes ? plan.notes + '\n' : ''}[ACEITE ${new Date().toLocaleDateString('pt')}] ${dto.comment}`
          : plan.notes,
      },
    });
  }

  async cancel(id: number, reason?: string) {
    await this.findOne(id);
    return this.prisma.developmentPlan.update({
      where: { id },
      data: { status: 'CANCELLED', cancelReason: reason },
    });
  }

  // Transição para PAUSED — portada de talent-development.pausePlan (Fase G3),
  // para o lifecycle de PDI ter um só dono.
  async pause(id: number, reason?: string) {
    const plan = await this.findOne(id);
    if (plan.status !== 'ACTIVE') {
      throw new BadRequestException('Apenas planos activos podem ser pausados');
    }
    return this.prisma.developmentPlan.update({
      where: { id },
      data: {
        status: 'PAUSED',
        notes: reason
          ? `${plan.notes ? plan.notes + '\n' : ''}[PAUSA ${new Date().toLocaleDateString('pt')}] ${reason}`
          : plan.notes,
      },
    });
  }

  async remove(id: number, user?: CurrentUserData) {
    const plan = await this.findOne(id, user);
    if (plan.status === 'ACTIVE') {
      throw new ForbiddenException('Plano activo não pode ser eliminado. Cancele-o primeiro.');
    }
    await this.prisma.developmentPlan.delete({ where: { id } });
    return { message: 'Plano eliminado' };
  }

  // ─── ACÇÕES ───────────────────────────────────────────────────────────────

  async addAction(dto: CreatePlanActionDto, user: CurrentUserData) {
    // A10-5: findOne sem `user` saltava o ownership — qualquer autenticado
    // podia adicionar acções ao PDI de outra pessoa.
    const plan = await this.findOne(dto.planId, user);
    if (plan.status === 'COMPLETED' || plan.status === 'CANCELLED') {
      throw new BadRequestException(
        'Não é possível adicionar acções a um plano concluído ou cancelado',
      );
    }

    await this.assertGoalInPlan(dto.goalId, dto.planId);

    const created = await this.prisma.developmentPlanAction.create({
      data: {
        planId: dto.planId,
        goalId: dto.goalId,
        title: dto.title,
        description: dto.description,
        type: dto.type,
        status: dto.status ?? 'TODO',
        courseId: dto.courseId,
        workloadHours: dto.workloadHours,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        resources: dto.resources ?? [],
        // Antes era destructurado e descartado — igual ao bug já corrigido
        // em focusCompetencyIds, mas ao nível da acção em vez do plano.
        competencyIds: dto.competencyIds ?? [],
        xpReward: dto.xpReward ?? 20,
        seq: dto.seq ?? 0,
        mandatory: dto.mandatory ?? false,
        progress: 0,
      },
    });
    await this.syncGoalProgress(created.goalId);
    return created;
  }

  /** Progresso efectivo de uma acção: curso → inscrição real; senão o gravado. */
  private actionProgress(
    a: { status: string; progress: number; courseId: number | null },
    enrollments: Map<number, { status: string; progress: number }>,
  ): number {
    if (a.status === 'COMPLETED') return 100;
    const e = a.courseId != null ? enrollments.get(a.courseId) : undefined;
    if (e) return e.status === 'COMPLETED' ? 100 : e.progress;
    return a.progress;
  }

  /** Média das fontes: acções ligadas + meta de carreira. null = sem fontes (progresso manual). */
  private goalProgressFrom(
    actionProgresses: number[],
    careerGoal: { progress: number } | null | undefined,
  ): number | null {
    const sources = [...actionProgresses];
    if (careerGoal) sources.push(careerGoal.progress);
    if (sources.length === 0) return null;
    return Math.round(sources.reduce((s, v) => s + v, 0) / sources.length);
  }

  private async enrollmentMap(userId: number, courseIds: number[]) {
    const ids = [...new Set(courseIds)];
    if (ids.length === 0) return new Map<number, { status: string; progress: number }>();
    const rows = await this.prisma.enrollment.findMany({
      where: { userId, courseId: { in: ids } },
      select: { courseId: true, status: true, progress: true },
    });
    return new Map(rows.map(r => [r.courseId, { status: r.status, progress: r.progress }]));
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private async applyDerivedProgress(plan: any) {
    const enrollments = await this.enrollmentMap(
      plan.userId,
      plan.actions
        .map((a: { courseId: number | null }) => a.courseId)
        .filter((c: number | null) => c != null),
    );
    for (const a of plan.actions) a.progress = this.actionProgress(a, enrollments);
    for (const g of plan.goals) {
      const linked = plan.actions.filter((a: { goalId: number | null }) => a.goalId === g.id);
      const derived = this.goalProgressFrom(
        linked.map((a: { progress: number }) => a.progress),
        g.careerGoal,
      );
      if (derived !== null) {
        g.progress = derived;
        g.completedAt = derived >= 100 ? (g.completedAt ?? new Date()) : null;
      }
      if (g.actions) {
        g.actions = g.actions.map((x: { id: number }) => {
          const full = plan.actions.find((a: { id: number }) => a.id === x.id);
          return full ? { ...x, progress: full.progress } : x;
        });
      }
    }
  }

  /** A meta indicada tem de existir e pertencer ao mesmo plano. */
  private async assertGoalInPlan(goalId: number | null | undefined, planId: number) {
    if (goalId === undefined || goalId === null) return;
    const goal = await this.prisma.pdiGoal.findUnique({
      where: { id: goalId },
      select: { planId: true },
    });
    if (!goal || goal.planId !== planId) {
      throw new BadRequestException('A meta indicada não pertence a este plano');
    }
  }

  /**
   * Progresso da meta = média do progresso das acções ligadas (concluída = 100).
   * Metas sem acções ligadas mantêm o progresso manual.
   */
  private async syncGoalProgress(goalId: number | null | undefined) {
    if (goalId === undefined || goalId === null) return;
    const meta = await this.prisma.pdiGoal.findUnique({
      where: { id: goalId },
      select: {
        planId: true,
        plan: { select: { userId: true } },
        careerGoal: { select: { progress: true } },
      },
    });
    if (!meta) return;
    const linked = await this.prisma.developmentPlanAction.findMany({
      where: { goalId, status: { not: 'CANCELLED' } },
      select: { status: true, progress: true, courseId: true },
    });
    const enrollments = await this.enrollmentMap(
      meta.plan.userId,
      linked.map(a => a.courseId).filter((c): c is number => c != null),
    );
    const progress = this.goalProgressFrom(
      linked.map(a => this.actionProgress(a, enrollments)),
      meta.careerGoal,
    );
    if (progress === null) return;
    await this.prisma.pdiGoal.update({
      where: { id: goalId },
      data: { progress, completedAt: progress >= 100 ? new Date() : null },
    });
    await this.recalcPlanProgress(meta.planId);
  }

  async updateAction(actionId: number, dto: UpdatePlanActionDto, user: CurrentUserData) {
    // Leitura que decide lógica de escrita (XP/transição): força primary.
    const action = await this.prisma.developmentPlanAction.findUnique({
      where: { id: actionId },
      include: { plan: true },
    });
    if (!action) throw new NotFoundException('Acção não encontrada');
    // A10-5: sem isto, qualquer autenticado podia editar/completar a acção de
    // PDI de outra pessoa — incluindo atribuir-se XP alheio (ver abaixo).
    assertCanAccess(action, action.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);
    const ownerId = action.plan.userId;

    const wasCompleted = action.status !== 'COMPLETED' && dto.status === 'COMPLETED';

    await this.assertGoalInPlan(dto.goalId, action.planId);

    const updated = await this.prisma.developmentPlanAction.update({
      where: { id: actionId },
      data: {
        ...dto,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : undefined,
        completedAt: dto.status === 'COMPLETED' ? new Date() : undefined,
        progress: dto.status === 'COMPLETED' ? 100 : dto.progress,
      },
    });

    // XP ao completar — vai sempre para o dono do plano (ownerId), nunca para
    // quem chamou o endpoint: um ADMIN/RH/GESTOR pode completar a acção de
    // outra pessoa em nome dela, mas o XP é da pessoa a quem o PDI pertence.
    if (wasCompleted) {
      const xp = action.xpReward ?? 20;
      await this.prisma.userPoints
        .upsert({
          where: { userId: ownerId },
          create: { userId: ownerId, points: xp },
          update: { points: { increment: xp } },
        })
        .catch(e => {
          this.logger.warn({
            userId: ownerId,
            actionId,
            xp,
            action: 'updateAction.awardXp',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao atribuir XP por conclusão de acção de PDI',
          });
        });

      // Verificar se o plano está todo completo
      await this.recalcPlanProgress(action.planId);
    }

    // Meta antiga e nova (se a acção mudou de meta) recalculam pelas acções ligadas.
    await this.syncGoalProgress(updated.goalId);
    if (action.goalId !== updated.goalId) await this.syncGoalProgress(action.goalId);

    return updated;
  }

  async removeAction(actionId: number, user: CurrentUserData) {
    const action = await this.prisma.developmentPlanAction.findUnique({
      where: { id: actionId },
      include: { plan: true },
    });
    if (!action) throw new NotFoundException('Acção não encontrada');
    assertCanAccess(action, action.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);
    if (action.status === 'IN_PROGRESS') {
      throw new BadRequestException('Acção em progresso não pode ser removida');
    }
    await this.prisma.developmentPlanAction.delete({ where: { id: actionId } });
    await this.syncGoalProgress(action.goalId);
    return { message: 'Acção removida' };
  }

  // ─── EVIDÊNCIAS ───────────────────────────────────────────────────────────

  async addEvidence(user: CurrentUserData, dto: AddEvidenceDto) {
    const action = await this.prisma.developmentPlanAction.findUnique({
      where: { id: dto.actionId },
      include: { plan: true },
    });
    if (!action) throw new NotFoundException('Acção não encontrada');
    // A10-5: sem isto, qualquer autenticado podia registar evidências na
    // acção de PDI de outra pessoa.
    assertCanAccess(action, action.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);

    const evidence = await this.prisma.pdiEvidence.create({
      data: {
        developmentPlanActionId: dto.actionId,
        submittedById: user.id,
        title: dto.title,
        url: dto.url,
        notes: dto.notes,
        evidenceType: dto.evidenceType ?? 'NOTE',
      },
    });

    // Auto-avançar para IN_PROGRESS se ainda em TODO
    if (action.status === 'TODO') {
      await this.prisma.developmentPlanAction.update({
        where: { id: dto.actionId },
        data: { status: 'IN_PROGRESS', progress: 10 },
      });
    }

    return evidence;
  }

  // ─── METAS ────────────────────────────────────────────────────────────────

  async addGoal(dto: CreatePlanGoalDto, user: CurrentUserData) {
    // A10-5: findOne sem `user` saltava o ownership.
    const plan = await this.findOne(dto.planId, user);
    if (dto.careerGoalId !== undefined) {
      const cg = await this.prisma.careerGoal.findUnique({
        where: { id: dto.careerGoalId },
        select: { progress: true, careerPlan: { select: { userId: true } } },
      });
      if (!cg || cg.careerPlan.userId !== plan.userId) {
        throw new BadRequestException(
          'A meta de carreira indicada não pertence a este colaborador',
        );
      }
    }
    // dueDate chega como 'YYYY-MM-DD' (input date); o Prisma exige um Date.
    const { dueDate, ...rest } = dto;
    const created = await this.prisma.pdiGoal.create({
      data: { ...rest, dueDate: dueDate ? new Date(dueDate) : undefined },
    });
    await this.syncGoalProgress(created.id);
    return created;
  }

  async updateGoalProgress(user: CurrentUserData, dto: UpdatePlanGoalProgressDto) {
    const goal = await this.prisma.pdiGoal.findUnique({
      where: { id: dto.goalId },
      include: { plan: true },
    });
    if (!goal) throw new NotFoundException('Meta não encontrada');
    // A10-5: sem isto, qualquer autenticado podia actualizar o progresso da
    // meta de PDI de outra pessoa.
    assertCanAccess(goal, goal.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);

    const updated = await this.prisma.pdiGoal.update({
      where: { id: dto.goalId },
      data: {
        progress: dto.progress,
        completedAt: dto.progress >= 100 ? new Date() : undefined,
        notes: dto.notes,
      },
    });

    await this.recalcPlanProgress(goal.planId);
    return updated;
  }

  // ─── COMPETÊNCIAS (gap secção 5) ───────────────────────────────────────────

  async addCompetencyGap(dto: AddCompetencyGapDto, user: CurrentUserData) {
    await this.findOne(dto.planId, user);
    return this.prisma.pdiCompetencyGap.create({
      data: {
        planId: dto.planId,
        competencyId: dto.competencyId,
        currentLevel: dto.currentLevel,
        targetLevel: dto.targetLevel,
        priority: dto.priority ?? 'MEDIUM',
      },
    });
  }

  async removeCompetencyGap(gapId: number, user: CurrentUserData) {
    const gap = await this.prisma.pdiCompetencyGap.findUnique({
      where: { id: gapId },
      include: { plan: true },
    });
    if (!gap) throw new NotFoundException('Gap de competência não encontrado');
    assertCanAccess(gap, gap.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);
    await this.prisma.pdiCompetencyGap.delete({ where: { id: gapId } });
    return { message: 'Gap de competência removido' };
  }

  // ─── CHECKPOINTS ──────────────────────────────────────────────────────────

  async addCheckpoint(dto: CreateCheckpointDto, user: CurrentUserData) {
    // A10-5: findOne sem `user` saltava o ownership.
    await this.findOne(dto.planId, user);
    if (dto.goalId !== undefined) {
      const goal = await this.prisma.pdiGoal.findUnique({
        where: { id: dto.goalId },
        select: { planId: true },
      });
      if (!goal || goal.planId !== dto.planId) {
        throw new BadRequestException('A meta indicada não pertence a este plano');
      }
    }
    return this.prisma.pdiCheckpoint.create({
      data: {
        planId: dto.planId,
        goalId: dto.goalId,
        title: dto.title,
        description: dto.description,
        scheduledAt: new Date(dto.scheduledAt),
        type: dto.type ?? 'QUICK',
        status: 'PENDING',
      },
    });
  }

  async completeCheckpoint(dto: CompleteCheckpointDto, user: CurrentUserData) {
    const cp = await this.prisma.pdiCheckpoint.findUnique({
      where: { id: dto.checkpointId },
      include: { plan: true },
    });
    if (!cp) throw new NotFoundException('Checkpoint não encontrado');
    // A10-5: sem isto, qualquer autenticado podia marcar como concluído o
    // checkpoint de PDI de outra pessoa.
    assertCanAccess(cp, cp.plan.userId, user, [Role.ADMIN, Role.RH, Role.GESTOR]);
    return this.prisma.pdiCheckpoint.update({
      where: { id: dto.checkpointId },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        notes: dto.notes,
        selfScore: dto.selfScore,
      },
    });
  }

  // ─── PROGRESSO ────────────────────────────────────────────────────────────

  private async recalcPlanProgress(planId: number) {
    // Recalcula estado derivado e grava — lê do primary para não computar sobre réplica atrasada.
    const [actions, goals] = await Promise.all([
      this.prisma.developmentPlanAction.findMany({
        where: { planId },
        select: { status: true, mandatory: true },
      }),
      this.prisma.pdiGoal.findMany({ where: { planId }, select: { progress: true } }),
    ]);

    const totalActions = actions.length;
    const completedActions = actions.filter(a => a.status === 'COMPLETED').length;
    const actionPct = totalActions > 0 ? Math.round((completedActions / totalActions) * 100) : 0;

    const avgGoal =
      goals.length > 0 ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length) : 0;

    const overallProgress = Math.round((actionPct + avgGoal) / 2);

    await this.prisma.developmentPlan.update({
      where: { id: planId },
      data: { overallProgress },
    });
  }

  // ─── DASHBOARD & ANALYTICS ────────────────────────────────────────────────

  async getMyPlans(userId: number) {
    const plans = await this.prisma.read.developmentPlan.findMany({
      where: { userId },
      include: {
        user: { select: { id: true, fullName: true, avatarUrl: true } },
        actions: { select: { status: true, dueDate: true } },
        goals: { select: { progress: true } },
        _count: { select: { actions: true, goals: true, checkpoints: true } },
        checkpoints: {
          where: { status: 'PENDING', scheduledAt: { gte: new Date() } },
          orderBy: { scheduledAt: 'asc' },
          take: 1,
        },
        certificates: { select: { validationCode: true, issuedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return plans.map(p => {
      const actions = p.actions;
      const goals = p.goals;
      const completed = actions.filter(a => a.status === 'COMPLETED').length;
      const overdue = actions.filter(
        a => a.dueDate && new Date(a.dueDate) < new Date() && a.status !== 'COMPLETED',
      ).length;

      return {
        ...p,
        actionProgress: actions.length > 0 ? Math.round((completed / actions.length) * 100) : 0,
        avgGoalProgress:
          goals.length > 0
            ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length)
            : 0,
        overdueActions: overdue,
      };
    });
  }

  async getStats(userId: number) {
    const [total, active, completed, cancelled] = await Promise.all([
      this.prisma.read.developmentPlan.count({ where: { userId } }),
      this.prisma.read.developmentPlan.count({ where: { userId, status: 'ACTIVE' } }),
      this.prisma.read.developmentPlan.count({ where: { userId, status: 'COMPLETED' } }),
      this.prisma.read.developmentPlan.count({ where: { userId, status: 'CANCELLED' } }),
    ]);

    const actionStats = await this.prisma.read.developmentPlanAction.groupBy({
      by: ['status'],
      where: { plan: { userId } },
      _count: true,
    });

    const totalXp = await this.prisma.read.userPoints.findUnique({
      where: { userId },
      select: { points: true },
    });

    return {
      plans: { total, active, completed, cancelled },
      actions: Object.fromEntries(actionStats.map(s => [s.status, s._count])),
      completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
      totalXp: totalXp?.points ?? 0,
    };
  }

  async getTeamDashboard(managerId: number) {
    const plans = await this.prisma.read.developmentPlan.findMany({
      where: { managerId, status: { in: ['ACTIVE', 'PENDING_APPROVAL'] } },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            avatarUrl: true,
            position: { select: { name: true } },
          },
        },
        actions: { select: { status: true, dueDate: true, mandatory: true } },
        goals: { select: { progress: true } },
      },
      orderBy: { endDate: 'asc' },
    });

    return plans.map(p => {
      const actions = p.actions;
      const goals = p.goals;
      const completed = actions.filter(a => a.status === 'COMPLETED').length;
      const overdue = actions.filter(
        a => a.dueDate && new Date(a.dueDate) < new Date() && a.status !== 'COMPLETED',
      ).length;

      return {
        id: p.id,
        name: p.name,
        status: p.status,
        priority: p.priority,
        goal: p.goal,
        period: p.period,
        imageUrl: p.imageUrl,
        user: p.user,
        endDate: p.endDate,
        actionCount: actions.length,
        goalCount: goals.length,
        progress: actions.length > 0 ? Math.round((completed / actions.length) * 100) : 0,
        avgGoal:
          goals.length > 0
            ? Math.round(goals.reduce((s, g) => s + g.progress, 0) / goals.length)
            : 0,
        overdueActions: overdue,
        pendingApproval: p.status === 'PENDING_APPROVAL',
      };
    });
  }
}
