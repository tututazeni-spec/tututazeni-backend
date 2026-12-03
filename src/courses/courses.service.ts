import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
  Logger,
  Optional,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Cron } from '@nestjs/schedule';
import { CacheService } from '../cache/cache.service';
import { assertLessonFileClean } from '../common/authz/lesson-files';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isExternalInstructor } from '../common/authz/external-scope';
import { cohortDays } from './cohort-days';
import { CertificatesService } from '../certificates/certificates.service';
import { CourseCompletionService } from '../course-completion/course-completion.service';
import { calculatePagination, buildPaginatedResponse } from '../common/helpers/pagination.helper';
import { createNotificationSafe, notifyUsersSafe } from '../common/helpers/notification.helper';
import {
  CreateCourseDto,
  UpdateCourseDto,
  CourseFilterDto,
  CreateCourseModuleDto,
  UpdateCourseModuleDto,
  CreateLessonDto,
  UpdateLessonDto,
  MarkLessonCompleteDto,
  EnrollDto,
  AssignCourseDto,
  CreateQuizDto,
  UpdateQuizDto,
  SubmitQuizDto,
  CourseFeedbackDto,
  AssignmentTarget,
  CreateLessonActivityDto,
  UpdateLessonActivityDto,
  CreateLessonResourceDto,
  UpdateLessonResourceDto,
  CreateCourseAudienceGroupDto,
  UpdateCourseAudienceGroupDto,
  CreateCourseCohortDto,
  UpdateCourseCohortDto,
  AddCohortParticipantsDto,
  MarkCohortAttendanceDto,
  CreateCourseCategoryDto,
  UpdateCourseCategoryDto,
} from './courses.dto';
import { CurrentUserData } from '../common/types/current-user';

const COURSE_BASE_INCLUDE = {
  _count: { select: { enrollments: true, feedbacks: true, modules: true } },
  competencies: { include: { competency: true } },
  primaryInstructor: { select: { id: true, fullName: true, avatarUrl: true } },
} as const;

const COURSE_DETAIL_INCLUDE = {
  ...COURSE_BASE_INCLUDE,
  requiredCourse: { select: { id: true, title: true } },
  instructors: { include: { user: { select: { id: true, fullName: true, avatarUrl: true } } } },
  audienceGroups: true,
  modules: {
    orderBy: { seq: 'asc' as const },
    include: {
      lessons: { orderBy: { seq: 'asc' as const }, include: { activities: true, resources: true } },
      competencies: { include: { competency: true } },
      materials: true,
      assessments: { select: { id: true, title: true, status: true } },
    },
  },
  feedbacks: {
    include: { user: { select: { id: true, fullName: true } } },
    orderBy: { createdAt: 'desc' as const },
    take: 10,
  },
  department: { select: { id: true, name: true, code: true } },
} as const;

// ── Cache do catálogo (GET /courses) ──────────────────────────────────────────
// O catálogo não depende do utilizador (só dos filtros), mas custa 6 queries por pedido e, no
// perfil de carga, o pipeline do Prisma é a maior fatia do CPU da thread principal.
// - Chave = versão do catálogo + hash dos filtros. Cada mutação de curso muda a versão, o que
//   invalida de uma vez todas as variantes (o CacheService não apaga por padrão).
// - TTL curto: cursos alterados fora deste service (ex.: matrículas, que mexem em
//   `_count.enrollments` e no progresso médio) ficam desactualizados no máximo este tempo.
// - Pesquisa livre (search/unit) não é cacheada: cardinalidade ilimitada.
// - Com RLS_ENABLED o resultado varia por utilizador (User/Enrollment têm políticas por dono):
//   uma cache partilhada misturaria vistas, por isso fica desligada.
const CATALOG_CACHE_TTL_SECONDS = 30;
const CATALOG_VERSION_KEY = 'courses:catalog:version';
const CATALOG_VERSION_TTL_SECONDS = 24 * 60 * 60;

function isCatalogCacheable(filters: CourseFilterDto): boolean {
  return !filters.search && !filters.unit && process.env.RLS_ENABLED !== 'true';
}

function catalogCacheKey(version: number, filters: CourseFilterDto): string {
  // Todos os filtros definidos, por ordem de nome: um filtro novo no DTO entra na chave sozinho.
  const entries = Object.entries(filters)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  const digest = createHash('sha1').update(JSON.stringify(entries)).digest('hex');
  return `courses:catalog:${version}:${digest}`;
}

function toDateOrNull(value?: string | null) {
  return value ? new Date(value) : value === null ? null : undefined;
}

// NOTA — dois sistemas paralelos de Módulos/Lições (ver docs/06-modulo-courses.md):
// Este service e `course-modules/course-modules.service.ts` expõem CRUD distinto
// (rotas `/courses/:id/modules|/courses/modules/:id/lessons` aqui vs. `/modules`,
// `/lessons` no outro) sobre os MESMOS modelos Prisma (CourseModule/Lesson) — sem
// divergência de dados, mas com histórico duplicado por terem sido escritos sem
// consciência um do outro (PR #296 não sabia que `/modules`/`/lessons` já existiam).
// Este service tem os campos mais completos do doc (code, status, live*,
// competências, activities, resources); o outro tem a lógica de acesso mais madura
// (drip/sequencial/analytics/clone/TTS). Frontend: ModuleModal/ModulosView (Gestão)
// usam este; ModuleBuilder/ProgressModal (/courses/[id]/learn) usam o outro.
// O único ponto onde a duplicação era um bug real de segurança — conclusão de
// aula a ignorar pré-requisitos de módulo via esta rota — foi corrigido
// centralizando o gate de acesso em CourseCompletionService.markLessonComplete,
// chamado por ambos. Não fundido fisicamente por agora (risco/custo de reescrever
// duas UIs admin distintas); mesmo padrão de "documentar em vez de fundir" já
// usado no repo para os dois AuditService (ver CLAUDE.md).
/** Dias que um curso eliminado fica na reciclagem antes de ser apagado. */
const RECYCLE_DAYS = 30;

@Injectable()
export class CoursesService {
  private readonly logger = new Logger(CoursesService.name);

  constructor(
    private prisma: PrismaService,
    private readonly courseCompletion: CourseCompletionService,
    private readonly certificates: CertificatesService,
    // Opcional: specs e módulos sem CacheModule continuam a montar o serviço (sempre à BD).
    @Optional() private readonly cache?: CacheService,
  ) {}

  // ─── Catálogo ─────────────────────────────────────────────────────────────

  /**
   * Catálogo do instrutor externo: só os cursos onde é instrutor (principal ou co-instrutor),
   * em qualquer estado (inclui rascunhos que está a escrever). Nunca vai à cache partilhada.
   */
  async findAllForExternal(userId: number, filters: CourseFilterDto) {
    return this.loadCatalog(filters, {
      OR: [{ primaryInstructorId: userId }, { instructors: { some: { userId } } }],
    });
  }

  async findAll(filters: CourseFilterDto) {
    const cache = this.cache;
    if (!cache || !isCatalogCacheable(filters)) return this.loadCatalog(filters);
    const version = (await cache.get<number>(CATALOG_VERSION_KEY)) ?? 0;
    return cache.getOrSet(catalogCacheKey(version, filters), CATALOG_CACHE_TTL_SECONDS, () =>
      this.loadCatalog(filters),
    );
  }

  /** Muda a versão do catálogo: chamar depois de cada escrita que altere o que GET /courses mostra. */
  private async invalidateCatalog(): Promise<void> {
    await this.cache?.set(CATALOG_VERSION_KEY, Date.now(), CATALOG_VERSION_TTL_SECONDS);
  }

