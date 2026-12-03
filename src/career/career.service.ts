// src/career/career.service.ts
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { parseCareerSettings } from '../settings/career-settings';
import { Prisma, ReviewStatus, CareerPlanStatus, GoalType } from '@prisma/client';
import { CareerPlansService } from './career-plans.service';
import {
  computeReadiness,
  evaluateRequirements,
  type CandidateProfile,
  type RequirementCheck,
  type RequirementInput,
} from './position-requirements.evaluator';
import { assertCanAccess } from '../common/authz/ownership';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';
import { MAX_UNPAGINATED_LIST } from '../common/helpers/pagination.helper';
import {
  CreateCareerPathDto,
  UpdateCareerPathDto,
  AddCareerPathStepDto,
  SyncCareerPathStepsDto,
  CreateCareerPlanDto,
  UpdateCareerPlanDto,
  AddCareerGoalDto,
  CreateInternalVacancyDto,
  ApplyToVacancyDto,
  UpdateApplicationStatusDto,
  CareerInterestDto,
  VacancyFilterDto,
  CareerAnalyticsFilterDto,
  CreateJobFamilyDto,
  UpdateJobFamilyDto,
} from './career.dto';

@Injectable()
export class CareerService {
  private readonly logger = new Logger(CareerService.name);

  constructor(
    private prisma: PrismaService,
    private readonly careerPlans: CareerPlansService,
  ) {}

  // ─── PERFIL DE CARREIRA DO COLABORADOR ───────────────────────────────────

  async getCareerProfile(userId: number) {
    // FIX: `(this.prisma as any).user` era um cast em bruto sem propósito —
    // User é o modelo mais básico do client, sempre esteve totalmente
    // tipado (mesmo padrão repetido 5x neste ficheiro).
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        position: { select: { id: true, name: true, level: true } },
        department: { select: { id: true, name: true } },
        manager: { select: { id: true, fullName: true, avatarUrl: true } },
        profile: true,
        points: { select: { points: true } },
        userCompetencies: {
          include: { competency: { select: { id: true, name: true, category: true } } },
          orderBy: { currentLevel: 'desc' },
        },
        userCareerPlans: {
          where: { status: { in: ['ACTIVE', 'DRAFT'] } },
          include: {
            goals: { orderBy: { createdAt: 'desc' } },
            currentRole: { select: { id: true, name: true } },
            targetRole: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
        careers: {
          // UserCareer.position é CareerPosition (title/level), não Position (name).
          include: { position: { select: { id: true, title: true, level: true } } },
          orderBy: { startedAt: 'desc' },
          take: 10,
        },
        certificates: {
          include: { course: { select: { id: true, title: true } } },
          orderBy: { issuedAt: 'desc' },
          take: 10,
        },
        enrollments: {
          where: { status: 'COMPLETED' },
          include: { course: { select: { id: true, title: true, category: true } } },
          orderBy: { completedAt: 'desc' },
          take: 10,
        },
        performanceReviews: {
          where: { status: ReviewStatus.PUBLISHED },
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: { id: true, type: true, score: true, feedback: true, createdAt: true },
        },
        successionPlans: {
          include: { position: { select: { id: true, name: true } } },
        },
        badgeAwards: {
          include: { badge: true },
          orderBy: { awardedAt: 'desc' },
          take: 5,
        },
        _count: {
          select: {
            certificates: true,
            enrollments: true,
            userCompetencies: true,
            userCareerPlans: true,
            badgeAwards: true,
          },
        },
      },
    });
    if (!user) throw new NotFoundException(`Utilizador #${userId} não encontrado`);

    // Calcular gap de competências para o cargo atual
    const competencyGaps = await this.getCompetencyGapsForUser(userId);

    // Calcular elegibilidade para promoção
    const promotionEligibility = await this.checkPromotionEligibility(userId);

    // Vaga internas compatíveis (top 3)
    const matchingVacancies = await this.getMatchingVacanciesForUser(userId, 3);