  private async loadCatalog(filters: CourseFilterDto, scope?: Prisma.CourseWhereInput) {
    const {
      page = 1,
      limit = 20,
      search,
      category,
      level,
      status,
      mandatory,
      departmentId,
      type,
      modality,
      unit,
    } = filters;
    const { skip, take } = calculatePagination(page, limit);

    const where: Prisma.CourseWhereInput = { deletedAt: null };
    // O âmbito entra em AND para não colidir com o OR da pesquisa livre.
    if (scope) where.AND = [scope];
    if (status) where.status = status;
    if (category) where.category = category;
    if (level) where.level = level;
    if (mandatory !== undefined) where.mandatory = mandatory;
    if (departmentId) where.departmentId = departmentId;
    if (type) where.type = type;
    if (modality) where.modality = modality;
    if (unit) where.unit = { contains: unit, mode: 'insensitive' };
    if (search) {
      where.OR = [
        { title: { contains: search, mode: 'insensitive' } },
        { shortDescription: { contains: search, mode: 'insensitive' } },
        { tags: { has: search } },
        { internalCode: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.read.course.findMany({
        where,
        skip,
        take,
        include: COURSE_BASE_INCLUDE,
        // A imagem original pesa até ~2 MB: só o detalhe (findOne) a devolve.
        omit: { thumbnailOriginalUrl: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.course.count({ where }),
    ]);

    // "Progresso médio" (docs/modulo_courses.md secção 2, coluna da tabela
    // Cursos) — average de Enrollment.progress agrupado por curso, só para
    // os cursos desta página (evita groupBy sobre a tabela toda).
    const courseIds = data.map(c => c.id);
    const avgProgressByCourseFn =
      courseIds.length > 0
        ? this.prisma.read.enrollment.groupBy({
            by: ['courseId'],
            where: { courseId: { in: courseIds } },
            _avg: { progress: true },
          })
        : Promise.resolve([] as { courseId: number; _avg: { progress: number | null } }[]);
    const avgProgressGroups = await avgProgressByCourseFn;
    const avgProgressByCourse: Record<number, number> = {};
    for (const g of avgProgressGroups) {
      avgProgressByCourse[g.courseId] = Math.round(g._avg.progress ?? 0);
    }

    const enriched = data.map(c => ({
      ...c,
      avgProgress: avgProgressByCourse[c.id] ?? 0,
    }));

    return buildPaginatedResponse(enriched, total, page, limit);
  }

  async findOne(id: number) {
    const course = await this.prisma.read.course.findUnique({
      where: { id },
      include: COURSE_DETAIL_INCLUDE,
    });
    if (!course || course.deletedAt) throw new NotFoundException('Curso não encontrado');

    // docs/06-modulo-courses.md secções 11-12 — "Cursos relacionados" e
    // "Este curso faz parte de: Percurso X". Sem isto o resto da página de
    // detalhe (secções 1-10) já tinha os dados via COURSE_DETAIL_INCLUDE mas
    // não era renderizado; estas duas secções não tinham sequer os dados.
    const competencyIds = course.competencies.map(c => c.competencyId);
    const relatedWhere: Prisma.CourseWhereInput[] = [];
    if (course.category) relatedWhere.push({ category: course.category });
    if (competencyIds.length > 0) {
      relatedWhere.push({ competencies: { some: { competencyId: { in: competencyIds } } } });
    }
    const [relatedCourses, pathLinks] = await Promise.all([
      relatedWhere.length > 0
        ? this.prisma.read.course.findMany({
            where: { id: { not: id }, status: 'PUBLISHED', deletedAt: null, OR: relatedWhere },
            take: 6,
            select: {
              id: true,
              title: true,
              thumbnailUrl: true,
              category: true,
              level: true,
              workloadHours: true,
            },
          })
        : Promise.resolve([]),
      this.prisma.read.learningPathCourse.findMany({
        where: { courseId: id },
        select: { learningPath: { select: { id: true, title: true } } },
      }),
    ]);

    return {
      ...course,
      relatedCourses,
      learningPaths: pathLinks.map(l => l.learningPath),
    };
  }

  async getCategories() {
    const cats = await this.prisma.read.course.groupBy({
      by: ['category'],
      where: { category: { not: null }, status: 'PUBLISHED', deletedAt: null },
      _count: { id: true },
    });
    return cats.map(c => ({ category: c.category, count: c._count.id })).filter(c => c.category);
  }

  // ─── CRUD Curso ───────────────────────────────────────────────────────────

  async create(dto: CreateCourseDto) {
    if (dto.internalCode) {
      // Guard de unicidade antes da escrita: força primary.
      const exists = await this.prisma.course.findFirst({
        where: { internalCode: dto.internalCode },
      });
      if (exists) throw new ConflictException(`Código interno ${dto.internalCode} já existe`);
    }

    const course = await this.prisma.course.create({
      data: {
        ...dto,
        tags: dto.tags ?? [],
        targetAudience: dto.targetAudience ?? [],
        learningObjectives: dto.learningObjectives ?? [],
        status: dto.status ?? 'DRAFT',
        language: dto.language ?? 'pt',
        startDate: toDateOrNull(dto.startDate),
        endDate: toDateOrNull(dto.endDate),
      },
    });

    await this.prisma.courseAnalytics.create({
      data: { courseId: course.id, totalEnrollments: 0, totalCompleted: 0, avgRating: 0 },
    });

    await this.invalidateCatalog();
    return course;
  }

  async update(id: number, dto: UpdateCourseDto) {
    await this.findOne(id);
    const updated = await this.prisma.course.update({
      where: { id },
      data: {
        ...dto,
        startDate: toDateOrNull(dto.startDate),
        endDate: toDateOrNull(dto.endDate),
      },
    });
    await this.invalidateCatalog();
    return updated;
  }

  /**
   * Inscrição automática dos membros dos grupos de audiência num curso
   * publicado: quem foi adicionado a um grupo fica matriculado sem pedir
   * (sem passar pela aprovação — foi a gestão que o escolheu). Idempotente:
   * quem já tem matrícula é ignorado. Só inscreve colaboradores activos.
   */
  async enrollAudienceMembers(
    courseId: number,
    opts: { groupId?: number; notify?: boolean } = {},
  ): Promise<number> {
    const course = await this.prisma.read.course.findUnique({
      where: { id: courseId },
      select: { id: true, title: true, status: true, mandatory: true },
    });
    if (!course || course.status !== 'PUBLISHED') return 0;
    const groups = await this.prisma.read.courseAudienceGroup.findMany({
      where: { courseId, ...(opts.groupId ? { id: opts.groupId } : {}) },
      select: { userIds: true },
    });
    const wanted = [...new Set(groups.flatMap(g => g.userIds))];
    if (wanted.length === 0) return 0;
    const [active, existing] = await Promise.all([
      this.prisma.read.user.findMany({
        where: { id: { in: wanted }, accountStatus: 'ACTIVE' },
        select: { id: true },
      }),
      this.prisma.enrollment.findMany({
        where: { courseId, userId: { in: wanted } },
        select: { userId: true },
      }),
    ]);
    const have = new Set(existing.map(e => e.userId));
    const toCreate = active.map(u => u.id).filter(id => !have.has(id));
    if (toCreate.length === 0) return 0;
    const created = await this.prisma.enrollment.createMany({
      data: toCreate.map(userId => ({
        courseId,
        userId,
        status: 'NOT_STARTED' as const,
        mandatory: course.mandatory ?? false,
      })),
      skipDuplicates: true,
    });
    if (created.count > 0) {
      await this.prisma.courseAnalytics.updateMany({
        where: { courseId },
        data: { totalEnrollments: { increment: created.count } },
      });
      if (opts.notify !== false) {
        await notifyUsersSafe(this.prisma, this.logger, {
          userIds: toCreate,
          type: 'COURSE_ENROLLED',
          title: 'Nova inscrição',
          message: `Foi inscrito no curso "${course.title}"`,
          category: 'LMS',
          actionUrl: `/courses/${courseId}/learn`,
          metadata: { courseId },
        });
      }
    }
    return created.count;
  }

  private async enrollAudienceSafely(
    courseId: number,
    opts?: { groupId?: number; notify?: boolean },
  ) {
    try {
      await this.enrollAudienceMembers(courseId, opts);
    } catch (e: unknown) {
      this.logger.warn(
        `Inscrição automática do curso ${courseId} falhou: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  async publish(id: number) {
    const course = await this.findOne(id);
    if (course._count.modules === 0) {
      throw new BadRequestException('Curso sem módulos não pode ser publicado');
    }
    // `_count.modules` inclui rascunhos: um curso só com módulos DRAFT ficava
    // PUBLISHED mas o aluno via "Módulo não publicado" em todas as aulas.
    const publishedModules = await this.prisma.courseModule.count({
      where: { courseId: id, status: 'PUBLISHED' },
    });
    if (publishedModules === 0) {
      throw new BadRequestException('Publique pelo menos um módulo antes de publicar o curso');
    }
    const published = await this.prisma.course.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.invalidateCatalog();
    // Membros dos grupos de audiência ficam matriculados já na publicação (o aviso de publicação cobre-os).
    await this.enrollAudienceSafely(id, { notify: false });
    await this.notifyCoursePublished(id, published.title);
    return published;
  }

  /** Avisa os matriculados (inscrições não canceladas) de que o curso foi publicado. */
  private async notifyCoursePublished(courseId: number, title: string) {
    try {
      const enrollments = await this.prisma.read.enrollment.findMany({
        where: { courseId, status: { notIn: ['CANCELLED', 'PENDING_APPROVAL'] } },
        select: { userId: true },
      });
      await notifyUsersSafe(this.prisma, this.logger, {
        userIds: enrollments.map(e => e.userId),
        type: 'COURSE_PUBLISHED',
        title: 'Curso publicado',
        message: `O curso "${title}" foi publicado e já podes começar.`,
        category: 'LMS',
        actionUrl: `/courses/${courseId}/learn`,
        metadata: { courseId },
      });
    } catch (e: unknown) {
      this.logger.warn(
        `Falha ao notificar matriculados do curso ${courseId} publicado: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  async archive(id: number) {
    await this.findOne(id);
    const archived = await this.prisma.course.update({
      where: { id },
      data: { status: 'ARCHIVED' },
    });
    await this.invalidateCatalog();
    return archived;
  }

  async duplicate(id: number) {
    const original = await this.findOne(id);
    // Whitelist explícito dos campos escalares do Course a copiar — nunca
    // espalhar `original` directamente: `findOne()` inclui relações
    // (department, competencies, primaryInstructor, requiredCourse,
    // instructors, audienceGroups, modules, feedbacks, _count) que não são
    // argumentos válidos de `course.create({ data })` e rebentam em runtime
    // real (mascarado pelos testes unitários, que mockam o Prisma). Ver
    // histórico desta função.
    const copy = await this.prisma.course.create({
      data: {
        title: `${original.title} (cópia)`,
        shortDescription: original.shortDescription,
        description: original.description,
        category: original.category,
        knowledgeArea: original.knowledgeArea,
        tags: original.tags,
        thumbnailUrl: original.thumbnailUrl,
        thumbnailOriginalUrl: original.thumbnailOriginalUrl,
        introVideoUrl: original.introVideoUrl,
        workloadHours: original.workloadHours,
        estimatedDurationDays: original.estimatedDurationDays,
        language: original.language,
        level: original.level,
        status: 'DRAFT',
        visibility: original.visibility,
        mandatory: original.mandatory,
        internalCode: original.internalCode ? `${original.internalCode}-COPY` : undefined,
        departmentId: original.departmentId,
        unit: original.unit,
        targetAudience: original.targetAudience,
        learningObjectives: original.learningObjectives,
        requiresApproval: original.requiresApproval,
        passingScore: original.passingScore,
        minCompletionPercent: original.minCompletionPercent,
        certificateEnabled: original.certificateEnabled,
        certificateCriteria: original.certificateCriteria,
        certificateValidityDays: original.certificateValidityDays,
        allowDownload: original.allowDownload,
        primaryInstructorId: original.primaryInstructorId,
        requiredCourseId: original.requiredCourseId,
      },
    });

    const moduleIdMap = new Map<number, number>();

    for (const mod of original.modules) {
      const newMod = await this.prisma.courseModule.create({
        data: {
          courseId: copy.id,
          code: mod.code,
          title: mod.title,
          description: mod.description,
          thumbnailUrl: mod.thumbnailUrl,
          learningObjectives: mod.learningObjectives,
          seq: mod.seq,
          status: 'PUBLISHED',
          type: mod.type,
          progressionType: mod.progressionType,
          completionRule: mod.completionRule,
          minCompletionPercent: mod.minCompletionPercent,
          minQuizScore: mod.minQuizScore,
          mandatory: mod.mandatory,
          allowSkip: mod.allowSkip,
          estimatedDurationMinutes: mod.estimatedDurationMinutes,
          dripDays: mod.dripDays,
        },
      });
      moduleIdMap.set(mod.id, newMod.id);

      for (const competency of mod.competencies ?? []) {
        await this.prisma.moduleCompetency.create({
          data: { moduleId: newMod.id, competencyId: competency.competencyId },
        });
      }

      for (const lesson of mod.lessons) {
        const newLesson = await this.prisma.lesson.create({
          data: {
            moduleId: newMod.id,
            code: lesson.code,
            title: lesson.title,
            description: lesson.description,
            learningObjectives: lesson.learningObjectives,
            type: lesson.type,
            contentUrl: lesson.contentUrl,
            textContent: lesson.textContent,
            captionsUrl: lesson.captionsUrl,
            transcript: lesson.transcript,
            seq: lesson.seq,
            durationMinutes: lesson.durationMinutes,
            isFree: lesson.isFree,
            mandatory: lesson.mandatory,
            allowDownload: lesson.allowDownload,
            minWatchSeconds: lesson.minWatchSeconds,
            allowSkip: lesson.allowSkip,
            autoComplete: lesson.autoComplete,
            requiresActivity: lesson.requiresActivity,
            requiresAssessment: lesson.requiresAssessment,
          },
        });

        for (const activity of lesson.activities ?? []) {
          await this.prisma.lessonActivity.create({
            data: {
              lessonId: newLesson.id,
              type: activity.type,
              title: activity.title,
              description: activity.description,
              contentUrl: activity.contentUrl,
              seq: activity.seq,
            },
          });
        }

        for (const resource of lesson.resources ?? []) {
          await this.prisma.lessonResource.create({
            data: {
              lessonId: newLesson.id,
              title: resource.title,
              url: resource.url,
              fileType: resource.fileType,
              fileSizeKb: resource.fileSizeKb,
            },
          });
        }
      }
    }

    // Pré-requisitos entre módulos apontam para IDs do curso original —
    // remapeia para os novos IDs da cópia (segunda passagem, já com o mapa completo).
    for (const mod of original.modules) {
      if (mod.requiredModuleId && moduleIdMap.has(mod.requiredModuleId)) {
        await this.prisma.courseModule.update({
          where: { id: moduleIdMap.get(mod.id) },
          data: { requiredModuleId: moduleIdMap.get(mod.requiredModuleId) },
        });
      }
    }

    await this.prisma.courseAnalytics.create({
      data: { courseId: copy.id, totalEnrollments: 0, totalCompleted: 0, avgRating: 0 },
    });

    await this.invalidateCatalog();
    return copy;
  }

  /** Eliminar = mover para a reciclagem (RECYCLE_DAYS dias, restaurável). */
  async remove(id: number, userId?: number) {
    const course = await this.findOne(id);
    if (course.status === 'PUBLISHED' && course._count.enrollments > 0) {
      throw new ForbiddenException(
        'Curso publicado com matrículas não pode ser eliminado. Archive-o primeiro.',
      );
    }
    await this.prisma.course.update({
      where: { id },
      data: { deletedAt: new Date(), deletedById: userId ?? null },
    });
    await this.invalidateCatalog();
    return { message: 'Curso movido para a reciclagem' };
  }

  async listDeleted() {
    const courses = await this.prisma.read.course.findMany({
      where: { deletedAt: { not: null } },
      orderBy: { deletedAt: 'desc' },
      select: {
        id: true,
        title: true,
        status: true,
        category: true,
        thumbnailUrl: true,
        deletedAt: true,
        deletedById: true,
        _count: { select: { modules: true, enrollments: true } },
      },
    });
    const now = Date.now();
    return courses.map(c => {
      const purgeAt = c.deletedAt.getTime() + RECYCLE_DAYS * 86_400_000;
      return {
        ...c,
        purgeAt: new Date(purgeAt),
        daysLeft: Math.max(0, Math.ceil((purgeAt - now) / 86_400_000)),
      };
    });
  }

  async restore(id: number) {
    const course = await this.prisma.course.findUnique({ where: { id } });
    if (!course || !course.deletedAt) {
      throw new NotFoundException('Curso não encontrado na reciclagem');
    }
    await this.prisma.course.update({
      where: { id },
      data: { deletedAt: null, deletedById: null },
    });
    await this.invalidateCatalog();
    return { message: 'Curso restaurado' };
  }

  /** Apaga em definitivo os cursos na reciclagem há mais de RECYCLE_DAYS dias. */
  @Cron('10 4 * * *')
  async purgeExpiredDeleted() {
    const cutoff = new Date(Date.now() - RECYCLE_DAYS * 86_400_000);
    const expired = await this.prisma.course.findMany({
      where: { deletedAt: { lt: cutoff } },
      select: { id: true },
    });
    let purged = 0;
    for (const { id } of expired) {
      try {
        await this.prisma.course.delete({ where: { id } });
        purged++;
      } catch (e: unknown) {
        // FK sem cascade (ex.: matrículas): fica na reciclagem e tenta-se amanhã.
        this.logger.warn({
          err: { message: e instanceof Error ? e.message : 'erro desconhecido' },
          msg: `Curso ${id} não pôde ser apagado em definitivo`,
        });
      }
    }
    return { purged };
  }

  // ─── Competências ─────────────────────────────────────────────────────────

  async addCompetency(courseId: number, competencyId: number) {
    await this.findOne(courseId);
    const linked = await this.prisma.courseCompetency.upsert({
      where: { courseId_competencyId: { courseId, competencyId } },
      create: { courseId, competencyId },
      update: {},
    });
    await this.invalidateCatalog();
    return linked;
  }

  async removeCompetency(courseId: number, competencyId: number) {
    const removed = await this.prisma.courseCompetency.deleteMany({
      where: { courseId, competencyId },
    });
    await this.invalidateCatalog();
    return removed;
  }

  // ─── Módulos ──────────────────────────────────────────────────────────────

  async createModule(courseId: number, dto: CreateCourseModuleDto) {
    await this.findOne(courseId);
    const { competencyIds, ...data } = dto;
    const mod = await this.prisma.courseModule.create({
      data: {
        courseId,
        ...data,
        status: data.status ?? 'PUBLISHED',
        availableFrom: toDateOrNull(dto.availableFrom),
      },
    });
    await this.syncModuleCompetencies(mod.id, competencyIds);
    await this.invalidateCatalog(); // _count.modules do catálogo
    return mod;
  }

  async updateModule(courseId: number, moduleId: number, dto: UpdateCourseModuleDto) {
    const mod = await this.prisma.courseModule.findFirst({ where: { id: moduleId, courseId } });
    if (!mod) throw new NotFoundException('Módulo não encontrado');
    const { competencyIds, ...data } = dto;
    const updated = await this.prisma.courseModule.update({
      where: { id: moduleId },
      data: { ...data, availableFrom: toDateOrNull(dto.availableFrom) },
    });
    await this.syncModuleCompetencies(moduleId, competencyIds);
    return updated;
  }

  private async syncModuleCompetencies(moduleId: number, competencyIds?: number[]) {
    if (competencyIds === undefined) return;
    await this.prisma.moduleCompetency.deleteMany({ where: { moduleId } });
    if (competencyIds.length === 0) return;
    await this.prisma.moduleCompetency.createMany({
      data: competencyIds.map(competencyId => ({ moduleId, competencyId })),
      skipDuplicates: true,
    });
  }

  async reorderModules(courseId: number, orderedIds: number[]) {
    // Cada módulo tem de ser deste curso: o guard valida o curso da rota, não os ids do corpo.
    const wanted = new Set(orderedIds);
    const own = await this.prisma.courseModule.count({
      where: { id: { in: [...wanted] }, courseId },
    });
    if (own !== wanted.size) {
      throw new BadRequestException('Há módulos que não pertencem a este curso');
    }
    await Promise.all(
      orderedIds.map((id, idx) =>
        this.prisma.courseModule.update({ where: { id }, data: { seq: idx } }),
      ),
    );
    return { message: 'Módulos reordenados' };
  }

  async removeModule(courseId: number, moduleId: number) {
    const mod = await this.prisma.courseModule.findFirst({ where: { id: moduleId, courseId } });
    if (!mod) throw new NotFoundException('Módulo não encontrado');

    // Lesson→CourseModule tem onDelete: Cascade, mas Quiz→Lesson não — sem
    // isto, eliminar um módulo com uma aula com quiz rebentava com 500
    // (mesma FK RESTRICT não tratada de removeLesson, aqui atingida via
    // cascata). Mesma regra: bloquear se há tentativas reais, senão eliminar
    // os quizzes das aulas do módulo antes do módulo.
    const quizzes = await this.prisma.quiz.findMany({
      where: { lesson: { moduleId } },
      include: { _count: { select: { attempts: true } } },
    });
    const withAttempts = quizzes.filter(q => q._count.attempts > 0);
    if (withAttempts.length > 0) {
      throw new ForbiddenException(
        `${withAttempts.length} aula(s) deste módulo têm quiz com tentativas de alunos. Não pode ser eliminado.`,
      );
    }
    if (quizzes.length > 0) {
      await this.prisma.quizQuestion.deleteMany({
        where: { quizId: { in: quizzes.map(q => q.id) } },
      });
      await this.prisma.quiz.deleteMany({ where: { id: { in: quizzes.map(q => q.id) } } });
    }

    const deleted = await this.prisma.courseModule.delete({ where: { id: moduleId } });
    await this.invalidateCatalog(); // _count.modules do catálogo
    return deleted;
  }

  // ─── Aulas ────────────────────────────────────────────────────────────────

  async createLesson(moduleId: number, dto: CreateLessonDto) {
    const mod = await this.prisma.courseModule.findUnique({ where: { id: moduleId } });
    if (!mod) throw new NotFoundException('Módulo não encontrado');
    await assertLessonFileClean(dto.type, dto.contentUrl);
    return this.prisma.lesson.create({
      data: {
        moduleId,
        ...dto,
        availableFrom: toDateOrNull(dto.availableFrom),
        availableUntil: toDateOrNull(dto.availableUntil),
        liveDate: toDateOrNull(dto.liveDate),
      },
    });
  }

  async updateLesson(lessonId: number, dto: UpdateLessonDto) {
    const lesson = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Aula não encontrada');
    await assertLessonFileClean(dto.type ?? lesson.type, dto.contentUrl);
    return this.prisma.lesson.update({
      where: { id: lessonId },
      data: {
        ...dto,
        availableFrom: toDateOrNull(dto.availableFrom),
        availableUntil: toDateOrNull(dto.availableUntil),
        liveDate: toDateOrNull(dto.liveDate),
      },
    });
  }

  // ─── Actividades da lição ─────────────────────────────────────────────────

  async createLessonActivity(lessonId: number, dto: CreateLessonActivityDto) {
    const lesson = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Aula não encontrada');
    return this.prisma.lessonActivity.create({ data: { lessonId, ...dto } });
  }

  async updateLessonActivity(activityId: number, dto: UpdateLessonActivityDto) {
    const activity = await this.prisma.lessonActivity.findUnique({ where: { id: activityId } });
    if (!activity) throw new NotFoundException('Actividade não encontrada');
    return this.prisma.lessonActivity.update({ where: { id: activityId }, data: dto });
  }

  async removeLessonActivity(activityId: number) {
    const activity = await this.prisma.lessonActivity.findUnique({ where: { id: activityId } });
    if (!activity) throw new NotFoundException('Actividade não encontrada');
    return this.prisma.lessonActivity.delete({ where: { id: activityId } });
  }

  // ─── Recursos da lição ────────────────────────────────────────────────────

  async createLessonResource(lessonId: number, dto: CreateLessonResourceDto) {
    const lesson = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Aula não encontrada');
    return this.prisma.lessonResource.create({ data: { lessonId, ...dto } });
  }

  async updateLessonResource(resourceId: number, dto: UpdateLessonResourceDto) {
    const resource = await this.prisma.lessonResource.findUnique({ where: { id: resourceId } });
    if (!resource) throw new NotFoundException('Recurso não encontrado');
    return this.prisma.lessonResource.update({ where: { id: resourceId }, data: dto });
  }

  async removeLessonResource(resourceId: number) {
    const resource = await this.prisma.lessonResource.findUnique({ where: { id: resourceId } });
    if (!resource) throw new NotFoundException('Recurso não encontrado');
    return this.prisma.lessonResource.delete({ where: { id: resourceId } });
  }

  // ─── Instrutores ──────────────────────────────────────────────────────────

  async addInstructor(courseId: number, userId: number) {
    await this.findOne(courseId);
    return this.prisma.courseInstructor.upsert({
      where: { courseId_userId: { courseId, userId } },
      create: { courseId, userId },
      update: {},
    });
  }

  async removeInstructor(courseId: number, userId: number) {
    return this.prisma.courseInstructor.deleteMany({ where: { courseId, userId } });
  }

  // ─── Grupos de audiência ──────────────────────────────────────────────────

  async createAudienceGroup(courseId: number, dto: CreateCourseAudienceGroupDto) {
    await this.findOne(courseId);
    const group = await this.prisma.courseAudienceGroup.create({
      data: { courseId, name: dto.name, userIds: dto.userIds ?? [] },
    });
    await this.enrollAudienceSafely(courseId, { groupId: group.id });
    return group;
  }

  async updateAudienceGroup(groupId: number, dto: UpdateCourseAudienceGroupDto) {
    const group = await this.prisma.courseAudienceGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Grupo não encontrado');
    const updated = await this.prisma.courseAudienceGroup.update({
      where: { id: groupId },
      data: dto,
    });
    await this.enrollAudienceSafely(group.courseId, { groupId });
    return updated;
  }

  async removeAudienceGroup(groupId: number) {
    const group = await this.prisma.courseAudienceGroup.findUnique({ where: { id: groupId } });
    if (!group) throw new NotFoundException('Grupo não encontrado');
    return this.prisma.courseAudienceGroup.delete({ where: { id: groupId } });
  }

  // ─── Competências do módulo ──────────────────────────────────────────────

  async addModuleCompetency(moduleId: number, competencyId: number) {
    const mod = await this.prisma.courseModule.findUnique({ where: { id: moduleId } });
    if (!mod) throw new NotFoundException('Módulo não encontrado');
    return this.prisma.moduleCompetency.upsert({
      where: { moduleId_competencyId: { moduleId, competencyId } },
      create: { moduleId, competencyId },
      update: {},
    });
  }

  async removeModuleCompetency(moduleId: number, competencyId: number) {
    return this.prisma.moduleCompetency.deleteMany({ where: { moduleId, competencyId } });
  }

  async reorderLessons(moduleId: number, orderedIds: number[]) {
    // Cada aula tem de ser deste módulo: o guard valida o módulo da rota, não os ids do corpo.
    const wanted = new Set(orderedIds);
    const own = await this.prisma.lesson.count({ where: { id: { in: [...wanted] }, moduleId } });
    if (own !== wanted.size) {
      throw new BadRequestException('Há aulas que não pertencem a este módulo');
    }
    await Promise.all(
      orderedIds.map((id, idx) => this.prisma.lesson.update({ where: { id }, data: { seq: idx } })),
    );
    return { message: 'Aulas reordenadas' };
  }

  async removeLesson(lessonId: number) {
    const lesson = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Aula não encontrada');

    // Quiz.lessonId e QuizAttempt.quizId não têm onDelete: Cascade (RESTRICT
    // por omissão) — sem isto, eliminar uma aula com quiz rebentava com 500
    // (violação de FK não tratada) em vez de um erro claro. Bloquear se há
    // tentativas reais de alunos (dados que não devem desaparecer em
    // silêncio); sem tentativas, o quiz é só configuração e pode ser
    // eliminado em cascata com a aula.
    const quiz = await this.prisma.quiz.findUnique({
      where: { lessonId },
      include: { _count: { select: { attempts: true } } },
    });
    if (quiz) {
      if (quiz._count.attempts > 0) {
        throw new ForbiddenException(
          `Esta aula tem um quiz com ${quiz._count.attempts} tentativa(s) de alunos. Não pode ser eliminada.`,
        );
      }
      await this.prisma.quizQuestion.deleteMany({ where: { quizId: quiz.id } });
      await this.prisma.quiz.delete({ where: { id: quiz.id } });
    }

    return this.prisma.lesson.delete({ where: { id: lessonId } });
  }

  // ─── Matrículas ───────────────────────────────────────────────────────────

  async enroll(courseId: number, userId: number, dto: EnrollDto) {
    const course = await this.findOne(courseId);
    if (course.status !== 'PUBLISHED') {
      throw new BadRequestException('Apenas cursos publicados aceitam matrículas');
    }

    // Guard de matrícula duplicada antes da escrita: força primary.
    const existing = await this.prisma.enrollment.findFirst({ where: { courseId, userId } });
    if (existing && existing.status !== 'EXPIRED') {
      throw new ConflictException('Utilizador já matriculado neste curso');
    }

    const pending = course.requiresApproval === true;

    const enrollment = await this.prisma.enrollment.create({
      data: {
        courseId,
        userId,
        status: pending ? 'PENDING_APPROVAL' : 'NOT_STARTED',
        mandatory: dto.mandatory ?? course.mandatory ?? false,
        deadline: dto.deadline ? new Date(dto.deadline) : null,
      },
    });

    if (!pending) {
      await this.prisma.courseAnalytics.updateMany({
        where: { courseId },
        data: { totalEnrollments: { increment: 1 } },
      });
    }

    if (pending) {
      // Curso exige aprovação — notifica o instrutor principal (ou, na
      // ausência, um utilizador RH) em vez do próprio requerente. Mesmo
      // padrão de notificação single-target usado noutros módulos (ver
      // leave-management.service.ts / work-declarations.service.ts).
      const approver =
        course.primaryInstructorId ??
        (await this.prisma.read.user.findFirst({ where: { role: { code: 'RH' } } }))?.id;
      if (approver) {
        await createNotificationSafe(this.prisma, this.logger, {
          userId: approver,
          type: 'COURSE_ENROLLMENT_REQUESTED',
          message: `Novo pedido de inscrição em "${course.title}" aguarda aprovação`,
        });
      }
    } else {
      await createNotificationSafe(this.prisma, this.logger, {
        userId,
        type: 'COURSE_ENROLLED',
        message: `Está matriculado no curso "${course.title}"`,
      });
    }

    return enrollment;
  }

  async listPendingEnrollments(courseId: number) {
    return this.prisma.read.enrollment.findMany({
      where: { courseId, status: 'PENDING_APPROVAL' },
      include: { user: { select: { id: true, fullName: true, avatarUrl: true } } },
      orderBy: { enrolledAt: 'asc' },
      take: 500, // tecto de segurança: um curso com milhares de pedidos pendentes não rebenta a resposta
    });
  }

  async approveEnrollment(enrollmentId: number) {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { id: enrollmentId } });
    if (!enrollment) throw new NotFoundException('Matrícula não encontrada');
    if (enrollment.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Esta matrícula não está pendente de aprovação');
    }
    const updated = await this.prisma.enrollment.update({
      where: { id: enrollmentId },
      data: { status: 'NOT_STARTED' },
    });
    await this.prisma.courseAnalytics.updateMany({
      where: { courseId: enrollment.courseId },
      data: { totalEnrollments: { increment: 1 } },
    });
    const course = await this.prisma.read.course.findUnique({ where: { id: enrollment.courseId } });
    await createNotificationSafe(this.prisma, this.logger, {
      userId: enrollment.userId,
      type: 'COURSE_ENROLLED',
      message: `A sua inscrição em "${course?.title ?? 'curso'}" foi aprovada`,
    });
    return updated;
  }

  async rejectEnrollment(enrollmentId: number, reason?: string) {
    const enrollment = await this.prisma.enrollment.findUnique({ where: { id: enrollmentId } });
    if (!enrollment) throw new NotFoundException('Matrícula não encontrada');
    if (enrollment.status !== 'PENDING_APPROVAL') {
      throw new BadRequestException('Esta matrícula não está pendente de aprovação');
    }
    const updated = await this.prisma.enrollment.update({
      where: { id: enrollmentId },
      data: { status: 'CANCELLED', cancelReason: reason ?? 'Pedido de inscrição rejeitado' },
    });
    const course = await this.prisma.read.course.findUnique({ where: { id: enrollment.courseId } });
    await createNotificationSafe(this.prisma, this.logger, {
      userId: enrollment.userId,
      type: 'COURSE_ENROLLMENT_REJECTED',
      message: `A sua inscrição em "${course?.title ?? 'curso'}" foi rejeitada`,
    });
    return updated;
  }

  async assignCourse(courseId: number, dto: AssignCourseDto, assignedById: number) {
    const course = await this.findOne(courseId);
    if (course.status !== 'PUBLISHED') {
      throw new BadRequestException('Apenas cursos publicados podem ser atribuídos');
    }

    let userIds: number[] = [];

    if (dto.targetType === AssignmentTarget.USER) {
      userIds = [dto.targetId];
    } else if (dto.targetType === AssignmentTarget.DEPARTMENT) {
      const users = await this.prisma.read.user.findMany({
        where: { departmentId: dto.targetId, active: true },
        select: { id: true },
      });
      userIds = users.map(u => u.id);
    } else if (dto.targetType === AssignmentTarget.POSITION) {
      const users = await this.prisma.read.user.findMany({
        where: { positionId: dto.targetId, active: true },
        select: { id: true },
      });
      userIds = users.map(u => u.id);
    }

    const results = { enrolled: 0, skipped: 0, total: userIds.length };

    for (const userId of userIds) {
      // Guard de duplicado antes de criar matrícula: força primary.
      const exists = await this.prisma.enrollment.findFirst({
        where: { courseId, userId, status: { not: 'EXPIRED' } },
      });
      if (exists) {
        results.skipped++;
        continue;
      }

      await this.prisma.enrollment.create({
        data: {
          courseId,
          userId,
          mandatory: dto.mandatory ?? false,
          deadline: dto.deadline ? new Date(dto.deadline) : null,
          status: 'NOT_STARTED',
          assignedById,
        },
      });

      await createNotificationSafe(this.prisma, this.logger, {
        userId,
        type: 'COURSE_ASSIGNED',
        message: `O curso "${course.title}" foi atribuído a si`,
      });

      results.enrolled++;
    }

    await this.prisma.courseAnalytics.updateMany({
      where: { courseId },
      data: { totalEnrollments: { increment: results.enrolled } },
    });

    return results;
  }

  async getMyEnrollments(userId: number) {
    return this.prisma.read.enrollment.findMany({
      where: { userId, course: { deletedAt: null } },
      include: {
        course: {
          select: {
            id: true,
            title: true,
            thumbnailUrl: true,
            category: true,
            level: true,
            workloadHours: true,
            status: true,
            modality: true,
            department: { select: { id: true, name: true } },
            _count: { select: { modules: true, enrollments: true } },
          },
        },
      },
      orderBy: { enrolledAt: 'desc' },
    });
  }

  // ─── Progresso ────────────────────────────────────────────────────────────

  async markLessonComplete(lessonId: number, userId: number, dto: MarkLessonCompleteDto) {
    return this.courseCompletion.markLessonComplete(userId, lessonId, {
      watchedSeconds: dto.watchedSeconds,
      resumePosition: dto.resumePosition,
    });
  }

  async getCourseProgress(courseId: number, userId: number) {
    const found = await this.prisma.read.enrollment.findFirst({
      where: { userId, courseId },
      include: {
        // Reciclagem: o certificado mais recente da matrícula é o que se mostra.
        certificates: {
          select: { id: true, code: true, issuedAt: true, fileUrl: true },
          orderBy: { issuedAt: 'desc' },
          take: 1,
        },
      },
    });
    if (!found) return null;
    const { certificates, ...rest } = found;
    const enrollment = { ...rest, certificate: certificates[0] ?? null };

    const courseProgress = await this.courseCompletion.getCourseProgressNumbers(courseId, userId);
    const moduleProgress = await this.prisma.read.courseModule.findMany({
      where: { courseId },
      orderBy: { seq: 'asc' },
      include: { lessons: { include: { progress: { where: { userId } } } } },
    });

    return {
      enrollment,
      courseProgress,
      modules: moduleProgress.map(mod => ({
        id: mod.id,
        title: mod.title,
        seq: mod.seq,
        lessons: mod.lessons.map(l => ({
          id: l.id,
          title: l.title,
          type: l.type,
          seq: l.seq,
          completed: l.progress[0]?.completed ?? false,
          resumePosition: l.progress[0]?.resumePosition ?? 0,
        })),
        completedCount: mod.lessons.filter(l => l.progress[0]?.completed).length,
        totalCount: mod.lessons.length,
      })),
    };
  }

  // ─── Certificados ─────────────────────────────────────────────────────────

  // Delegado no módulo de certificados (fonte única de verdade).
  async getMyCertificates(userId: number) {
    return this.certificates.listMine(userId);
  }

  async verifyCertificate(validationCode: string) {
    return this.certificates.verifyPublic(validationCode);
  }

  // ─── Quiz ─────────────────────────────────────────────────────────────────

  async createQuiz(lessonId: number, dto: CreateQuizDto) {
    const lesson = await this.prisma.lesson.findUnique({ where: { id: lessonId } });
    if (!lesson) throw new NotFoundException('Aula não encontrada');

    const quiz = await this.prisma.quiz.create({
      data: {
        lessonId,
        title: dto.title,
        passingScore: dto.passingScore ?? 70,
        maxAttempts: dto.maxAttempts ?? 0,
        timeLimitMinutes: dto.timeLimitMinutes,
        shuffleQuestions: dto.shuffleQuestions ?? false,
        shuffleAnswers: dto.shuffleAnswers ?? false,
        showCorrectAnswers: dto.showCorrectAnswers ?? true,
        autoFeedback: dto.autoFeedback ?? true,
      },
    });

    await this.prisma.quizQuestion.createMany({
      data: dto.questions.map((q, idx) => ({
        quizId: quiz.id,
        question: q.question,
        type: q.type,
        options: q.options ? JSON.stringify(q.options) : null,
        correctAnswer: q.correctAnswer,
        points: q.points ?? 1,
        seq: idx,
      })),
    });

    // Read-after-write: re-lê o quiz acabado de criar — força primary para não devolver vazio.
    return this.prisma.quiz.findUnique({
      where: { id: quiz.id },
      include: { questions: { orderBy: { seq: 'asc' } } },
    });
  }

  async updateQuiz(quizId: number, dto: UpdateQuizDto) {
    const quiz = await this.prisma.quiz.findUnique({ where: { id: quizId } });
    if (!quiz) throw new NotFoundException('Quiz não encontrado');
    const { questions, ...settings } = dto;

    await this.prisma.quiz.update({ where: { id: quizId }, data: settings });

    // Antes desta correcção, `questions` era destruturado só para o
    // descartar — o admin conseguia enviar perguntas editadas e a resposta
    // 200 sugeria sucesso, mas nada mudava na BD (bug real: perda silenciosa
    // de dados, mesma classe de problema já documentada no CLAUDE.md para
    // outros campos "aceites mas nunca persistidos").
    if (questions) {
      await this.prisma.quizQuestion.deleteMany({ where: { quizId } });
      await this.prisma.quizQuestion.createMany({
        data: questions.map((q, idx) => ({
          quizId,
          question: q.question,
          type: q.type,
          options: q.options ? JSON.stringify(q.options) : null,
          correctAnswer: q.correctAnswer,
          points: q.points ?? 1,
          seq: idx,
        })),
      });
    }

    return this.prisma.quiz.findUnique({
      where: { id: quizId },
      include: { questions: { orderBy: { seq: 'asc' } } },
    });
  }

  /** Quiz + perguntas com resposta certa — só para a UI de edição (ADMIN/RH). */
  async getQuizForEdit(lessonId: number) {
    const quiz = await this.prisma.read.quiz.findUnique({
      where: { lessonId },
      include: { questions: { orderBy: { seq: 'asc' } } },
    });
    return quiz;
  }

  /**
   * Quiz + perguntas para o aluno responder — nunca inclui a resposta certa
   * (nem em `options[].isCorrect` nem em `correctAnswer`), e devolve as
   * tentativas já feitas para a UI mostrar "restam N tentativas" e o
   * histórico. Exige matrícula no curso da aula — mesma regra de acesso já
   * usada para o conteúdo da aula (ver CourseCompletionService).
   */
  async getQuizForAttempt(quizId: number, userId: number) {
    const quiz = await this.prisma.read.quiz.findUnique({
      where: { id: quizId },
      include: {
        questions: { orderBy: { seq: 'asc' } },
        lesson: { select: { module: { select: { courseId: true } } } },
      },
    });
    if (!quiz) throw new NotFoundException('Quiz não encontrado');

    const enrollment = await this.prisma.read.enrollment.findFirst({
      where: { userId, courseId: quiz.lesson.module.courseId },
    });
    if (!enrollment) throw new ForbiddenException('Não está matriculado neste curso');

    const attempts = await this.prisma.read.quizAttempt.findMany({
      where: { quizId, userId },
      orderBy: { submittedAt: 'desc' },
      select: { id: true, score: true, passed: true, submittedAt: true },
    });

    return {
      id: quiz.id,
      title: quiz.title,
      passingScore: quiz.passingScore,
      maxAttempts: quiz.maxAttempts,
      timeLimitMinutes: quiz.timeLimitMinutes,
      shuffleQuestions: quiz.shuffleQuestions,
      shuffleAnswers: quiz.shuffleAnswers,
      attemptsUsed: attempts.length,
      attemptsRemaining:
        quiz.maxAttempts > 0 ? Math.max(0, quiz.maxAttempts - attempts.length) : null,
      myAttempts: attempts,
      questions: quiz.questions.map(q => ({
        id: q.id,
        question: q.question,
        type: q.type,
        points: q.points,
        options: q.options
          ? (JSON.parse(q.options) as { text?: string }[]).map(o => ({ text: o.text }))
          : null,
      })),
    };
  }

  async submitQuiz(quizId: number, userId: number, dto: SubmitQuizDto) {
    const quiz = await this.prisma.read.quiz.findUnique({
      where: { id: quizId },
      include: { questions: true },
    });
    if (!quiz) throw new NotFoundException('Quiz não encontrado');

    if (quiz.maxAttempts > 0) {
      // Guard de limite de tentativas antes de criar: força primary (conta tentativas reais).
      const attempts = await this.prisma.quizAttempt.count({ where: { quizId, userId } });
      if (attempts >= quiz.maxAttempts) {
        throw new ForbiddenException(`Limite de ${quiz.maxAttempts} tentativa(s) atingido`);
      }
    }

    let totalPoints = 0;
    let earnedPoints = 0;
    const results: {
      questionId: number;
      answer: string | undefined;
      correct: boolean | null;
      correctAnswer?: string | null;
      note?: string;
    }[] = [];

    for (const q of quiz.questions) {
      const answer = dto.answers[String(q.id)];
      totalPoints += q.points;

      if (q.type === 'MULTIPLE_CHOICE' || q.type === 'TRUE_FALSE') {
        const options: { text?: string; isCorrect?: boolean }[] = q.options
          ? JSON.parse(q.options)
          : [];
        const correct = options.find(o => o.isCorrect)?.text ?? q.correctAnswer;
        const isCorrect = answer?.toLowerCase() === correct?.toLowerCase();
        if (isCorrect) earnedPoints += q.points;
        results.push({ questionId: q.id, answer, correct: isCorrect, correctAnswer: correct });
      } else {
        results.push({
          questionId: q.id,
          answer,
          correct: null,
          note: 'Correção manual necessária',
        });
      }
    }

    const score = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
    const passed = score >= quiz.passingScore;

    const attempt = await this.prisma.quizAttempt.create({
      data: {
        quizId,
        userId,
        score,
        passed,
        answers: JSON.stringify(dto.answers),
        results: JSON.stringify(results),
        submittedAt: new Date(),
      },
    });

    // showCorrectAnswers=false: esconde a resposta correcta na resposta ao
    // cliente (fica guardada em quizAttempt.results para auditoria/correcção manual).
    const visibleResults = quiz.showCorrectAnswers
      ? results
      : results.map(({ correctAnswer: _correctAnswer, ...r }) => r);

    return {
      attempt,
      score,
      passed,
      passingScore: quiz.passingScore,
      results: visibleResults,
      feedback: quiz.autoFeedback ? (passed ? 'Aprovado' : 'Reprovado') : undefined,
    };
  }

  // ─── Feedback ─────────────────────────────────────────────────────────────

  async addFeedback(courseId: number, userId: number, dto: CourseFeedbackDto) {
    await this.findOne(courseId);

    // Decide update vs create: força primary para não criar feedback duplicado via réplica.
    const existing = await this.prisma.courseFeedback.findFirst({ where: { courseId, userId } });
    if (existing) {
      const updated = await this.prisma.courseFeedback.update({
        where: { id: existing.id },
        data: { comment: dto.comment, rating: dto.rating },
      });
      await this.updateAvgRating(courseId);
      return updated;
    }

    const feedback = await this.prisma.courseFeedback.create({
      data: { courseId, userId, comment: dto.comment, rating: dto.rating },
    });
    await this.updateAvgRating(courseId);
    return feedback;
  }

  private async updateAvgRating(courseId: number) {
    // Calcula média e grava em analytics: lê do primary para incluir o feedback acabado de escrever.
    const avg = await this.prisma.courseFeedback.aggregate({
      where: { courseId },
      _avg: { rating: true },
      _count: true,
    });
    await this.prisma.courseAnalytics.updateMany({
      where: { courseId },
      data: { avgRating: avg._avg.rating ?? 0, totalRatings: avg._count },
    });
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  async getCourseAnalytics(courseId: number) {
    await this.findOne(courseId);

    const [analytics, enrollmentsByStatus, feedbackStats, recentActivity, lessonCompletion] =
      await Promise.all([
        this.prisma.read.courseAnalytics.findFirst({ where: { courseId } }),
        this.prisma.read.enrollment.groupBy({ by: ['status'], where: { courseId }, _count: true }),
        this.prisma.read.courseFeedback.aggregate({
          where: { courseId },
          _avg: { rating: true },
          _count: true,
        }),
        this.prisma.read.enrollment.findMany({
          where: { courseId },
          include: { user: { select: { id: true, fullName: true } } },
          orderBy: { enrolledAt: 'desc' },
          take: 10,
        }),
        this.prisma.read.lesson.findMany({
          where: { module: { courseId } },
          include: {
            progress: { where: { completed: true }, select: { id: true } },
            _count: { select: { progress: true } },
          },
          orderBy: [{ module: { seq: 'asc' } }, { seq: 'asc' }],
        }),
      ]);

    return {
      analytics,
      enrollmentsByStatus,
      feedbackStats,
      recentActivity,
      lessonCompletion: lessonCompletion.map(l => ({
        id: l.id,
        title: l.title,
        completions: l._count.progress,
      })),
    };
  }

  // docs/modulo_courses.md secção 1 ("Visão Geral"). "Atalhos" ficam só no
  // frontend (são links de navegação, não dados). `type`/`modality` (secção 2)
  // não entram nas distribuições deste dashboard — usados na tabela/filtros
  // da aba "Cursos" (ver findAll acima e GestaoView no frontend).
  async getAdminDashboard() {
    const now = new Date();
    const soon = new Date(now.getTime() + 14 * 86400 * 1000);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);

    const [
      statusCounts,
      totalModules,
      totalLessons,
      totalEnrollments,
      pendingEnrollments,
      completedEnrollments,
      distinctLearners,
      overdueEnrollments,
      mandatoryCourses,
      optionalCourses,
      certificatesIssued,
      byCategory,
      byLevel,
      byUnit,
      byDepartmentRaw,
      byInstructorRaw,
      recentlyCreated,
      recentlyUpdated,
      openForEnrollment,
      endingSoon,
      withoutEnrollments,
      withoutContent,
      withoutInstructor,
      withPendingContent,
      upcomingLiveSessions,
      recentEnrollments,
      recentCompletions,
      recentFeedbacks,
      recentCertificates,
      monthlyEnrollments,
      monthlyCompletions,
      feedbackAvg,
      quizPassStats,
      analyticsRows,
      courseCompetencies,
    ] = await Promise.all([
      this.prisma.read.course.groupBy({ by: ['status'], _count: true }),
      this.prisma.read.courseModule.count(),
      this.prisma.read.lesson.count(),
      this.prisma.read.enrollment.count(),
      this.prisma.read.enrollment.count({ where: { status: 'PENDING_APPROVAL' } }),
      this.prisma.read.enrollment.count({ where: { status: 'COMPLETED' } }),
      this.prisma.read.enrollment
        .findMany({ distinct: ['userId'], select: { userId: true } })
        .then(rows => rows.length),
      this.prisma.read.enrollment.count({
        where: { deadline: { lt: now }, status: { notIn: ['COMPLETED', 'EXPIRED'] } },
      }),
      this.prisma.read.course.count({ where: { mandatory: true } }),
      this.prisma.read.course.count({ where: { mandatory: false } }),
      this.prisma.read.certificate.count({ where: { type: 'COURSE' } }),
      this.prisma.read.course.groupBy({ by: ['category'], _count: true }),
      this.prisma.read.course.groupBy({ by: ['level'], _count: true }),
      this.prisma.read.course.groupBy({ by: ['unit'], _count: true }),
      this.prisma.read.course.groupBy({ by: ['departmentId'], _count: true }),
      this.prisma.read.course.groupBy({ by: ['primaryInstructorId'], _count: true }),
      this.prisma.read.course.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, title: true, createdAt: true },
      }),
      this.prisma.read.course.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { id: true, title: true, updatedAt: true },
      }),
      this.prisma.read.course.count({
        where: { status: 'PUBLISHED', OR: [{ endDate: null }, { endDate: { gt: now } }] },
      }),
      this.prisma.read.course.findMany({
        where: { status: 'PUBLISHED', endDate: { gte: now, lte: soon } },
        orderBy: { endDate: 'asc' },
        take: 5,
        select: { id: true, title: true, endDate: true },
      }),
      this.prisma.read.course.count({
        where: { status: 'PUBLISHED', enrollments: { none: {} } },
      }),
      this.prisma.read.course.count({ where: { modules: { none: {} } } }),
      this.prisma.read.course.count({ where: { primaryInstructorId: null } }),
      this.prisma.read.course.count({ where: { modules: { some: { status: 'DRAFT' } } } }),
      this.prisma.read.lesson.findMany({
        where: { type: 'LIVE', liveDate: { gt: now } },
        orderBy: { liveDate: 'asc' },
        take: 5,
        select: {
          id: true,
          title: true,
          liveDate: true,
          liveInstructor: { select: { fullName: true } },
          module: { select: { course: { select: { id: true, title: true } } } },
        },
      }),
      this.prisma.read.enrollment.findMany({
        orderBy: { enrolledAt: 'desc' },
        take: 5,
        select: {
          id: true,
          enrolledAt: true,
          user: { select: { fullName: true } },
          course: { select: { id: true, title: true } },
        },
      }),
      this.prisma.read.enrollment.findMany({
        where: { status: 'COMPLETED' },
        orderBy: { completedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          completedAt: true,
          user: { select: { fullName: true } },
          course: { select: { id: true, title: true } },
        },
      }),
      this.prisma.read.courseFeedback.findMany({
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          id: true,
          rating: true,
          createdAt: true,
          user: { select: { fullName: true } },
          course: { select: { id: true, title: true } },
        },
      }),
      this.prisma.read.certificate.findMany({
        where: { type: 'COURSE' },
        orderBy: { issuedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          issuedAt: true,
          user: { select: { fullName: true } },
          course: { select: { id: true, title: true } },
        },
      }),
      // Contagem por mês feita na BD (antes carregava uma linha por matrícula).
      this.prisma.read.$queryRaw<{ month: string; count: bigint }[]>`
        SELECT TO_CHAR("enrolledAt", 'YYYY-MM') AS month, COUNT(*) AS count
        FROM "Enrollment"
        WHERE "enrolledAt" >= ${sixMonthsAgo}
        GROUP BY month
      `,
      this.prisma.read.$queryRaw<{ month: string; count: bigint }[]>`
        SELECT TO_CHAR("completedAt", 'YYYY-MM') AS month, COUNT(*) AS count
        FROM "Enrollment"
        WHERE "status" = 'COMPLETED' AND "completedAt" >= ${sixMonthsAgo}
        GROUP BY month
      `,
      this.prisma.read.courseFeedback.aggregate({ _avg: { rating: true } }),
      this.prisma.read.quizAttempt.groupBy({ by: ['passed'], _count: true }),
      this.prisma.read.courseAnalytics.findMany({
        where: { totalEnrollments: { gt: 0 } },
        include: { course: { select: { id: true, title: true } } },
      }),
      this.prisma.read.courseCompetency.findMany({
        include: {
          competency: { select: { id: true, name: true } },
          course: { select: { analytics: { select: { totalCompleted: true } } } },
        },
      }),
    ]);

    const countByStatus = (status: string) =>
      statusCounts.find(s => s.status === status)?._count ?? 0;

    // Nomes para os groupBy de departamento/instrutor — groupBy não faz join.
    const deptIds = byDepartmentRaw.map(d => d.departmentId).filter((v): v is number => v != null);
    const instructorIds = byInstructorRaw
      .map(i => i.primaryInstructorId)
      .filter((v): v is number => v != null);
    const [depts, instructors] = await Promise.all([
      deptIds.length
        ? this.prisma.read.department.findMany({
            where: { id: { in: deptIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      instructorIds.length
        ? this.prisma.read.user.findMany({
            where: { id: { in: instructorIds } },
            select: { id: true, fullName: true },
          })
        : Promise.resolve([]),
    ]);
    const deptName = (id: number | null) =>
      depts.find(d => d.id === id)?.name ?? 'Sem departamento';
    const instructorName = (id: number | null) =>
      instructors.find(i => i.id === id)?.fullName ?? 'Sem instrutor';

    const topCourses = [...analyticsRows]
      .sort((a, b) => b.totalEnrollments - a.totalEnrollments)
      .slice(0, 5)
      .map(a => ({ id: a.course.id, title: a.course.title, enrollments: a.totalEnrollments }));

    const withRate = analyticsRows.map(a => ({
      id: a.course.id,
      title: a.course.title,
      rate: Math.round((a.totalCompleted / a.totalEnrollments) * 100),
    }));
    const bestCompletion = [...withRate].sort((a, b) => b.rate - a.rate).slice(0, 5);
    const worstCompletion = [...withRate].sort((a, b) => a.rate - b.rate).slice(0, 5);

    // Horas totais de aprendizagem — soma de workloadHours × inscrições
    // concluídas por curso (proxy: não há registo de tempo efectivamente
    // gasto por lição a nível agregado).
    const completedByCourse = await this.prisma.read.enrollment.groupBy({
      by: ['courseId'],
      where: { status: 'COMPLETED' },
      _count: true,
    });
    const courseHours = completedByCourse.length
      ? await this.prisma.read.course.findMany({
          where: { id: { in: completedByCourse.map(c => c.courseId) } },
          select: { id: true, workloadHours: true },
        })
      : [];
    const totalLearningHours = completedByCourse.reduce((sum, c) => {
      const hours = courseHours.find(h => h.id === c.courseId)?.workloadHours ?? 0;
      return sum + hours * c._count;
    }, 0);

    const quizTotal = quizPassStats.reduce((s, q) => s + q._count, 0);
    const quizPassed = quizPassStats.find(q => q.passed)?._count ?? 0;
    const avgPassRate = quizTotal > 0 ? Math.round((quizPassed / quizTotal) * 100) : 0;

    const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const bucketByMonth = (rows: { month: string; count: bigint }[]) => {
      const counts = new Map(rows.map(r => [r.month, Number(r.count)]));
      return Array.from({ length: 6 }, (_, i) => {
        const month = monthKey(new Date(now.getFullYear(), now.getMonth() - 5 + i, 1));
        return { month, count: counts.get(month) ?? 0 };
      });
    };

    const competencyCompletions = new Map<string, { id: number; name: string; count: number }>();
    for (const cc of courseCompetencies) {
      const key = String(cc.competency.id);
      const entry = competencyCompletions.get(key) ?? {
        id: cc.competency.id,
        name: cc.competency.name,
        count: 0,
      };
      entry.count += cc.course.analytics?.totalCompleted ?? 0;
      competencyCompletions.set(key, entry);
    }
    const topCompetencies = Array.from(competencyCompletions.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const alerts = [
      pendingEnrollments > 0 && {
        message: `${pendingEnrollments} inscrições pendentes de aprovação`,
        severity: 'warning' as const,
      },
      withoutInstructor > 0 && {
        message: `${withoutInstructor} cursos sem instrutor`,
        severity: 'warning' as const,
      },
      withoutContent > 0 && {
        message: `${withoutContent} cursos sem conteúdo`,
        severity: 'danger' as const,
      },
      withPendingContent > 0 && {
        message: `${withPendingContent} cursos com módulos por publicar`,
        severity: 'info' as const,
      },
      withoutEnrollments > 0 && {
        message: `${withoutEnrollments} cursos publicados sem qualquer inscrição`,
        severity: 'info' as const,
      },
      overdueEnrollments > 0 && {
        message: `${overdueEnrollments} inscrições com prazo ultrapassado`,
        severity: 'danger' as const,
      },
    ].filter((a): a is { message: string; severity: 'warning' | 'danger' | 'info' } => !!a);

    const completionRate =
      totalEnrollments > 0 ? Math.round((completedEnrollments / totalEnrollments) * 100) : 0;

    return {
      // Mantidos por compatibilidade com o AdminDashboard já consumido pelo frontend.
      courses: {
        total: statusCounts.reduce((s, c) => s + c._count, 0),
        published: countByStatus('PUBLISHED'),
      },
      enrollments: {
        total: totalEnrollments,
        completed: completedEnrollments,
        overdue: overdueEnrollments,
      },
      completionRate,

      counts: {
        total: statusCounts.reduce((s, c) => s + c._count, 0),
        published: countByStatus('PUBLISHED'),
        draft: countByStatus('DRAFT'),
        paused: countByStatus('PAUSED'),
        archived: countByStatus('ARCHIVED'),
        totalModules,
        totalLessons,
        totalEnrollments,
        pendingEnrollments,
        completions: completedEnrollments,
        totalLearners: distinctLearners,
        mandatoryCourses,
        optionalCourses,
        certificatesIssued,
      },
      rates: {
        avgCompletionRate: completionRate,
        avgPassRate,
        avgRating: feedbackAvg._avg.rating ? Math.round(feedbackAvg._avg.rating * 10) / 10 : 0,
        totalLearningHours,
      },
      topCourses,
      bestCompletion,
      worstCompletion,
      byCategory: byCategory.map(c => ({
        category: c.category ?? 'Sem categoria',
        count: c._count,
      })),
      byLevel: byLevel.map(l => ({ level: l.level, count: l._count })),
      byUnit: byUnit.map(u => ({ unit: u.unit ?? 'Sem unidade', count: u._count })),
      byDepartment: byDepartmentRaw.map(d => ({
        department: deptName(d.departmentId),
        count: d._count,
      })),
      byInstructor: byInstructorRaw.map(i => ({
        instructor: instructorName(i.primaryInstructorId),
        count: i._count,
      })),
      recentlyCreated,
      recentlyUpdated,
      openForEnrollment,
      endingSoon,
      withoutEnrollments,
      withoutContent,
      withoutInstructor,
      withPendingContent,
      upcomingLiveSessions: upcomingLiveSessions.map(l => ({
        id: l.id,
        title: l.title,
        liveDate: l.liveDate,
        instructor: l.liveInstructor?.fullName ?? null,
        course: l.module.course,
      })),
      recentActivity: {
        enrollments: recentEnrollments,
        completions: recentCompletions,
        feedbacks: recentFeedbacks,
        certificates: recentCertificates,
      },
      monthlyTrend: {
        enrollments: bucketByMonth(monthlyEnrollments),
        completions: bucketByMonth(monthlyCompletions),
      },
      topCompetencies,
      alerts,
    };
  }

  // ─── Turmas (docs/modulo_courses.md secção 5) ───────────────────────────
  // Cursos presenciais/híbridos. Gestão (criar/editar/encerrar/participantes/
  // presenças) é ADMIN/RH ou o próprio INSTRUCTOR da turma — assertCohortAccess
  // valida ownership para evitar que um instrutor mexa na turma de outro
  // (ver memory project_innova_ownership_check_gaps: não assumir cobertura).

  private privilegedForCohorts(user: CurrentUserData) {
    return ['ADMIN', 'RH'].includes(user.role?.name ?? '');
  }

  private assertCohortAccess(cohort: { instructorId: number | null }, user: CurrentUserData) {
    if (this.privilegedForCohorts(user)) return;
    if (cohort.instructorId === user.id) return;
    throw new ForbiddenException('Sem acesso a esta turma');
  }

  async listCohorts(courseId: number, user?: CurrentUserData) {
    const cohorts = await this.prisma.read.courseCohort.findMany({
      // O instrutor externo vê só as turmas que ele dá (num curso seu podem existir de outros).
      where: { courseId, ...(isExternalInstructor(user) ? { instructorId: user!.id } : {}) },
      include: {
        instructor: { select: { id: true, fullName: true, avatarUrl: true } },
        _count: { select: { participants: true } },
      },
      orderBy: { startDate: 'desc' },
    });
    return cohorts.map(c => ({
      ...c,
      enrolled: c._count.participants,
      availableSlots: Math.max(0, c.capacity - c._count.participants),
    }));
  }

  /** Turmas OPEN (default), ACTIVE ou CLOSED de todos os cursos. INSTRUCTOR vê só as suas. */
  async listOpenCohorts(user: CurrentUserData, status = 'OPEN') {
    if (status !== 'DRAFT' && status !== 'OPEN' && status !== 'ACTIVE' && status !== 'CLOSED') {
      throw new BadRequestException('status deve ser DRAFT, OPEN, ACTIVE ou CLOSED');
    }
    const cohorts = await this.prisma.read.courseCohort.findMany({
      where: {
        status,
        ...(this.privilegedForCohorts(user) ? {} : { instructorId: user.id }),
      },
      include: {
        course: { select: { id: true, title: true } },
        instructor: { select: { id: true, fullName: true, avatarUrl: true } },
        _count: { select: { participants: true } },
      },
      orderBy: { startDate: 'asc' },
    });
    return cohorts.map(c => ({
      ...c,
      enrolled: c._count.participants,
      availableSlots: Math.max(0, c.capacity - c._count.participants),
    }));
  }

  /** Turmas em que o utilizador é participante (só os dados da turma, nunca os outros participantes). */
  async listMyCohorts(userId: number) {
    const cohorts = await this.prisma.read.courseCohort.findMany({
      where: { participants: { some: { userId } }, status: { not: 'DRAFT' } },
      include: {
        course: { select: { id: true, title: true } },
        instructor: { select: { id: true, fullName: true, avatarUrl: true } },
        _count: { select: { participants: true } },
      },
      orderBy: { startDate: 'asc' },
    });
    return cohorts.map(c => ({
      ...c,
      enrolled: c._count.participants,
      availableSlots: Math.max(0, c.capacity - c._count.participants),
    }));
  }

  async getCohort(id: number, user: CurrentUserData) {
    const cohort = await this.prisma.read.courseCohort.findUnique({
      where: { id },
      include: {
        course: { select: { id: true, title: true } },
        instructor: { select: { id: true, fullName: true, avatarUrl: true } },
        participants: {
          include: {
            // O instrutor externo vê o nome, nunca o contacto dos participantes.
            user: {
              select: {
                id: true,
                fullName: true,
                avatarUrl: true,
                ...(isExternalInstructor(user) ? {} : { email: true }),
              },
            },
          },
          orderBy: { enrolledAt: 'asc' },
        },
      },
    });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    return {
      ...cohort,
      enrolled: cohort.participants.length,
      availableSlots: Math.max(0, cohort.capacity - cohort.participants.length),
    };
  }

  /** userIds explícitos + colaboradores activos dos departamentos, sem duplicados. */
  private async resolveParticipantIds(dto: {
    userIds?: number[];
    departmentIds?: number[];
  }): Promise<number[]> {
    const ids = new Set(dto.userIds ?? []);
    if (dto.departmentIds?.length) {
      const members = await this.prisma.user.findMany({
        where: { departmentId: { in: dto.departmentIds }, active: true },
        select: { id: true },
      });
      for (const m of members) ids.add(m.id);
    }
    return [...ids];
  }

  private assertCohortCapacity(availableSlots: number, requested: number) {
    if (requested > availableSlots) {
      throw new ConflictException(
        `Capacidade insuficiente: ${availableSlots} vaga(s) disponível(eis) para ${requested} participante(s) — faltam ${requested - availableSlots} vaga(s). Aumenta a capacidade ou remove participantes.`,
      );
    }
  }

  async createCohort(courseId: number, dto: CreateCourseCohortDto) {
    await this.findOne(courseId);
    const participantIds = await this.resolveParticipantIds(dto);
    const capacity = dto.capacity ?? 30;
    this.assertCohortCapacity(capacity, participantIds.length);
    return this.prisma.courseCohort.create({
      data: {
        courseId,
        name: dto.name,
        instructorId: dto.instructorId,
        location: dto.location,
        room: dto.room,
        schedule: dto.schedule,
        capacity,
        // Nasce em rascunho; só fica visível/inscrevível depois de publicada.
        status: 'DRAFT',
        startDate: new Date(dto.startDate),
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        // Nested create: turma e participantes gravados atomicamente.
        participants: {
          create: participantIds.map(userId => ({ userId })),
        },
      },
    });
  }

  async updateCohort(id: number, dto: UpdateCourseCohortDto, user: CurrentUserData) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    if (dto.capacity !== undefined) {
      const enrolled = await this.prisma.courseCohortParticipant.count({
        where: { cohortId: id },
      });
      if (dto.capacity < enrolled) {
        throw new ConflictException(
          `A turma já tem ${enrolled} participante(s) — a capacidade não pode ser inferior`,
        );
      }
    }
    return this.prisma.courseCohort.update({
      where: { id },
      data: {
        name: dto.name,
        instructorId: dto.instructorId,
        location: dto.location,
        room: dto.room,
        schedule: dto.schedule,
        capacity: dto.capacity,
        status: dto.status,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
      },
    });
  }

  /**
   * Ciclo de vida automático das turmas, a cada minuto (idempotente):
   *  - OPEN/ACTIVE com `endDate` atingida → CLOSED (cobre também turmas que
   *    nunca chegaram a ser activadas, p.ex. app em baixo durante a janela);
   *  - OPEN com `startDate` atingida → ACTIVE.
   * Fecha-se primeiro para que uma turma já terminada não passe por ACTIVE.
   * DRAFT e CANCELLED nunca são tocadas.
   */
  @Cron('* * * * *')
  async syncCohortStatuses(now: Date = new Date()) {
    const closed = await this.prisma.courseCohort.updateMany({
      where: { status: { in: ['OPEN', 'ACTIVE'] }, endDate: { lte: now } },
      data: { status: 'CLOSED' },
    });
    const activated = await this.prisma.courseCohort.updateMany({
      where: { status: 'OPEN', startDate: { lte: now } },
      data: { status: 'ACTIVE' },
    });
    if (closed.count || activated.count) {
      this.logger.log(`Turmas: ${activated.count} activada(s), ${closed.count} encerrada(s)`);
    }
    return { activated: activated.count, closed: closed.count };
  }

  /** Publica uma turma em rascunho: passa a OPEN (inscrições abertas). */
  async publishCohort(id: number, user: CurrentUserData) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    if (cohort.status !== 'DRAFT') {
      throw new ConflictException('Só uma turma em rascunho pode ser publicada');
    }
    return this.prisma.courseCohort.update({ where: { id }, data: { status: 'OPEN' } });
  }

  async closeCohort(id: number, user: CurrentUserData) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    return this.prisma.courseCohort.update({ where: { id }, data: { status: 'CLOSED' } });
  }

  async deleteCohort(id: number, user: CurrentUserData) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    // Participantes são removidos em cascata (onDelete: Cascade no schema).
    await this.prisma.courseCohort.delete({ where: { id } });
    return { id, deleted: true };
  }