    return {
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        avatarUrl: user.avatarUrl,
        hireDate: user.hireDate,
        position: user.position,
        department: user.department,
        manager: user.manager,
        profile: user.profile,
        points: user.points,
      },
      careerPlan: user.userCareerPlans[0] ?? null,
      competencies: user.userCompetencies,
      careerHistory: user.careers,
      certificates: user.certificates,
      completedCourses: user.enrollments,
      performanceHistory: user.performanceReviews,
      successionPlan: user.successionPlans[0] ?? null,
      badges: user.badgeAwards,
      stats: user._count,
      insights: {
        competencyGaps,
        promotionEligibility,
        matchingVacancies,
      },
    };
  }

  // ─── GAP DE COMPETÊNCIAS ──────────────────────────────────────────────────

  async getCompetencyGapsForUser(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { positionId: true },
    });
    if (!user?.positionId) return [];

    const [positionCompetencies, userCompetencies] = await Promise.all([
      this.prisma.read.positionCompetency.findMany({
        where: { positionId: user.positionId },
        include: { competency: true },
      }),
      this.prisma.read.userCompetency.findMany({ where: { userId } }),
    ]);

    const userCompetencyMap = new Map(
      userCompetencies.map(uc => [uc.competencyId, uc.currentLevel]),
    );

    return positionCompetencies
      .map(pc => {
        const currentLevel = userCompetencyMap.get(pc.competencyId) ?? 0;
        const gap = pc.requiredLevel - currentLevel;
        return {
          competency: pc.competency,
          requiredLevel: pc.requiredLevel,
          currentLevel,
          gap,
          status: gap <= 0 ? 'MET' : gap <= 1 ? 'PARTIAL' : 'MISSING',
        };
      })
      .sort((a, b) => b.gap - a.gap);
  }

  // ─── CATÁLOGO DE CARGOS (para o seletor do simulador) ────────────────────

  /**
   * Lista leve de cargos para alimentar o seletor do Simulador de Carreira no
   * frontend. Sem paginação — o catálogo de cargos tem dezenas de linhas, não
   * milhares. Acessível a qualquer utilizador autenticado, tal como
   * GET /organization/positions.
   */
  async listPositions() {
    return this.prisma.read.position.findMany({
      orderBy: [{ level: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, level: true },
    });
  }

  // ─── SIMULADOR DE CARREIRA (Próximo cargo) ────────────────────────────────

  async simulateNextRole(
    userId: number,
    targetPositionId: number,
    opts: { redactActual?: boolean } = {},
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { positionId: true, hireDate: true, priorExperienceYears: true },
    });
    if (!user) throw new NotFoundException(`Utilizador #${userId} não encontrado`);

    const targetPosition = await this.prisma.read.position.findUnique({
      where: { id: targetPositionId },
      include: { competencies: { include: { competency: true } }, requirementItems: true },
    });
    if (!targetPosition) throw new NotFoundException('Cargo alvo não encontrado');

    const [userCompetencies, completedCourseIds, performanceAvg] = await Promise.all([
      this.prisma.read.userCompetency.findMany({
        where: { userId },
        include: { competency: true },
      }),
      this.prisma.read.enrollment.findMany({
        where: { userId, status: 'COMPLETED' },
        select: { courseId: true },
      }),
      this.prisma.read.performanceReview.aggregate({
        where: { userId, score: { not: null } },
        _avg: { score: true },
      }),
    ]);

    const userCompMap = new Map(userCompetencies.map(uc => [uc.competencyId, uc.currentLevel]));

    // Verificar requisitos de competências
    const competencyGaps = targetPosition.competencies.map(pc => {
      const current = userCompMap.get(pc.competencyId) ?? 0;
      return {
        competency: pc.competency,
        requiredLevel: pc.requiredLevel,
        currentLevel: current,
        gap: Math.max(0, pc.requiredLevel - current),
        met: current >= pc.requiredLevel,
      };
    });

    // Calcular % completitude
    const metCount = competencyGaps.filter(g => g.met).length;
    const totalReqs = competencyGaps.length;

    // Requisitos estruturados do cargo (habilitações, experiência, idiomas,
    // certificações). Só consulta o perfil quando há requisitos a avaliar.
    const requirementItems: RequirementInput[] = (targetPosition.requirementItems ?? []).map(r => ({
      id: r.id,
      category: r.category,
      title: r.title,
      level: r.level,
      minYears: r.minYears,
      mandatory: r.mandatory,
    }));
    let requirementChecks: RequirementCheck[] = [];
    if (requirementItems.length > 0) {
      const [qualifications, languages, externalCertifications, platformCertificates] =
        await Promise.all([
          this.prisma.read.userQualification.findMany({ where: { userId } }),
          this.prisma.read.userLanguage.findMany({ where: { userId } }),
          this.prisma.read.userExternalCertification.findMany({ where: { userId } }),
          // Os escritores reais de Certificate (course-completion, events) não
          // preenchem `title` — o nome vem do curso ou do evento associado.
          this.prisma.read.certificate.findMany({
            where: { userId, revoked: false, deletedAt: null },
            select: {
              title: true,
              expiresAt: true,
              revoked: true,
              course: { select: { title: true } },
              event: { select: { title: true } },
            },
          }),
        ]);
      const profile: CandidateProfile = {
        qualifications,
        languages,
        externalCertifications,
        platformCertificates: platformCertificates.map(c => ({
          title: c.title ?? c.course?.title ?? c.event?.title ?? null,
          expiresAt: c.expiresAt,
          revoked: c.revoked,
        })),
        priorExperienceYears: user.priorExperienceYears ?? null,
        hireDate: user.hireDate,
        now: new Date(),
      };
      requirementChecks = evaluateRequirements(requirementItems, profile);
      if (opts.redactActual) {
        requirementChecks = requirementChecks.map(c => ({ ...c, actual: null as string }));
      }
    }
    const { readinessScore, optionalMet, optionalTotal, noData } = computeReadiness(
      metCount,
      totalReqs,
      requirementChecks,
    );

    // Cursos recomendados para fechar gaps
    const gapCompetencyIds = competencyGaps.filter(g => !g.met).map(g => g.competency.id);
    const recommendedCourses =
      gapCompetencyIds.length > 0
        ? await this.prisma.read.courseCompetency.findMany({
            where: {
              competencyId: { in: gapCompetencyIds },
              // Só cursos que o colaborador ainda pode fazer: publicados, não
              // apagados e ainda não concluídos por ele.
              course: {
                status: 'PUBLISHED',
                deletedAt: null,
                id: { notIn: completedCourseIds.map(e => e.courseId) },
              },
            },
            include: {
              course: { select: { id: true, title: true, thumbnailUrl: true, status: true } },
            },
            distinct: ['courseId'],
            take: 10,
          })
        : [];

    // Tempo mínimo no cargo atual
    const monthsInCurrentRole = user.hireDate
      ? Math.floor((Date.now() - new Date(user.hireDate).getTime()) / (1000 * 60 * 60 * 24 * 30))
      : 0;

    return {
      targetPosition: {
        id: targetPosition.id,
        name: targetPosition.name,
        level: targetPosition.level,
      },
      readinessScore,
      competencyGaps,
      requirementChecks,
      monthsInCurrentRole,
      performanceAvg: Math.round((performanceAvg._avg.score ?? 0) * 10) / 10,
      recommendedCourses: recommendedCourses.map(rc => rc.course),
      summary: {
        // Competências do cargo + requisitos estruturados (habilitações,
        // experiência, idiomas, certificações).
        totalRequirements: totalReqs + requirementChecks.length,
        requirementsMet: metCount + requirementChecks.filter(c => c.status === 'MET').length,
        requirementsGap:
          totalReqs +
          requirementChecks.length -
          metCount -
          requirementChecks.filter(c => c.status === 'MET').length,
        optionalMet,
        optionalTotal,
        noData,
        ready: readinessScore >= 80,
        estimatedTimeMonths: readinessScore >= 80 ? 0 : Math.ceil((100 - readinessScore) / 10) * 3,
      },
    };
  }

  // ─── FAMÍLIAS PROFISSIONAIS ───────────────────────────────────────────────

  async findAllJobFamilies() {
    return this.prisma.read.jobFamily.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    });
  }

  async createJobFamily(dto: CreateJobFamilyDto) {
    return this.prisma.jobFamily.create({
      data: {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        area: dto.area,
        active: dto.active ?? true,
      },
    });
  }

  async updateJobFamily(id: number, dto: UpdateJobFamilyDto) {
    const family = await this.prisma.read.jobFamily.findUnique({ where: { id } });
    if (!family) throw new NotFoundException('Família profissional não encontrada');
    return this.prisma.jobFamily.update({ where: { id }, data: dto });
  }

  // ─── TRILHAS DE CARREIRA ──────────────────────────────────────────────────

  async findAllCareerPaths(departmentId?: number) {
    return this.prisma.read.careerPath.findMany({
      where: {
        active: true,
        ...(departmentId ? { departmentId } : {}),
      },
      include: {
        department: { select: { id: true, name: true } },
        jobFamily: { select: { id: true, name: true, code: true } },
        steps: {
          include: {
            position: {
              include: {
                competencies: { include: { competency: { select: { id: true, name: true } } } },
              },
            },
          },
          orderBy: { order: 'asc' },
        },
        _count: { select: { steps: true } },
      },
      orderBy: { name: 'asc' },
    });
  }

  async findOneCareerPath(id: number) {
    const path = await this.prisma.read.careerPath.findUnique({
      where: { id },
      include: {
        department: { select: { id: true, name: true } },
        jobFamily: { select: { id: true, name: true, code: true } },
        steps: {
          include: {
            position: {
              include: {
                competencies: {
                  include: { competency: { select: { id: true, name: true, category: true } } },
                },
              },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
    });
    if (!path) throw new NotFoundException('Trilha de carreira não encontrada');
    return path;
  }

  async createCareerPath(dto: CreateCareerPathDto) {
    return this.prisma.careerPath.create({
      data: {
        name: dto.name,
        code: dto.code,
        description: dto.description,
        type: dto.type,
        departmentId: dto.departmentId,
        jobFamilyId: dto.jobFamilyId,
        active: dto.active ?? true,
      },
      include: {
        department: { select: { id: true, name: true } },
        jobFamily: { select: { id: true, name: true, code: true } },
      },
    });
  }

  async updateCareerPath(id: number, dto: UpdateCareerPathDto) {
    await this.findOneCareerPath(id);
    return this.prisma.careerPath.update({ where: { id }, data: dto });
  }

  // Soft delete: UserCareerPlan referencia a trilha, por isso desactiva-se em vez
  // de apagar a linha — findAllCareerPaths já filtra por active: true.
  async removeCareerPath(id: number) {
    await this.findOneCareerPath(id);
    await this.prisma.careerPath.update({ where: { id }, data: { active: false } });
    return { id, deleted: true };
  }

  // CareerPathStep.roleId é uma FK obrigatória para CareerRole — um modelo/relação
  // que este módulo nunca referencia em mais nenhum sítio (AddCareerPathStepDto nem
  // sequer tem o campo). Sem isto, addCareerPathStep() falhava sempre com "roleId
  // obrigatório". Faz-se a ponte automaticamente: encontra ou cria um CareerRole
  // com o mesmo nome do Position indicado.
  private async getOrCreateCareerRole(positionId: number): Promise<number> {
    const position = await this.prisma.position.findUnique({ where: { id: positionId } });
    if (!position) throw new NotFoundException(`Cargo #${positionId} não encontrado`);

    const existing = await this.prisma.careerRole.findFirst({ where: { name: position.name } });
    if (existing) return existing.id;

    const department = position.departmentId
      ? await this.prisma.department.findUnique({
          where: { id: position.departmentId },
          select: { name: true },
        })
      : null;

    const created = await this.prisma.careerRole.create({
      data: {
        name: position.name,
        description: position.description,
        department: department?.name ?? 'Geral',
      },
    });
    return created.id;
  }

  async addCareerPathStep(pathId: number, dto: AddCareerPathStepDto) {
    await this.findOneCareerPath(pathId);

    const existing = await this.prisma.careerPathStep.findFirst({
      where: { careerPathId: pathId, order: dto.order },
    });
    if (existing) throw new ConflictException(`Já existe um passo na ordem ${dto.order}`);

    const roleId = await this.getOrCreateCareerRole(dto.positionId);

    // FIX: CareerPathStep é um modelo real, já usado sem cast noutros
    // métodos deste ficheiro (findFirst/delete acima) — `as any` aqui era
    // desnecessário.
    return this.prisma.careerPathStep.create({
      data: {
        careerPathId: pathId,
        positionId: dto.positionId,
        roleId,
        order: dto.order,
        minMonthsRequired: dto.minMonthsRequired,
        minExperienceMonths: dto.minExperienceMonths,
        minPerformanceScore: dto.minPerformanceScore,
        isLateralMove: dto.isLateralMove ?? false,
        certifications: dto.certifications ?? [],
        requiredCourseIds: dto.requiredCourseIds ?? [],
        requiredCompetencyIds: dto.requiredCompetencyIds ?? [],
      },
      include: { position: { select: { id: true, name: true, level: true } } },
    });
  }

  // Substitui os passos da trilha pela lista recebida (editor do modal de
  // percurso). Passos com `id` são actualizados, sem `id` criados, e os
  // ausentes removidos. A ordem é reescrita por posição na lista; usa-se uma
  // ordem temporária negativa para não colidir com @@unique([careerPathId, order]).
  async syncCareerPathSteps(pathId: number, dto: SyncCareerPathStepsDto) {
    const path = await this.findOneCareerPath(pathId);
    const existingIds = new Set(path.steps.map(s => s.id));
    for (const s of dto.steps) {
      if (s.id !== undefined && !existingIds.has(s.id)) {
        throw new NotFoundException(`Passo #${s.id} não pertence a esta trilha`);
      }
    }
    const roleIds = await Promise.all(dto.steps.map(s => this.getOrCreateCareerRole(s.positionId)));
    const keepIds = new Set(dto.steps.filter(s => s.id !== undefined).map(s => s.id as number));

    await this.prisma.$transaction(async tx => {
      await tx.careerPathStep.deleteMany({
        where: { careerPathId: pathId, id: { notIn: [...keepIds] } },
      });
      for (const [i, s] of dto.steps.entries()) {
        if (s.id !== undefined) {
          await tx.careerPathStep.update({ where: { id: s.id }, data: { order: -(i + 1) } });
        }
      }
      for (const [i, s] of dto.steps.entries()) {
        const data = {
          positionId: s.positionId,
          roleId: roleIds[i],
          order: i + 1,
          minMonthsRequired: s.minMonthsRequired ?? null,
          minExperienceMonths: s.minExperienceMonths ?? null,
          minPerformanceScore: s.minPerformanceScore ?? null,
          isLateralMove: s.isLateralMove ?? false,
          certifications: s.certifications ?? [],
          requiredCourseIds: s.requiredCourseIds ?? [],
          requiredCompetencyIds: s.requiredCompetencyIds ?? [],
        };
        if (s.id !== undefined) {
          await tx.careerPathStep.update({ where: { id: s.id }, data });
        } else {
          await tx.careerPathStep.create({ data: { ...data, careerPathId: pathId } });
        }
      }
    });
    return this.findOneCareerPath(pathId);
  }

  async removeCareerPathStep(stepId: number) {
    const step = await this.prisma.read.careerPathStep.findUnique({ where: { id: stepId } });
    if (!step) throw new NotFoundException('Passo não encontrado');
    await this.prisma.careerPathStep.delete({ where: { id: stepId } });
    return { message: 'Passo removido' };
  }

  // ─── PLANO DE CARREIRA PESSOAL ────────────────────────────────────────────

  async getMyCareerPlan(userId: number) {
    return this.prisma.read.userCareerPlan.findFirst({
      where: { userId, status: { in: ['ACTIVE', 'DRAFT'] } },
      include: {
        goals: { orderBy: [{ createdAt: 'asc' }] },
        mentor: {
          select: {
            id: true,
            fullName: true,
            avatarUrl: true,
            position: { select: { name: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createCareerPlan(userId: number, dto: CreateCareerPlanDto) {
    // Só um plano activo por vez
    const existing = await this.prisma.userCareerPlan.findFirst({
      where: { userId, status: 'ACTIVE' },
    });
    if (existing) {
      throw new ConflictException(
        'Já existe um plano de carreira activo. Arquive o actual antes de criar um novo.',
      );
    }

    // FIX: UserCareerPlan é um modelo real, já usado sem cast noutros
    // métodos (findFirst/update abaixo) — `as any` desnecessário.
    return this.prisma.userCareerPlan.create({
      data: {
        userId,
        title: dto.title,
        description: dto.description,
        mentorId: dto.mentorId,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
        status: 'ACTIVE',
      },
      include: {
        goals: true,
        mentor: { select: { id: true, fullName: true, avatarUrl: true } },
      },
    });
  }

  async updateCareerPlan(planId: number, userId: number, dto: UpdateCareerPlanDto) {
    const plan = await this.prisma.read.userCareerPlan.findFirst({ where: { id: planId, userId } });
    if (!plan) throw new NotFoundException('Plano não encontrado');

    // FIX: `...dto` era espalhado directamente para `data` atrás de um `as
    // any` — UserCareerPlan não tem coluna `targetPositionId` (esse campo do
    // DTO nunca teve onde ser persistido; createCareerPlan() ao lado nunca
    // o usa, só updateCareerPlan() o fazia, silenciosamente). E `dto.status`
    // é validado no DTO como `string` livre, não como o enum
    // `CareerPlanStatus` que a coluna exige — um valor fora do enum
    // rebentava em runtime com "Invalid value provided". Passa a listar os
    // campos reais explicitamente (mesmo padrão de createCareerPlan) e a
    // validar `status` contra o enum antes de o incluir no update.
    const status =
      dto.status && (Object.values(CareerPlanStatus) as string[]).includes(dto.status)
        ? (dto.status as CareerPlanStatus)
        : undefined;

    return this.prisma.userCareerPlan.update({
      where: { id: planId },
      data: {
        title: dto.title,
        description: dto.description,
        mentorId: dto.mentorId,
        status,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : undefined,
      },
      include: {
        goals: true,
        mentor: { select: { id: true, fullName: true, avatarUrl: true } },
      },
    });
  }

  // CareerGoal não tem coluna `category` (só `type: GoalType`) nem `timeframe`
  // — o código anterior escrevia dto.timeframe no campo category inexistente e
  // nunca usava dto.category, pelo que o create() rebentava sempre. dto.category
  // (SKILL|EXPERIENCE|CERTIFICATION|PROMOTION, texto livre) é mapeado para
  // GoalType (cai em OTHER se não corresponder); dto.timeframe não tem coluna
  // correspondente e não é persistido.
  private mapGoalType(category?: string): GoalType {
    const known = Object.values(GoalType) as string[];
    const upper = category?.toUpperCase();
    return upper && known.includes(upper) ? (upper as GoalType) : GoalType.OTHER;
  }

  async addGoalToPlan(planId: number, userId: number, dto: AddCareerGoalDto) {
    const plan = await this.prisma.read.userCareerPlan.findFirst({ where: { id: planId, userId } });
    if (!plan) throw new NotFoundException('Plano não encontrado');

    // FIX: CareerGoal é um modelo real, já usado sem cast noutros métodos
    // (findUnique/update abaixo) — `as any` desnecessário.
    return this.prisma.careerGoal.create({
      data: {
        careerPlanId: planId,
        title: dto.title,
        description: dto.description,
        type: this.mapGoalType(dto.category),
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        status: 'PENDING',
        progress: 0,
      },
    });
  }

  async updateGoalProgress(goalId: number, userId: number, progress: number) {
    const goal = await this.prisma.read.careerGoal.findUnique({
      where: { id: goalId },
      include: { careerPlan: { select: { userId: true } } },
    });
    if (!goal || goal.careerPlan.userId !== userId)
      throw new NotFoundException('Objetivo não encontrado');

    const status = progress >= 100 ? 'COMPLETED' : progress > 0 ? 'IN_PROGRESS' : 'PENDING';

    return this.prisma.careerGoal.update({
      where: { id: goalId },
      data: {
        progress,
        status,
        completedAt: progress >= 100 ? new Date() : null,
      },
    });
  }

  // ─── VAGAS INTERNAS ───────────────────────────────────────────────────────

  async findAllVacancies(filters: VacancyFilterDto, userId?: number) {
    const { page = 1, limit = 20, search, type, status, departmentId } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.InternalVacancyWhereInput = {};
    if (search) where.title = { contains: search, mode: 'insensitive' };
    if (type) where.type = type;
    if (departmentId) where.departmentId = departmentId;
    if (status) where.status = status;
    else where.status = 'OPEN'; // por defeito só abertas

    const [data, total] = await Promise.all([
      this.prisma.read.internalVacancy.findMany({
        where,
        skip,
        take: limit,
        include: {
          position: { select: { id: true, name: true, level: true } },
          department: { select: { id: true, name: true } },
          unit: { select: { id: true, name: true, city: true } },
          createdBy: { select: { id: true, fullName: true, avatarUrl: true } },
          responsibleManager: { select: { id: true, fullName: true, avatarUrl: true } },
          _count: { select: { applications: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.internalVacancy.count({ where }),
    ]);

    // FIX: `let enriched = data as any[]` + `(v as any).requiredCompetencyIds`
    // eram desnecessários — `requiredCompetencyIds` é `Int[]` real no
    // schema. Restruturado com early-return em vez de reatribuir `enriched`
    // com uma forma diferente (evita precisar de `any[]` para acomodar os
    // dois shapes possíveis).
    if (!userId) {
      return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
    }

    const userComps = await this.prisma.read.userCompetency.findMany({
      where: { userId },
      select: { competencyId: true, currentLevel: true },
    });
    const userCompMap = new Map(userComps.map(uc => [uc.competencyId, uc.currentLevel]));

    const myApplications = await this.prisma.read.internalApplication.findMany({
      where: { userId, vacancyId: { in: data.map(v => v.id) } },
      select: { vacancyId: true, status: true },
    });
    const appliedMap = new Map(myApplications.map(a => [a.vacancyId, a.status]));

    const enriched = data.map(v => {
      const reqIds = v.requiredCompetencyIds;
      const matchScore =
        reqIds.length === 0
          ? 100
          : Math.round(
              (reqIds.filter(id => {
                const lvl = userCompMap.get(id) ?? 0;
                return lvl >= 1;
              }).length /
                reqIds.length) *
                100,
            );

      return {
        ...v,
        matchScore,
        applied: appliedMap.has(v.id),
        applicationStatus: appliedMap.get(v.id) ?? null,
      };
    });

    return { data: enriched, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async createVacancy(createdById: number, dto: CreateInternalVacancyDto) {
    try {
      return await this.prisma.internalVacancy.create({
        data: {
          title: dto.title,
          code: dto.code,
          description: dto.description,
          type: dto.type,
          positionId: dto.positionId,
          departmentId: dto.departmentId,
          unitId: dto.unitId,
          location: dto.location,
          careerLevel: dto.careerLevel,
          responsibleManagerId: dto.responsibleManagerId,
          closingDate: dto.closingDate ? new Date(dto.closingDate) : null,
          durationDays: dto.durationDays,
          requiredCompetencyIds: dto.requiredCompetencyIds ?? [],
          requiredCourseIds: dto.requiredCourseIds ?? [],
          requiredCertifications: dto.requiredCertifications ?? [],
          requiredTraining: dto.requiredTraining,
          slots: dto.slots ?? 1,
          status: 'DRAFT',
          createdById,
        },
        include: {
          position: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
          unit: { select: { id: true, name: true, city: true } },
          responsibleManager: { select: { id: true, fullName: true, avatarUrl: true } },
        },
      });
    } catch (e) {
      // Sem isto, um código repetido ou uma referência inexistente chegavam ao
      // utilizador como "Internal server error" (500) sem nenhuma pista.
      if (e instanceof Prisma.PrismaClientKnownRequestError) {
        if (e.code === 'P2002') {
          throw new ConflictException('Já existe uma oportunidade com este código');
        }
        if (e.code === 'P2003') {
          throw new BadRequestException(
            'Cargo, departamento, unidade ou responsável inválido — seleccione um valor existente',
          );
        }
      }
      throw e;
    }
  }

  // Hard delete: InternalVacancy não tem estado "apagada" e as candidaturas
  // caem em cascata (onDelete: Cascade). GESTOR só apaga as vagas que criou.
  async removeVacancy(id: number, user: CurrentUserData) {
    const v = await this.prisma.read.internalVacancy.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Vaga não encontrada');
    assertCanAccess(v, v.createdById, user, [Role.ADMIN, Role.RH]);
    await this.prisma.internalVacancy.delete({ where: { id } });
    return { id, deleted: true };
  }

  async publishVacancy(id: number) {
    const v = await this.prisma.read.internalVacancy.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Vaga não encontrada');
    if (v.status !== 'DRAFT')
      throw new BadRequestException('Apenas vagas em rascunho podem ser publicadas');

    const updated = await this.prisma.internalVacancy.update({
      where: { id },
      data: { status: 'OPEN', publishedAt: new Date() },
    });

    // Notificar colaboradores com match >= 70%
    await this.notifyMatchingUsers(id).catch(e => {
      this.logger.warn({
        vacancyId: id,
        action: 'NOTIFY_MATCHING_USERS',
        err: { message: e instanceof Error ? e.message : String(e) },
        msg: 'Falha ao notificar colaboradores compatíveis com a vaga publicada',
      });
    });

    return updated;
  }

  // Secção 5 (Oportunidades): candidatos por vaga — RH/Gestor precisam
  // disto para rever/aceitar/rejeitar candidaturas via
  // PATCH /career/vacancies/applications/:appId/status, que antes não
  // tinha nenhum caminho de leitura correspondente no frontend.
  async getVacancyApplications(vacancyId: number) {
    const vacancy = await this.prisma.read.internalVacancy.findUnique({ where: { id: vacancyId } });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada');

    return this.prisma.read.internalApplication.findMany({
      where: { vacancyId },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            avatarUrl: true,
            email: true,
            position: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
      },
      orderBy: { appliedAt: 'asc' },
      take: MAX_UNPAGINATED_LIST,
    });
  }

  async applyToVacancy(vacancyId: number, userId: number, dto: ApplyToVacancyDto) {
    const vacancy = await this.prisma.read.internalVacancy.findUnique({ where: { id: vacancyId } });
    if (!vacancy) throw new NotFoundException('Vaga não encontrada');
    if (vacancy.status !== 'OPEN') throw new BadRequestException('Esta vaga não está aberta');

    const existing = await this.prisma.internalApplication.findUnique({
      where: { vacancyId_userId: { vacancyId, userId } },
    });
    if (existing) throw new ConflictException('Já te candidataste a esta vaga');

    const app = await this.prisma.internalApplication.create({
      data: {
        vacancyId,
        userId,
        motivation: dto.motivation,
        status: 'PENDING',
      },
      include: {
        vacancy: { select: { id: true, title: true } },
        user: { select: { id: true, fullName: true } },
      },
    });

    // XP por candidatura
    await this.prisma.userPoints
      .upsert({
        where: { userId },
        create: { userId, points: 5 },
        update: { points: { increment: 5 } },
      })
      .catch(e => {
        this.logger.warn({
          userId,
          vacancyId,
          action: 'AWARD_APPLICATION_XP',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao atribuir XP por candidatura a vaga interna',
        });
      });

    return app;
  }

  async updateApplicationStatus(
    appId: number,
    dto: UpdateApplicationStatusDto,
    user: CurrentUserData,
  ) {
    const app = await this.prisma.read.internalApplication.findUnique({
      where: { id: appId },
      include: { user: { select: { id: true } }, vacancy: { select: { title: true } } },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada');
    // Quem se candidata não pode decidir sobre a própria candidatura.
    if (app.user.id === user.id) {
      throw new ForbiddenException('Não pode avaliar a sua própria candidatura');
    }

    const updated = await this.prisma.internalApplication.update({
      where: { id: appId },
      data: { status: dto.status, feedback: dto.feedback },
    });

    // Notificar candidato
    await this.prisma.notificationLog
      .create({
        data: {
          userId: app.user.id,
          type: 'APPLICATION_STATUS_UPDATED',
          message: `A tua candidatura para "${app.vacancy.title}" foi actualizada para: ${dto.status}`,
          metadata: JSON.stringify({ priority: 'MEDIUM', category: 'CAREER' }),
        },
      })
      .catch(e => {
        this.logger.warn({
          userId: app.user.id,
          applicationId: appId,
          action: 'NOTIFY_APPLICATION_STATUS_UPDATED',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao notificar candidato sobre actualização de estado da candidatura',
        });
      });

    return updated;
  }

  async getMyApplications(userId: number) {
    return this.prisma.read.internalApplication.findMany({
      where: { userId },
      include: {
        vacancy: {
          include: {
            position: { select: { id: true, name: true } },
            department: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { appliedAt: 'desc' },
    });
  }

  // ─── MATCHING AUTOMÁTICO ──────────────────────────────────────────────────

  private async getMatchingVacanciesForUser(userId: number, limit = 5) {
    const userComps = await this.prisma.read.userCompetency.findMany({
      where: { userId },
      select: { competencyId: true, currentLevel: true },
    });
    const userCompMap = new Map(userComps.map(uc => [uc.competencyId, uc.currentLevel]));

    const openVacancies = await this.prisma.read.internalVacancy.findMany({
      where: { status: 'OPEN' },
      include: {
        position: { select: { id: true, name: true } },
        department: { select: { name: true } },
      },
      take: 50,
    });

    return openVacancies
      .map(v => {
        const reqIds = v.requiredCompetencyIds;
        const matchScore =
          reqIds.length === 0
            ? 100
            : Math.round(
                (reqIds.filter(id => (userCompMap.get(id) ?? 0) >= 1).length / reqIds.length) * 100,
              );
        return { ...v, matchScore };
      })
      .filter(v => v.matchScore >= 50)
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, limit);
  }

  private async notifyMatchingUsers(vacancyId: number) {
    const vacancy = await this.prisma.read.internalVacancy.findUnique({
      where: { id: vacancyId },
      select: { title: true, requiredCompetencyIds: true },
    });
    if (!vacancy) return;

    const reqIds = vacancy.requiredCompetencyIds;
    if (!reqIds.length) return;

    // Encontrar utilizadores que têm ≥50% das competências exigidas
    const usersWithComps = await this.prisma.read.userCompetency.findMany({
      where: { competencyId: { in: reqIds } },
      select: { userId: true, competencyId: true },
    });

    const userMatch = new Map<number, Set<number>>();
    usersWithComps.forEach(uc => {
      if (!userMatch.has(uc.userId)) userMatch.set(uc.userId, new Set());
      userMatch.get(uc.userId).add(uc.competencyId);
    });

    const threshold = Math.ceil(reqIds.length * 0.5);
    const matchingUserIds = [...userMatch.entries()]
      .filter(([, comps]) => comps.size >= threshold)
      .map(([userId]) => userId)
      .slice(0, 100);

    if (matchingUserIds.length > 0) {
      await this.prisma.notificationLog.createMany({
        data: matchingUserIds.map(uid => ({
          userId: uid,
          type: 'MATCHING_VACANCY',
          message: `Nova vaga interna compatível com o teu perfil: "${vacancy.title}"`,
          metadata: JSON.stringify({
            priority: 'MEDIUM',
            category: 'CAREER',
            actionUrl: `/career/vacancies/${vacancyId}`,
          }),
        })),
      });
    }
  }

  // ─── ELEGIBILIDADE PARA PROMOÇÃO ─────────────────────────────────────────

  async checkPromotionEligibility(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { positionId: true, hireDate: true },
    });
    if (!user?.positionId) return null;

    const [gaps, avgPerformance, monthsInRole] = await Promise.all([
      this.getCompetencyGapsForUser(userId),
      this.prisma.read.performanceReview.aggregate({
        where: { userId, score: { not: null } },
        _avg: { score: true },
      }),
      Promise.resolve(
        user.hireDate
          ? Math.floor(
              (Date.now() - new Date(user.hireDate).getTime()) / (1000 * 60 * 60 * 24 * 30),
            )
          : 0,
      ),
    ]);

    const tenantId = await resolveDefaultTenantId(this.prisma);
    const tenantCfg = await this.prisma.tenantConfig.findUnique({
      where: { id: tenantId },
      select: { careerSettingsJson: true },
    });
    const cfg = parseCareerSettings(tenantCfg?.careerSettingsJson);

    const metGaps = gaps.filter(g => g.status === 'MET').length;
    const totalGaps = gaps.length;
    const gapsPct = totalGaps > 0 ? Math.round((metGaps / totalGaps) * 100) : 100;
    const perfScore = avgPerformance._avg.score ?? 0;
    const timeReqMet = monthsInRole >= cfg.minMonthsInRole;
    const performanceMet = perfScore >= cfg.minPerformanceScore;
    const competenciesMet = gapsPct >= cfg.minCompetenciesPct;

    return {
      eligible: timeReqMet && performanceMet && competenciesMet,
      criteria: {
        time: {
          met: timeReqMet,
          value: monthsInRole,
          required: cfg.minMonthsInRole,
          label: 'Meses no cargo',
        },
        performance: {
          met: performanceMet,
          value: Math.round(perfScore * 10) / 10,
          required: cfg.minPerformanceScore,
          label: 'Score de performance',
        },
        competencies: {
          met: competenciesMet,
          value: gapsPct,
          required: cfg.minCompetenciesPct,
          label: '% de competências cumpridas',
        },
      },
      recommendation:
        timeReqMet && performanceMet && competenciesMet
          ? 'READY_NOW'
          : performanceMet && gapsPct >= cfg.readyIn12mCompetenciesPct
            ? 'READY_12M'
            : 'NOT_READY',
    };
  }

  async requestPromotion(userId: number, targetPositionId: number, justification: string) {
    // Verificar eligibilidade
    const eligibility = await this.checkPromotionEligibility(userId);
    if (!eligibility?.eligible) {
      throw new BadRequestException(
        'Não cumpres os critérios mínimos para promoção. Consulta o teu dashboard de carreira.',
      );
    }

    // Criar notificação para RH e gestor
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { fullName: true, managerId: true },
    });
    if (!user) throw new NotFoundException(`Utilizador #${userId} não encontrado`);

    // Notificar gestor
    if (user.managerId) {
      await this.prisma.notificationLog
        .create({
          data: {
            userId: user.managerId,
            type: 'PROMOTION_REQUEST',
            message: `${user.fullName} submeteu um pedido de promoção. Revê a elegibilidade.`,
            metadata: JSON.stringify({
              priority: 'HIGH',
              category: 'CAREER',
              userId,
              targetPositionId,
              justification,
            }),
          },
        })
        .catch(e => {
          this.logger.warn({
            userId,
            managerId: user.managerId,
            action: 'NOTIFY_PROMOTION_REQUEST',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao notificar gestor sobre pedido de promoção',
          });
        });
    }

    return {
      message: 'Pedido de promoção submetido com sucesso.',
      eligibility,
    };
  }

  // ─── INTERESSES DE CARREIRA ───────────────────────────────────────────────

  async updateCareerInterests(userId: number, dto: CareerInterestDto) {
    return this.prisma.profile.upsert({
      where: { userId },
      create: {
        userId,
        interests: dto.areas ?? [],
        careerGoals: JSON.stringify({
          workStyles: dto.workStyles ?? [],
          desiredRole: dto.desiredRole,
          openToRelocation: dto.openToRelocation ?? false,
          openToRemote: dto.openToRemote ?? false,
        }),
      },
      update: {
        interests: dto.areas ?? [],
        careerGoals: JSON.stringify({
          workStyles: dto.workStyles ?? [],
          desiredRole: dto.desiredRole,
          openToRelocation: dto.openToRelocation ?? false,
          openToRemote: dto.openToRemote ?? false,
        }),
      },
    });
  }

  // ─── ANALYTICS DE CARREIRA ────────────────────────────────────────────────

  /** Pedidos de promoção criados no período, opcionalmente por departamento
   * (do utilizador que pediu). `PromotionRequest` é o modelo real — não
   * confundir com `OrgChangeLog` (histórico de mudanças já efectivadas). */
  private async countPromotionRequests(
    userWhere: Prisma.UserWhereInput,
    startDate: Date,
    endDate: Date,
  ): Promise<number> {
    return this.prisma.read.promotionRequest.count({
      where: { createdAt: { gte: startDate, lte: endDate }, user: userWhere },
    });
  }

  /** Gap médio (requiredLevel − currentLevel, sem clamp negativo) entre os
   * requisitos de competência da posição de cada colaborador activo e o
   * nível actual da respectiva UserCompetency — mesma lógica de
   * `getCompetencyGapsForUser`, agregada para toda a organização/departamento
   * em lote (2 queries, não N+1). Colaboradores sem posição atribuída ou sem
   * requisitos de competência não entram na média. */
  private async calcAvgCompetencyGap(userWhere: Prisma.UserWhereInput): Promise<number> {
    const usersWithPosition = await this.prisma.read.user.findMany({
      where: { ...userWhere, active: true, positionId: { not: null } },
      select: { id: true, positionId: true },
    });
    if (usersWithPosition.length === 0) return 0;

    const positionIds = [...new Set(usersWithPosition.map(u => u.positionId as number))];
    const userIds = usersWithPosition.map(u => u.id);

    const [positionCompetencies, userCompetencies] = await Promise.all([
      this.prisma.read.positionCompetency.findMany({
        where: { positionId: { in: positionIds } },
        select: { positionId: true, competencyId: true, requiredLevel: true },
      }),
      this.prisma.read.userCompetency.findMany({
        where: { userId: { in: userIds } },
        select: { userId: true, competencyId: true, currentLevel: true },
      }),
    ]);

    const requirementsByPosition = new Map<number, typeof positionCompetencies>();
    for (const pc of positionCompetencies) {
      const key = pc.positionId as number;
      const arr = requirementsByPosition.get(key) ?? [];
      arr.push(pc);
      requirementsByPosition.set(key, arr);
    }
    const currentLevelByUser = new Map<number, Map<number, number>>();
    for (const uc of userCompetencies) {
      if (!currentLevelByUser.has(uc.userId)) currentLevelByUser.set(uc.userId, new Map());
      currentLevelByUser.get(uc.userId)!.set(uc.competencyId, uc.currentLevel);
    }

    let gapSum = 0;
    let gapCount = 0;
    for (const u of usersWithPosition) {
      const requirements = requirementsByPosition.get(u.positionId as number) ?? [];
      const currentLevels = currentLevelByUser.get(u.id);
      for (const req of requirements) {
        const current = currentLevels?.get(req.competencyId) ?? 0;
        gapSum += Math.max(0, req.requiredLevel - current);
        gapCount++;
      }
    }
    return gapCount > 0 ? +(gapSum / gapCount).toFixed(2) : 0;
  }

  async getCareerAnalytics(filters: CareerAnalyticsFilterDto) {
    const { departmentId, period, includeRisk } = filters;
    const year = period ? parseInt(period) : new Date().getFullYear();
    const startDate = new Date(`${year}-01-01`);
    const endDate = new Date(`${year}-12-31`);

    const where: Prisma.UserWhereInput = {};
    if (departmentId) where.departmentId = departmentId;

    const [
      totalUsers,
      usersWithPlan,
      activeVacancies,
      totalApplications,
      promotionRequests,
      avgCompetencyGap,
      topSkillGaps,
    ] = await Promise.all([
      this.prisma.read.user.count({ where: { ...where, active: true } }),
      this.prisma.read.userCareerPlan.count({
        where: { status: 'ACTIVE', user: { ...where } },
      }),
      this.prisma.read.internalVacancy.count({ where: { status: 'OPEN' } }),
      this.prisma.read.internalApplication.count({
        where: { appliedAt: { gte: startDate, lte: endDate } },
      }),
      this.countPromotionRequests(where, startDate, endDate),
      this.calcAvgCompetencyGap(where),
      this.prisma.read.positionCompetency.groupBy({
        by: ['competencyId'],
        _count: true,
        orderBy: { _count: { competencyId: 'desc' } },
        take: 10,
      }),
    ]);

    const pdiEngagementRate = totalUsers > 0 ? Math.round((usersWithPlan / totalUsers) * 100) : 0;

    // Risco de saída (utilizadores sem PDI + sem avaliação recente)
    const riskUsersSelect = {
      id: true,
      fullName: true,
      avatarUrl: true,
      hireDate: true,
      position: { select: { name: true } },
      department: { select: { name: true } },
    } satisfies Prisma.UserSelect;
    let riskUsers: Prisma.UserGetPayload<{ select: typeof riskUsersSelect }>[] = [];
    if (includeRisk) {
      const sixMonthsAgo = new Date(Date.now() - 180 * 24 * 3600 * 1000);
      riskUsers = await this.prisma.read.user.findMany({
        where: {
          ...where,
          active: true,
          userCareerPlans: { none: { status: 'ACTIVE' } },
          performanceReviews: { none: { createdAt: { gte: sixMonthsAgo } } },
        },
        select: riskUsersSelect,
        take: 20,
      });
    }

    // Carreira mais populares (vagas)
    const topVacancyTypes = await this.prisma.read.internalVacancy.groupBy({
      by: ['type'],
      _count: true,
      orderBy: { _count: { type: 'desc' } },
    });

    return {
      overview: {
        totalUsers,
        usersWithActivePlan: usersWithPlan,
        pdiEngagementRate: `${pdiEngagementRate}%`,
        activeVacancies,
        totalApplications,
        promotionRequests,
        avgCompetencyGap,
      },
      topVacancyTypes,
      // FIX: bug real escondido pelo `as any` — o groupBy pede `_count: true`
      // (forma booleana), por isso `g._count` já É o número de linhas do
      // grupo, não um objecto por-campo. `(g._count as any).competencyId`
      // era sempre `undefined`, e `positionCount` caía sempre no `?? 0` —
      // o ranking de "skills mais em falta" nunca reflectia dados reais.
      topSkillGaps: topSkillGaps.map(g => ({
        competencyId: g.competencyId,
        positionCount: g._count,
      })),
      riskUsers: includeRisk ? riskUsers : undefined,
    };
  }

  async getTalentHeatmap(departmentId?: number) {
    const where: Prisma.UserWhereInput = { active: true };
    if (departmentId) where.departmentId = departmentId;

    const users = await this.prisma.read.user.findMany({
      where,
      select: {
        id: true,
        fullName: true,
        avatarUrl: true,
        department: { select: { id: true, name: true } },
        position: { select: { id: true, name: true, level: true } },
        nineBoxPlacements: {
          orderBy: { updatedAt: 'desc' },
          take: 1,
          select: { performanceAxis: true, potentialAxis: true },
        },
        _count: { select: { userCompetencies: true, certificates: true } },
      },
      take: 200,
    });

    // Classificar em categorias 9-box
    return users.map(u => {
      const placement = u.nineBoxPlacements[0];
      const perf = placement?.performanceAxis ?? 0;
      const pot = placement?.potentialAxis ?? 0;

      let category = 'UNKNOWN';
      if (perf >= 4 && pot >= 4) category = 'HIGH_POTENTIAL';
      else if (perf >= 3 && pot >= 3) category = 'SOLID_PERFORMER';
      else if (perf >= 4 && pot < 3) category = 'EXPERT';
      else if (perf < 3 && pot >= 4) category = 'EMERGING_TALENT';
      else if (perf < 3 && pot < 3) category = 'RISK';

      return {
        ...u,
        performance: perf,
        potential: pot,
        talentCategory: category,
      };
    });
  }

  // ─── VISÃO GERAL (RH/Gestor) ──────────────────────────────────────────────
  // Módulo Career, secção 1 — agrega os três dashboards já existentes
  // (career.analytics, career-plans.analytics, succession.dashboard) e junta
  // as métricas que nenhum dos três calcula sozinho.

  private countByKey<T>(
    items: T[],
    getKey: (item: T) => string | null,
  ): { key: string; count: number }[] {
    const map = new Map<string, number>();
    for (const item of items) {
      const key = getKey(item);
      if (key === null) continue;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  }

  async getCareerOverview(filters: CareerAnalyticsFilterDto = {}) {
    const departmentFilter = filters.departmentId ? String(filters.departmentId) : undefined;
    const [careerAnalytics, careerPlansAnalytics, successionKpis] = await Promise.all([
      this.getCareerAnalytics(filters),
      this.careerPlans.getAnalytics(departmentFilter),
      this.careerPlans.getSuccessionKpis(departmentFilter),
    ]);

    const userWhere: Prisma.UserWhereInput = { active: true };
    if (filters.departmentId) userWhere.departmentId = filters.departmentId;

    const [employeesWithoutPlan, movements, plansWithUser] = await Promise.all([
      this.prisma.read.user.count({
        where: { ...userWhere, userCareerPlans: { none: {} } },
      }),
      this.prisma.read.orgChangeLog.groupBy({
        by: ['changeType'],
        _count: true,
        where: {
          changeType: { in: ['PROMOTION', 'TRANSFER', 'MANAGER_CHANGE'] },
          effectiveDate: { gte: new Date(Date.now() - 90 * 24 * 3600 * 1000) },
        },
      }),
      this.prisma.read.userCareerPlan.findMany({
        where: { status: 'ACTIVE', user: userWhere },
        select: {
          user: {
            select: {
              department: { select: { name: true } },
              unit: { select: { name: true } },
              position: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    const totalUsers = careerAnalytics.overview.totalUsers;
    const alerts: string[] = [];
    if (totalUsers > 0 && employeesWithoutPlan / totalUsers > 0.5) {
      alerts.push(`${employeesWithoutPlan} de ${totalUsers} colaboradores sem plano de carreira`);
    }

    return {
      careerAnalytics,
      careerPlansAnalytics,
      successionDashboard: { kpis: successionKpis },
      employeesWithoutPlan,
      internalMovements: movements.map(m => ({ changeType: m.changeType, count: m._count })),
      evolutionByDepartment: this.countByKey(plansWithUser, p => p.user.department?.name ?? null),
      evolutionByUnit: this.countByKey(plansWithUser, p => p.user.unit?.name ?? null),
      evolutionByPosition: this.countByKey(plansWithUser, p => p.user.position?.name ?? null),
      alerts,
    };
  }

  // ─── HISTÓRICO ────────────────────────────────────────────────────────────
  // Módulo Career, secção 8 — composição só-leitura de fontes já existentes
  // (nenhuma escrita nova). Âmbito por colaborador (self-service e lookup
  // RH/Gestor), mesma convenção `me` / `users/:userId` do resto do módulo.

  async getCareerHistory(userId: number) {
    const [positionHistory, orgChanges, plans, applications, certificates] = await Promise.all([
      this.prisma.read.userCareer.findMany({
        where: { userId },
        include: { position: { select: { id: true, title: true } } },
        orderBy: { startedAt: 'desc' },
      }),
      this.prisma.read.orgChangeLog.findMany({
        where: { userId },
        include: {
          fromDepartment: { select: { id: true, name: true } },
          toDepartment: { select: { id: true, name: true } },
          fromPosition: { select: { id: true, name: true } },
          toPosition: { select: { id: true, name: true } },
        },
        orderBy: { effectiveDate: 'desc' },
      }),
      this.prisma.read.userCareerPlan.findMany({
        // ARCHIVED = plano apagado (soft delete, ver CareerPlansService.remove).
        where: { userId, status: { not: CareerPlanStatus.ARCHIVED } },
        include: {
          currentRole: { select: { id: true, name: true } },
          targetRole: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.internalApplication.findMany({
        where: { userId },
        include: { vacancy: { select: { id: true, title: true, type: true } } },
        orderBy: { appliedAt: 'desc' },
      }),
      this.prisma.read.certificate.findMany({
        where: { userId },
        include: {
          course: { select: { id: true, title: true } },
          program: { select: { id: true, name: true } },
        },
        orderBy: { issuedAt: 'desc' },
        take: 20,
      }),
    ]);

    return { positionHistory, orgChanges, plans, applications, certificates };
  }
}