  async addCohortParticipants(
    cohortId: number,
    dto: AddCohortParticipantsDto,
    user: CurrentUserData,
  ) {
    const cohort = await this.prisma.courseCohort.findUnique({
      where: { id: cohortId },
      include: { _count: { select: { participants: true } } },
    });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);

    const requestedIds = await this.resolveParticipantIds(dto);
    if (requestedIds.length === 0) {
      throw new BadRequestException(
        'Indica colaboradores ou departamentos com colaboradores activos',
      );
    }
    const alreadyIn = await this.prisma.courseCohortParticipant.findMany({
      where: { cohortId, userId: { in: requestedIds } },
      select: { userId: true },
    });
    const alreadyInIds = new Set(alreadyIn.map(p => p.userId));
    const newUserIds = requestedIds.filter(id => !alreadyInIds.has(id));

    this.assertCohortCapacity(cohort.capacity - cohort._count.participants, newUserIds.length);
    if (newUserIds.length === 0) {
      return { added: 0, alreadyIn: alreadyInIds.size };
    }

    await this.prisma.courseCohortParticipant.createMany({
      data: newUserIds.map(userId => ({ cohortId, userId })),
    });

    // Avisa cada colaborador adicionado (melhor esforço — nunca falha a operação).
    const course = await this.prisma.read.course.findUnique({
      where: { id: cohort.courseId },
      select: { title: true },
    });
    await Promise.all(
      newUserIds.map(userId =>
        createNotificationSafe(this.prisma, this.logger, {
          userId,
          type: 'COHORT_PARTICIPANT_ADDED',
          title: 'Adicionado a uma turma',
          message: `Foi adicionado à turma "${cohort.name}"${course ? ` do curso "${course.title}"` : ''}.`,
          metadata: { cohortId, courseId: cohort.courseId },
        }),
      ),
    );
    return { added: newUserIds.length, alreadyIn: alreadyInIds.size };
  }

  async removeCohortParticipant(cohortId: number, userId: number, user: CurrentUserData) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    await this.prisma.courseCohortParticipant.deleteMany({ where: { cohortId, userId } });
    return { removed: true };
  }

  async markCohortAttendance(
    cohortId: number,
    dto: MarkCohortAttendanceDto,
    user: CurrentUserData,
  ) {
    const cohort = await this.prisma.courseCohort.findUnique({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);

    // Só se marca presença nos dias de aula da turma e só a quem está inscrito.
    const day = dto.date.slice(0, 10);
    if (!cohortDays(cohort.schedule, cohort.startDate, cohort.endDate).includes(day)) {
      throw new BadRequestException('Esta data não é um dia de aula da turma');
    }
    const date = new Date(`${day}T00:00:00.000Z`);
    const userIds = dto.records.map(r => r.userId);
    const enrolled = await this.prisma.courseCohortParticipant.findMany({
      where: { cohortId, userId: { in: userIds } },
      select: { userId: true },
    });
    const enrolledIds = new Set(enrolled.map(e => e.userId));
    if (userIds.some(id => !enrolledIds.has(id))) {
      throw new BadRequestException('Há utilizadores que não são participantes desta turma');
    }
    // A chave única do registo é (utilizador, dia, contexto): sem esta verificação,
    // a presença numa turma sobrescreveria a de outra turma no mesmo dia.
    const clash = await this.prisma.attendanceRecord.findFirst({
      where: {
        userId: { in: userIds },
        date,
        context: 'LMS',
        sessionId: { not: cohort.id },
      },
      select: { userId: true },
    });
    if (clash) {
      throw new ConflictException(
        'Um dos participantes já tem presença registada noutra turma neste dia',
      );
    }
    await Promise.all(
      dto.records.map(r =>
        this.prisma.attendanceRecord.upsert({
          where: { userId_date_context: { userId: r.userId, date, context: 'LMS' } },
          create: {
            userId: r.userId,
            date,
            context: 'LMS',
            status: r.present ? 'PRESENT' : 'ABSENT',
            courseId: cohort.courseId,
            sessionId: cohort.id,
            notes: r.notes,
          },
          update: {
            status: r.present ? 'PRESENT' : 'ABSENT',
            courseId: cohort.courseId,
            sessionId: cohort.id,
            notes: r.notes,
          },
        }),
      ),
    );
    return { marked: dto.records.length };
  }

  /**
   * Folha de presenças: um dia por coluna (dias de aula da turma) e, por
   * participante, presente/falta/sem registo em cada dia.
   */
  async getCohortAttendanceSheet(cohortId: number, user: CurrentUserData) {
    const cohort = await this.prisma.read.courseCohort.findUnique({
      where: { id: cohortId },
      include: {
        course: { select: { title: true } },
        participants: {
          include: { user: { select: { id: true, fullName: true, avatarUrl: true } } },
          orderBy: { enrolledAt: 'asc' },
        },
      },
    });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);

    const days = cohortDays(cohort.schedule, cohort.startDate, cohort.endDate);
    const records = await this.prisma.read.attendanceRecord.findMany({
      where: { courseId: cohort.courseId, sessionId: cohort.id, context: 'LMS' },
      select: { userId: true, date: true, status: true },
    });
    const byUser = new Map<number, Record<string, string>>();
    for (const r of records) {
      const map = byUser.get(r.userId) ?? {};
      map[r.date.toISOString().slice(0, 10)] = r.status;
      byUser.set(r.userId, map);
    }
    const daySet = new Set(days);
    const participants = cohort.participants.map(p => {
      const all = byUser.get(p.userId) ?? {};
      const marks = Object.fromEntries(Object.entries(all).filter(([d]) => daySet.has(d)));
      const values = Object.values(marks);
      return {
        userId: p.userId,
        fullName: p.user.fullName,
        avatarUrl: p.user.avatarUrl,
        marks,
        present: values.filter(s => s === 'PRESENT').length,
        absent: values.filter(s => s === 'ABSENT').length,
        total: days.length,
      };
    });
    return {
      cohort: { id: cohort.id, name: cohort.name, courseTitle: cohort.course.title },
      days,
      participants,
    };
  }

  async getCohortAttendance(cohortId: number, date: string, user: CurrentUserData) {
    const cohort = await this.prisma.read.courseCohort.findUnique({ where: { id: cohortId } });
    if (!cohort) throw new NotFoundException('Turma não encontrada');
    this.assertCohortAccess(cohort, user);
    return this.prisma.read.attendanceRecord.findMany({
      where: {
        courseId: cohort.courseId,
        sessionId: cohort.id,
        context: 'LMS',
        date: new Date(date),
      },
      select: { userId: true, status: true, notes: true },
    });
  }

  // ─── Categorias (docs/modulo_courses.md secção 6) ───────────────────────
  // Course.category continua String livre — CourseCategory é o registo de
  // gestão (descrição/estado); a contagem "cursos associados" é por nome.

  async listCategoriesManaged() {
    const [managed, counts] = await Promise.all([
      this.prisma.read.courseCategory.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.read.course.groupBy({
        by: ['category'],
        where: { category: { not: null } },
        _count: true,
      }),
    ]);
    const countByName = new Map(counts.map(c => [c.category, c._count]));
    return managed.map(cat => ({ ...cat, courseCount: countByName.get(cat.name) ?? 0 }));
  }

  async createCategory(dto: CreateCourseCategoryDto) {
    const exists = await this.prisma.courseCategory.findUnique({ where: { name: dto.name } });
    if (exists) throw new ConflictException(`Categoria "${dto.name}" já existe`);
    return this.prisma.courseCategory.create({ data: dto });
  }

  async updateCategory(id: number, dto: UpdateCourseCategoryDto) {
    const category = await this.prisma.courseCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    const renamed = dto.name !== undefined && dto.name !== category.name;
    if (renamed) {
      const clash = await this.prisma.courseCategory.findUnique({ where: { name: dto.name } });
      if (clash) throw new ConflictException(`Categoria "${dto.name}" já existe`);
      // Course.category liga por nome — renomear sem migrar os cursos deixava-os órfãos.
      const [, updated] = await this.prisma.$transaction([
        this.prisma.course.updateMany({
          where: { category: category.name },
          data: { category: dto.name },
        }),
        this.prisma.courseCategory.update({ where: { id }, data: dto }),
      ]);
      return updated;
    }
    return this.prisma.courseCategory.update({ where: { id }, data: dto });
  }

  async listCategoryCourses(id: number) {
    const category = await this.prisma.courseCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    const courses = await this.prisma.read.course.findMany({
      where: { deletedAt: null },
      select: { id: true, title: true, status: true, category: true },
      orderBy: { title: 'asc' },
    });
    return courses.map(c => ({ ...c, inCategory: c.category === category.name }));
  }

  async setCategoryCourses(id: number, courseIds: number[]) {
    const category = await this.prisma.courseCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    const ids = [...new Set(courseIds)];
    const [, assigned] = await this.prisma.$transaction([
      // Remove da categoria os cursos desmarcados (só os que pertencem a esta).
      this.prisma.course.updateMany({
        where: { category: category.name, id: { notIn: ids } },
        data: { category: null },
      }),
      this.prisma.course.updateMany({
        where: { id: { in: ids } },
        data: { category: category.name },
      }),
    ]);
    return { categoryId: id, courseCount: assigned.count };
  }

  async removeCategory(id: number) {
    const category = await this.prisma.courseCategory.findUnique({ where: { id } });
    if (!category) throw new NotFoundException('Categoria não encontrada');
    // Os cursos não são apagados: só perdem a associação à categoria.
    const [, deleted] = await this.prisma.$transaction([
      this.prisma.course.updateMany({
        where: { category: category.name },
        data: { category: null },
      }),
      this.prisma.courseCategory.delete({ where: { id } }),
    ]);
    return deleted;
  }

  // ─── Relatórios (docs/modulo_courses.md secção 7) ───────────────────────
  // Reaproveita as agregações já calculadas em getAdminDashboard (cursos mais
  // frequentados, conclusão, horas de formação, departamento/unidade) e
  // acrescenta só as métricas que a Visão Geral não cobre: resultados de
  // avaliações formais, taxa de abandono e formação obrigatória pendente.

  async getCourseReports() {
    const [dashboard, evaluationAttempts, progressAgg, mandatoryPendingCourses, abandoned] =
      await Promise.all([
        this.getAdminDashboard(),
        this.prisma.read.evaluationAttempt.findMany({
          where: { finishedAt: { not: null } },
          select: { scorePercent: true, passed: true },
        }),
        this.prisma.read.enrollment.aggregate({ _avg: { progress: true } }),
        this.prisma.read.course.findMany({
          where: {
            mandatory: true,
            enrollments: { some: { status: { notIn: ['COMPLETED', 'CANCELLED'] } } },
          },
          select: {
            id: true,
            title: true,
            _count: {
              select: { enrollments: { where: { status: { notIn: ['COMPLETED', 'CANCELLED'] } } } },
            },
          },
        }),
        this.prisma.read.enrollment.count({ where: { status: { in: ['CANCELLED', 'EXPIRED'] } } }),
      ]);

    const scored = evaluationAttempts.filter(a => a.scorePercent != null);
    const avgEvaluationScore = scored.length
      ? Math.round((scored.reduce((s, a) => s + (a.scorePercent ?? 0), 0) / scored.length) * 10) /
        10
      : 0;
    const evaluationsPassed = evaluationAttempts.filter(a => a.passed).length;
    const evaluationPassRate = evaluationAttempts.length
      ? Math.round((evaluationsPassed / evaluationAttempts.length) * 100)
      : 0;

    const totalEnrollments = dashboard.counts.totalEnrollments;
    const abandonmentRate =
      totalEnrollments > 0 ? Math.round((abandoned / totalEnrollments) * 100) : 0;

    return {
      topCourses: dashboard.topCourses,
      bestCompletion: dashboard.bestCompletion,
      worstCompletion: dashboard.worstCompletion,
      learnersByCourse: dashboard.topCourses,
      byDepartment: dashboard.byDepartment,
      byUnit: dashboard.byUnit,
      totalLearningHours: dashboard.rates.totalLearningHours,
      approvalRate: dashboard.rates.avgCompletionRate,
      abandonmentRate,
      avgProgress: progressAgg._avg.progress ? Math.round(progressAgg._avg.progress) : 0,
      evaluationResults: {
        totalAttempts: evaluationAttempts.length,
        avgScore: avgEvaluationScore,
        passRate: evaluationPassRate,
      },
      mandatoryPending: {
        count: mandatoryPendingCourses.reduce((s, c) => s + c._count.enrollments, 0),
        courses: mandatoryPendingCourses.map(c => ({
          id: c.id,
          title: c.title,
          pending: c._count.enrollments,
        })),
      },
    };
  }
}
