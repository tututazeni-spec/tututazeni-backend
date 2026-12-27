// src/reports/reports.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { EnrollmentStatus, ReportCategory, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReportFilterDto, SaveReportDto, CreateScheduleDto } from './reports.dto';
import { assertCanAccess, isPrivileged } from '../common/authz/ownership';
import { Role } from '../auth/enums/role.enum';
import type { CurrentUserData } from '../common/decorators';
import { buildXlsxBuffer } from '../common/utils/xlsx-export.util';
import { buildCsvString } from '../common/utils/csv-export.util';
import { MetricsAggregationService } from '../metrics-aggregation/metrics-aggregation.service';

// ─────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────

function dateRange(filter: ReportFilterDto): { gte: Date; lte: Date } {
  const to = filter.to ? new Date(filter.to) : new Date();
  const from = filter.from
    ? new Date(filter.from)
    : new Date(to.getFullYear(), to.getMonth() - 1, 1);
  return { gte: from, lte: to };
}

function pct(num: number, den: number): number {
  return den > 0 ? +((num / den) * 100).toFixed(1) : 0;
}

/** Build user filter from department/manager + âmbito de quem pede */
function userWhere(
  filter: ReportFilterDto,
  scope?: Prisma.UserWhereInput,
): Prisma.UserWhereInput | undefined {
  const where: Prisma.UserWhereInput = {};
  if (scope) where.AND = [scope];
  if (filter.departmentId) where.departmentId = filter.departmentId;
  if (filter.managerId) where.managerId = filter.managerId;
  if (filter.positionId) where.positionId = filter.positionId;
  return Object.keys(where).length > 0 ? where : undefined;
}

const TARGET_SKILL_LEVEL = 5;

export interface SkillGapUser {
  id: number;
  fullName: string;
  dept?: string;
  level: number;
  gap: number;
}

export interface SkillGapEntry {
  competency?: { id: number; name: string; type: string };
  name?: string;
  count: number;
  totalGap: number;
  usersWithGap: number;
  users?: SkillGapUser[];
}

// ─────────────────────────────────────────────────────────────────
// SERVICE
// ─────────────────────────────────────────────────────────────────

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsAggregationService,
  ) {}

  // ══════════════════════════════════════════════════════
  // HR REPORTS
  // ══════════════════════════════════════════════════════

  // Delega os números à camada canónica (`MetricsAggregationService`, Fase H) e
  // monta o relatório (CSV/XLSX/PDF a jusante) à volta deles. A forma do payload
  // é preservada; `summary.turnoverRate` é derivado de inactive/total (o
  // primitivo headcount não expõe esse campo — mesmo derive da Task 6).
  // Deltas deliberados (ratificação no PR da Task 10): `newHires` conta por
  // `hireDate` e não `createdAt`; `byDepartment`/`byPosition` são scoped a
  // `active:true`.
  async headcountReport(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const range = dateRange(filter);

    const r = await this.metrics
      .headcount({
        ...(filter.departmentId != null ? { departmentId: filter.departmentId } : {}),
        ...(filter.managerId != null ? { managerId: filter.managerId } : {}),
        ...(filter.positionId != null ? { positionId: filter.positionId } : {}),
        ...(scope ? { userWhere: scope } : {}),
        from: range.gte,
        to: range.lte,
      })
      .catch((e: unknown): null => {
        this.logger.warn({
          filter,
          action: 'REPORTS_HEADCOUNT',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao obter headcount canónico para relatório de headcount',
        });
        return null;
      });

    if (!r) {
      return {
        report: 'HEADCOUNT',
        period: { from: range.gte, to: range.lte },
        summary: {
          total: 0,
          active: 0,
          inactive: 0,
          newHires: 0,
          newHiresTrend: 0,
          turnoverRate: 0,
        },
        byDepartment: [] as { id: number; name: string; count: number }[],
        byPosition: [] as { id: number; name: string; level: string | null; count: number }[],
        generatedAt: new Date(),
      };
    }

    return {
      report: 'HEADCOUNT',
      period: r.period,
      summary: {
        total: r.total,
        active: r.active,
        inactive: r.inactive,
        newHires: r.newHires,
        newHiresTrend: r.newHiresTrend,
        turnoverRate: pct(r.inactive, r.total),
      },
      byDepartment: r.byDepartment,
      byPosition: r.byPosition.map(p => ({
        id: p.id,
        name: p.name,
        level: p.level ?? null,
        count: p.count,
      })),
      generatedAt: new Date(),
    };
  }

  // Delega a `metrics.turnover` (Fase H); mantém 2 `user.count` locais para
  // `summary.total`/`summary.inactive` (contexto de população — o primitivo
  // turnover não tem um total de toda a população). `insights` vem de
  // `r.insights` (a geração de insights de turnover vive agora só na camada canónica).
  // Delta deliberado: `leftInPeriod`/`turnoverRate` contam agora `exitDate ∈
  // janela` (canónico) vs. o antigo `active:false && updatedAt ∈ janela`.
  async turnoverReport(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const range = dateRange(filter);
    const uWhere = userWhere(filter, scope);

    const [total, inactive] = await Promise.all([
      this.prisma.read.user.count({ where: uWhere ?? {} }),
      this.prisma.read.user.count({ where: { ...uWhere, active: false } }),
    ]);

    const r = await this.metrics
      .turnover({
        from: range.gte,
        to: range.lte,
        ...(filter.departmentId != null ? { departmentId: filter.departmentId } : {}),
        ...(filter.managerId != null ? { managerId: filter.managerId } : {}),
        ...(filter.positionId != null ? { positionId: filter.positionId } : {}),
        ...(scope ? { userWhere: scope } : {}),
      })
      .catch((e: unknown): null => {
        this.logger.warn({
          filter,
          action: 'REPORTS_TURNOVER',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao obter turnover canónico para relatório de turnover',
        });
        return null;
      });

    if (!r) {
      return {
        report: 'TURNOVER',
        period: { from: range.gte, to: range.lte },
        summary: {
          total,
          inactive,
          newInPeriod: 0,
          leftInPeriod: 0,
          turnoverRate: 0,
          retentionRate: 100,
        },
        insights: [] as string[],
        generatedAt: new Date(),
      };
    }

    return {
      report: 'TURNOVER',
      period: { from: range.gte, to: range.lte },
      summary: {
        total,
        inactive,
        newInPeriod: r.newHires,
        leftInPeriod: r.leavers,
        turnoverRate: r.turnoverRate,
        retentionRate: r.retentionRate,
      },
      insights: r.insights,
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // LEARNING REPORTS
  // ══════════════════════════════════════════════════════

  async trainingReport(from: string, to: string, departmentId?: number) {
    const filter: ReportFilterDto = { from, to, departmentId };
    return this.trainingReportFull(filter);
  }

  async trainingReportFull(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const range = dateRange(filter);
    const uWhere = userWhere(filter, scope);
    const where: Prisma.EnrollmentWhereInput = { enrolledAt: { gte: range.gte, lte: range.lte } };
    if (uWhere) where.user = uWhere;

    const [enrollments, completed, inProgress, cancelled, byCourseFull, byDept, avgScore] =
      await Promise.all([
        this.prisma.read.enrollment.count({ where }),
        this.prisma.read.enrollment.count({
          where: { ...where, status: EnrollmentStatus.COMPLETED },
        }),
        this.prisma.read.enrollment.count({
          where: { ...where, status: EnrollmentStatus.IN_PROGRESS },
        }),
        this.prisma.read.enrollment.count({
          where: { ...where, status: EnrollmentStatus.CANCELLED },
        }),
        // Top courses
        this.prisma.read.enrollment
          .groupBy({
            by: ['courseId'],
            where,
            _count: { id: true },
            orderBy: { _count: { id: 'desc' } },
            take: 10,
          })
          .then(async rows => {
            const ids = rows.map(r => r.courseId);
            const courses = await this.prisma.read.course.findMany({
              where: { id: { in: ids } },
              select: { id: true, title: true, category: true },
            });
            const cMap = new Map(courses.map(c => [c.id, c]));
            const compls = await this.prisma.read.enrollment.groupBy({
              by: ['courseId'],
              where: { ...where, status: EnrollmentStatus.COMPLETED },
              _count: { id: true },
            });
            const compMap = new Map<number, number>(compls.map(c => [c.courseId, c._count.id]));
            return rows.map(r => ({
              course: cMap.get(r.courseId),
              enrollments: r._count.id,
              completions: compMap.get(r.courseId) ?? 0,
              completionRate: pct(compMap.get(r.courseId) ?? 0, r._count.id),
            }));
          }),
        // By department
        this.prisma.read.enrollment
          .groupBy({
            by: ['userId'],
            where: { ...where, status: EnrollmentStatus.COMPLETED },
            _count: { id: true },
            orderBy: { _count: { id: 'desc' } },
            take: 200,
          })
          .then(async rows => {
            const users = await this.prisma.read.user.findMany({
              where: { id: { in: rows.map(r => r.userId) } },
              select: { id: true, departmentId: true },
            });
            const deptCount: Record<number, number> = {};
            for (const r of rows) {
              const u = users.find(u => u.id === r.userId);
              const dId = u?.departmentId ?? 0;
              deptCount[dId] = (deptCount[dId] ?? 0) + r._count.id;
            }
            const depts = await this.prisma.read.department.findMany({
              where: { id: { in: Object.keys(deptCount).map(Number) } },
              select: { id: true, name: true },
            });
            return depts
              .map(d => ({ department: d.name, completions: deptCount[d.id] ?? 0 }))
              .sort((a, b) => b.completions - a.completions);
          }),
        this.prisma.read.performanceReview
          .aggregate({
            where: {
              ...(uWhere ? { user: uWhere } : {}),
              createdAt: { gte: range.gte, lte: range.lte },
            },
            _avg: { score: true },
          })
          .catch(e => {
            this.logger.warn({
              filter,
              metric: 'avgPerformance',
              err: { message: e instanceof Error ? e.message : String(e) },
              msg: 'Falha ao calcular performance média para relatório de formação',
            });
            return { _avg: { score: null as number } };
          }),
      ]);

    const completionRate = pct(completed, enrollments);
    const abandonment = pct(cancelled, enrollments);

    return {
      report: 'TRAINING',
      period: { from: range.gte, to: range.lte },
      summary: {
        enrollments,
        completed,
        inProgress,
        cancelled,
        completionRate,
        abandonment,
        uniqueLearners: 0,
      },
      topCourses: byCourseFull,
      byDepartment: byDept,
      avgPerformance: avgScore._avg.score ? +avgScore._avg.score.toFixed(2) : null,
      insights: this.buildTrainingInsights(completionRate, abandonment),
      generatedAt: new Date(),
    };
  }

  async skillGapReport(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const uWhere = userWhere(filter, scope);
    const where: Prisma.UserCompetencyWhereInput = {};
    if (uWhere) where.user = uWhere;

    const records = await this.prisma.read.userCompetency.findMany({
      where,
      include: {
        competency: { select: { id: true, name: true, type: true } },
        user: {
          select: {
            id: true,
            fullName: true,
            department: { select: { name: true } },
            position: { select: { name: true } },
          },
        },
      },
    });

    const TARGET = TARGET_SKILL_LEVEL;
    const bySkill: Record<string, SkillGapEntry> = {};

    for (const r of records) {
      const cName = r.competency.name;
      const gap = TARGET - r.currentLevel;
      if (!bySkill[cName])
        bySkill[cName] = {
          competency: r.competency,
          count: 0,
          totalGap: 0,
          usersWithGap: 0,
          users: [],
        };
      bySkill[cName].count++;
      if (gap > 0) {
        bySkill[cName].totalGap += gap;
        bySkill[cName].usersWithGap++;
        bySkill[cName].users?.push({
          id: r.user.id,
          fullName: r.user.fullName,
          dept: r.user.department?.name,
          level: r.currentLevel,
          gap,
        });
      }
    }

    const skills = Object.values(bySkill)
      .map(c => ({ ...c, avgGap: c.count ? +(c.totalGap / c.count).toFixed(1) : 0 }))
      .sort((a, b) => b.avgGap - a.avgGap);

    return {
      report: 'SKILL_GAP',
      totalAssessed: records.length,
      criticalGaps: skills.filter(s => s.avgGap >= 2).length,
      skills,
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // PERFORMANCE REPORTS
  // ══════════════════════════════════════════════════════

  async performanceReport(period: string, departmentId?: number, scope?: Prisma.UserWhereInput) {
    const filter: ReportFilterDto = { period, departmentId };
    return this.performanceReportFull(filter, scope);
  }

  async performanceReportFull(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const uWhere = userWhere(filter, scope);
    const where: Prisma.PerformanceReviewWhereInput = {};
    // PerformanceReview não tem coluna `period` (usa `cycleId` → PerformanceCycle,
    // que também não tem `period`) — este filtro nunca teve um campo real para
    // mapear e rebentava sempre com PrismaClientValidationError quando ?period=
    // era passado (incluindo incondicionalmente no endpoint legacy
    // /reports/performance/by-period). Sem um schema/convenção real de "período"
    // para performance reviews, ignora-se o filtro em vez de adivinhar um mapeamento.
    if (filter.from)
      where.createdAt = {
        gte: new Date(filter.from),
        ...(filter.to && { lte: new Date(filter.to) }),
      };
    if (uWhere) where.user = uWhere;

    const reviews = await this.prisma.read.performanceReview.findMany({
      where,
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            avatarUrl: true,
            department: { select: { name: true } },
            position: { select: { name: true, level: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const scores = reviews.map(r => r.score ?? 0).filter(s => s > 0);
    const avg = scores.length ? +(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2) : 0;

    const dist = { exceptional: 0, aboveExpected: 0, expected: 0, belowExpected: 0, critical: 0 };
    for (const s of scores) {
      if (s >= 4.5) dist.exceptional++;
      else if (s >= 3.5) dist.aboveExpected++;
      else if (s >= 2.5) dist.expected++;
      else if (s >= 1.5) dist.belowExpected++;
      else dist.critical++;
    }

    const byDept: Record<string, { count: number; sum: number }> = {};
    for (const r of reviews) {
      const d = r.user?.department?.name ?? 'N/A';
      if (!byDept[d]) byDept[d] = { count: 0, sum: 0 };
      byDept[d].count++;
      byDept[d].sum += r.score ?? 0;
    }

    const topPerformers = [...reviews]
      .filter(r => r.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, 10)
      .map(r => ({ user: r.user, score: r.score, type: r.type }));

    const atRisk = reviews
      .filter(r => (r.score ?? 0) < 2.5)
      .map(r => ({ user: r.user, score: r.score }));

    return {
      report: 'PERFORMANCE',
      period: filter.period,
      summary: { totalReviews: reviews.length, avgScore: avg, distribution: dist },
      byDepartment: Object.entries(byDept)
        .map(([dept, d]) => ({
          department: dept,
          count: d.count,
          avgScore: +(d.sum / d.count).toFixed(2),
        }))
        .sort((a, b) => b.avgScore - a.avgScore),
      topPerformers,
      atRisk,
      insights: this.buildPerformanceInsights(avg, atRisk.length, reviews.length),
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // EVALUATIONS REPORT (avaliações formais — Assessment type=EXAM)
  // ══════════════════════════════════════════════════════

  async evaluationsReportFull(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const uWhere = userWhere(filter, scope);
    const where: Prisma.AssessmentAttemptWhereInput = {
      assessment: { type: 'EXAM' },
      status: { not: 'IN_PROGRESS' },
    };
    if (filter.from)
      where.submittedAt = {
        gte: new Date(filter.from),
        ...(filter.to && { lte: new Date(filter.to) }),
      };
    if (uWhere) where.user = uWhere;

    const attempts = await this.prisma.read.assessmentAttempt.findMany({
      where,
      include: {
        user: {
          select: { id: true, fullName: true, department: { select: { name: true } } },
        },
        assessment: { select: { title: true, maxGrade: true, passingScore: true } },
      },
      orderBy: { submittedAt: 'desc' },
    });

    const scores = attempts.map(a => a.score ?? 0);
    const avg = scores.length ? +(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : 0;
    const passed = attempts.filter(a => a.passed === true).length;

    const byDept: Record<string, { count: number; sum: number }> = {};
    for (const a of attempts) {
      const d = a.user?.department?.name ?? 'N/A';
      if (!byDept[d]) byDept[d] = { count: 0, sum: 0 };
      byDept[d].count++;
      byDept[d].sum += a.score ?? 0;
    }

    const topPerformers = [...attempts]
      .filter(a => a.score !== null)
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
      .slice(0, 10)
      .map(a => ({ user: a.user, score: a.score }));

    return {
      report: 'EVALUATIONS',
      summary: {
        totalAttempts: attempts.length,
        avgScore: avg,
        passRate: pct(passed, attempts.length),
      },
      byDepartment: Object.entries(byDept)
        .map(([dept, d]) => ({
          department: dept,
          count: d.count,
          avgScore: +(d.sum / d.count).toFixed(1),
        }))
        .sort((a, b) => b.avgScore - a.avgScore),
      topPerformers,
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // ENGAGEMENT REPORT
  // ══════════════════════════════════════════════════════

  async engagementReport(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const range = dateRange(filter);
    const uWhere = userWhere(filter, scope);

    const [activeSurveys, totalResponses, surveys, recognitions, feedbackCount, avgMoodRecent] =
      await Promise.all([
        this.prisma.read.engagementSurvey.count({ where: { status: 'ACTIVE' } }),
        this.prisma.read.surveyResponse.count({
          where: {
            createdAt: { gte: range.gte, lte: range.lte },
            ...(uWhere ? { user: uWhere } : {}),
          },
        }),
        this.prisma.read.engagementSurvey.findMany({
          where: { status: { in: ['ACTIVE', 'COMPLETED'] } },
          include: {
            _count: { select: { responses: uWhere ? { where: { user: uWhere } } : true } },
            responses: {
              where: uWhere ? { user: uWhere } : {},
              select: { score: true },
              take: 200,
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 6,
        }),
        this.prisma.read.kudos.count({
          where: {
            createdAt: { gte: range.gte, lte: range.lte },
            ...(uWhere ? { receiver: uWhere } : {}),
          },
        }),
        this.prisma.read.continuousFeedback.count({
          where: {
            createdAt: { gte: range.gte, lte: range.lte },
            ...(uWhere ? { user: uWhere } : {}),
          },
        }),
        this.prisma.read.leadershipPulse.aggregate({
          _avg: { overallScore: true },
          where: { createdAt: { gte: range.gte } },
        }),
      ]);

    const totalUsers = await this.prisma.read.user.count({
      where: { active: true, ...(uWhere ?? {}) },
    });
    const participationRate = pct(totalResponses, totalUsers);

    const surveyData = surveys.map(s => {
      const responses = s.responses;
      const avgScore = responses.length
        ? +(responses.reduce((a, r) => a + (r.score ?? 0), 0) / responses.length).toFixed(2)
        : null;
      return {
        id: s.id,
        title: s.title,
        type: s.type,
        responses: s._count.responses,
        avgScore,
      };
    });

    return {
      report: 'ENGAGEMENT',
      period: { from: range.gte, to: range.lte },
      summary: {
        activeSurveys,
        totalResponses,
        participationRate,
        totalUsers,
        recognitions,
        feedbackCount,
      },
      // O pulso de liderança é um agregado da organização: não se mostra a chefias.
      avgMood:
        !scope && avgMoodRecent?._avg?.overallScore
          ? +avgMoodRecent._avg.overallScore.toFixed(1)
          : null,
      surveys: surveyData,
      insights:
        participationRate < 50
          ? ['Taxa de participação abaixo de 50% — considerar incentivos']
          : ['Boa taxa de participação nos inquéritos'],
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // TALENT REPORT
  // ══════════════════════════════════════════════════════

  async talentReport(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const uWhere = userWhere(filter, scope);

    const [
      totalUsers,
      hiPos,
      successionPlans,
      activePlans,
      completedPlans,
      avgCompetency,
      avgPerf,
    ] = await Promise.all([
      this.prisma.read.user.count({ where: { active: true, ...(uWhere ?? {}) } }),
      this.prisma.read.userCompetency
        .groupBy({
          by: ['userId'],
          where: uWhere ? { user: uWhere } : {},
          _avg: { currentLevel: true },
          having: { currentLevel: { _avg: { gte: 4 } } },
          orderBy: { _avg: { currentLevel: 'desc' } },
          take: 100,
        })
        .then(r => r.length)
        .catch(e => {
          this.logger.warn({
            filter,
            metric: 'hiPos',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar High Potentials para relatório de talento',
          });
          return 0;
        }),
      this.prisma.read.successionPlan.findMany({
        where: uWhere ? { candidate: uWhere } : {},
        include: {
          position: { select: { name: true, level: true } },
          candidate: { select: { id: true, fullName: true } },
        },
        take: 20,
      }),
      this.prisma.read.developmentPlan.count({
        where: { status: 'ACTIVE', isTemplate: false, ...(uWhere ? { user: uWhere } : {}) },
      }),
      this.prisma.read.developmentPlan.count({
        where: { status: 'COMPLETED', isTemplate: false, ...(uWhere ? { user: uWhere } : {}) },
      }),
      this.prisma.read.userCompetency.aggregate({
        _avg: { currentLevel: true },
        where: uWhere ? { user: uWhere } : {},
      }),
      this.prisma.read.performanceReview.aggregate({
        _avg: { score: true },
        where: uWhere ? { user: uWhere } : {},
      }),
    ]);

    const pdpCoverage = pct(activePlans, totalUsers);
    const succession = successionPlans.length;

    return {
      report: 'TALENT',
      summary: {
        totalUsers,
        hiPos,
        hiPoRatio: pct(hiPos, totalUsers),
        activePlans,
        completedPlans,
        pdpCoverage,
        succession,
        avgCompetency: avgCompetency._avg.currentLevel
          ? +avgCompetency._avg.currentLevel.toFixed(2)
          : null,
        avgPerformance: avgPerf._avg.score ? +avgPerf._avg.score.toFixed(2) : null,
      },
      successionPlans: successionPlans.map(s => ({
        position: s.position,
        candidate: s.candidate,
        readiness: s.readinessLevel,
      })),
      insights: this.buildTalentInsights(hiPos, totalUsers, pdpCoverage, succession),
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // COMPLIANCE REPORT
  // ══════════════════════════════════════════════════════

  async complianceReport(filter: ReportFilterDto) {
    const uWhere = userWhere(filter);
    const range = dateRange(filter);

    const [mandatoryTotal, mandatoryCompleted, auditLogs, certifications] = await Promise.all([
      this.prisma.read.enrollment
        .count({
          where: { course: { mandatory: true }, ...(uWhere ? { user: uWhere } : {}) },
        })
        .catch(e => {
          this.logger.warn({
            filter,
            metric: 'mandatoryTotal',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar matrículas obrigatórias para relatório de compliance',
          });
          return 0;
        }),
      this.prisma.read.enrollment
        .count({
          where: {
            course: { mandatory: true },
            status: EnrollmentStatus.COMPLETED,
            ...(uWhere ? { user: uWhere } : {}),
          },
        })
        .catch(e => {
          this.logger.warn({
            filter,
            metric: 'mandatoryCompleted',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar matrículas obrigatórias concluídas para relatório de compliance',
          });
          return 0;
        }),
      this.prisma.read.auditLog
        .count({
          where: { timestamp: { gte: range.gte, lte: range.lte } },
        })
        .catch(e => {
          this.logger.warn({
            filter,
            metric: 'auditLogs',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar eventos de auditoria para relatório de compliance',
          });
          return 0;
        }),
      this.prisma.read.certificate
        .findMany({
          where: { issuedAt: { gte: range.gte, lte: range.lte } },
          include: {
            user: { select: { id: true, fullName: true, department: { select: { name: true } } } },
          },
          orderBy: { issuedAt: 'desc' },
          take: 20,
        })
        .catch((e: unknown) => {
          this.logger.warn({
            filter,
            metric: 'certifications',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao obter certificações emitidas para relatório de compliance',
          });
          return [] as Prisma.CertificateGetPayload<{
            include: {
              user: {
                select: { id: true; fullName: true; department: { select: { name: true } } };
              };
            };
          }>[];
        }),
    ]);

    const mandatoryRate = pct(mandatoryCompleted, mandatoryTotal);

    return {
      report: 'COMPLIANCE',
      period: { from: range.gte, to: range.lte },
      summary: {
        mandatoryTotal,
        mandatoryCompleted,
        mandatoryRate,
        auditEvents: auditLogs,
        certificationsIssued: certifications.length,
      },
      recentCertifications: certifications.slice(0, 10),
      riskLevel: mandatoryRate < 70 ? 'HIGH' : mandatoryRate < 90 ? 'MEDIUM' : 'LOW',
      insights:
        mandatoryRate < 80
          ? [
              `Taxa de conclusão de formações obrigatórias: ${mandatoryRate}% — abaixo do mínimo recomendado (80%)`,
            ]
          : [`Conformidade de formações obrigatórias: ${mandatoryRate}%`],
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // ATTENDANCE REPORT (legacy-compatible)
  // ══════════════════════════════════════════════════════

  async attendanceReport(
    from: string,
    to: string,
    departmentId?: number,
    scope?: Prisma.UserWhereInput,
  ) {
    const range = dateRange({ from, to });
    const uWhere = userWhere({ departmentId }, scope);
    const where: Prisma.AttendanceRecordWhereInput = {
      date: { gte: range.gte, lte: range.lte },
      ...(uWhere ? { user: uWhere } : {}),
    };
    const records = await this.prisma.read.attendanceRecord.findMany({
      where,
      include: { user: { select: { id: true, fullName: true, email: true } } },
    });

    const summary = { present: 0, absent: 0, late: 0, remote: 0, justified: 0 };
    for (const r of records) {
      const s = (r.status?.toLowerCase() ?? 'absent') as keyof typeof summary;
      if (s in summary) summary[s]++;
    }
    const total = records.length;
    const attended = summary.present + summary.remote + summary.late;
    return {
      report: 'ATTENDANCE',
      period: { from, to },
      total,
      ...summary,
      presenceRate: pct(attended, total),
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // PAYROLL SUMMARY (legacy-compatible)
  // ══════════════════════════════════════════════════════

  async payrollSummary(period?: string) {
    // Lê os recibos reais (Payslip). A versão anterior lia HistoryRecord, onde
    // nada escreve, e devolvia sempre zeros. Rascunhos ficam de fora.
    const target = period ?? new Date().toISOString().slice(0, 7);
    const payslips = await this.prisma.read.payslip.findMany({
      where: { period: target, status: { not: 'DRAFT' } },
      select: { userId: true, grossSalary: true, netSalary: true, totalDeductions: true },
    });
    const total = (pick: (p: (typeof payslips)[number]) => number) =>
      +payslips.reduce((acc, p) => acc + pick(p), 0).toFixed(2);
    return {
      report: 'PAYROLL',
      period: target,
      headcount: new Set(payslips.map(p => p.userId)).size,
      totals: {
        grossSalary: total(p => Number(p.grossSalary)),
        netSalary: total(p => Number(p.netSalary)),
        totalDeductions: total(p => Number(p.totalDeductions)),
      },
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // COMPETENCY GAP (legacy-compatible)
  // ══════════════════════════════════════════════════════

  async competencyGapReport(departmentId?: number, scope?: Prisma.UserWhereInput) {
    const where: Prisma.UserCompetencyWhereInput = {};
    const uWhere = userWhere({ departmentId }, scope);
    if (uWhere) where.user = uWhere;
    const records = await this.prisma.read.userCompetency.findMany({
      where,
      include: {
        competency: true,
        user: { select: { id: true, fullName: true, department: true } },
      },
    });
    const byComp: Record<string, SkillGapEntry> = {};
    for (const g of records) {
      const n = g.competency.name;
      if (!byComp[n]) byComp[n] = { name: n, count: 0, totalGap: 0, usersWithGap: 0 };
      byComp[n].count++;
      const gap = TARGET_SKILL_LEVEL - g.currentLevel;
      if (gap > 0) {
        byComp[n].totalGap += gap;
        byComp[n].usersWithGap++;
      }
    }
    return Object.values(byComp)
      .map(c => ({ ...c, avgGap: c.count ? +(c.totalGap / c.count).toFixed(1) : 0 }))
      .sort((a, b) => b.avgGap - a.avgGap);
  }

  // ══════════════════════════════════════════════════════
  // PLATFORM USAGE
  // ══════════════════════════════════════════════════════

  async platformUsageReport(filter: ReportFilterDto) {
    const range = dateRange(filter);

    const [contentViews, topContent, avatarSessions, surveySubmissions, auditActions, activeUsers] =
      await Promise.all([
        this.prisma.read.auditLog
          .count({
            where: {
              action: 'CONTENT_VIEW',
              entity: 'ContentAsset',
              timestamp: { gte: range.gte, lte: range.lte },
            },
          })
          .catch(e => {
            this.logger.warn({
              filter,
              metric: 'contentViews',
              err: { message: e instanceof Error ? e.message : String(e) },
              msg: 'Falha ao contar visualizações de conteúdo para relatório de uso da plataforma',
            });
            return 0;
          }),
        this.prisma.read.auditLog
          .groupBy({
            by: ['entityId'],
            where: {
              action: 'CONTENT_VIEW',
              entity: 'ContentAsset',
              timestamp: { gte: range.gte, lte: range.lte },
            },
            _count: { id: true },
            orderBy: { _count: { id: 'desc' } },
            take: 10,
          })
          .catch((e: unknown) => {
            this.logger.warn({
              filter,
              metric: 'topContent',
              err: { message: e instanceof Error ? e.message : String(e) },
              msg: 'Falha ao obter conteúdo mais visto para relatório de uso da plataforma',
            });
            return [] as { entityId: number | null; _count: { id: number } }[];
          }),
        this.prisma.read.avatarSession.count({
          where: { startedAt: { gte: range.gte, lte: range.lte } },
        }),
        this.prisma.read.surveyResponse.count({
          where: { createdAt: { gte: range.gte, lte: range.lte } },
        }),
        this.prisma.read.auditLog
          .count({ where: { timestamp: { gte: range.gte, lte: range.lte } } })
          .catch(e => {
            this.logger.warn({
              filter,
              metric: 'auditActions',
              err: { message: e instanceof Error ? e.message : String(e) },
              msg: 'Falha ao contar acções de auditoria para relatório de uso da plataforma',
            });
            return 0;
          }),
        this.prisma.read.auditLog
          .groupBy({
            by: ['userId'],
            where: { timestamp: { gte: range.gte, lte: range.lte } },
            _count: { id: true },
            orderBy: { _count: { id: 'desc' } },
            take: 5000,
          })
          .then(r => r.length)
          .catch(e => {
            this.logger.warn({
              filter,
              metric: 'activeUsers',
              err: { message: e instanceof Error ? e.message : String(e) },
              msg: 'Falha ao contar utilizadores activos para relatório de uso da plataforma',
            });
            return 0;
          }),
      ]);

    // Enrich top content
    const contentIds = topContent.map(v => v.entityId).filter((id): id is number => id !== null);
    const contents = contentIds.length
      ? await this.prisma.read.contentAsset.findMany({
          where: { id: { in: contentIds } },
          select: { id: true, title: true, type: true },
        })
      : [];
    const cMap = new Map(contents.map(c => [c.id, c]));

    return {
      report: 'PLATFORM_USAGE',
      period: { from: range.gte, to: range.lte },
      summary: { contentViews, avatarSessions, surveySubmissions, auditActions, activeUsers },
      topContent: topContent
        .map(v => ({
          content: v.entityId !== null ? cMap.get(v.entityId) : undefined,
          views: v._count.id,
        }))
        .filter(v => v.content),
      generatedAt: new Date(),
    };
  }

  // ══════════════════════════════════════════════════════
  // SAVED REPORTS & LIBRARY
  // ══════════════════════════════════════════════════════

  async saveReport(userId: number, dto: SaveReportDto) {
    return this.prisma.savedReport.create({
      data: {
        name: dto.name,
        description: dto.description,
        category: dto.category,
        reportKey: dto.reportKey,
        params: dto.params,
        isTemplate: dto.isTemplate ?? false,
        favourite: dto.favourite ?? false,
        createdById: userId,
      },
    });
  }

  async listSavedReports(userId: number, category?: ReportCategory) {
    const where: Prisma.SavedReportWhereInput = {
      OR: [{ createdById: userId }, { isTemplate: true }],
    };
    if (category) where.category = category;
    return this.prisma.read.savedReport.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
    });
  }

  /**
   * Modelos base (filtrados por perfil) + os guardados como modelo. Antes, um
   * único modelo guardado escondia todos os base.
   */
  async getTemplates(user?: CurrentUserData) {
    const saved = await this.prisma.read.savedReport.findMany({
      where: { isTemplate: true },
      orderBy: { category: 'asc' },
    });
    const adminOnly = ['compliance', 'usage'];
    const isAdmin = !user || isPrivileged(user, [Role.ADMIN, Role.RH]);
    const isAuditorOnly = user?.role?.name === Role.AUDITOR;
    return [...this.getBuiltInTemplates(), ...saved].filter(
      t => !isAuditorOnly && (isAdmin || !adminOnly.includes(t.reportKey)),
    );
  }

  async deleteReport(reportId: number, user: CurrentUserData) {
    // Sem isto, qualquer utilizador do tier ALL_MGMT (RH/GESTOR/LIDER/DIRECTOR)
    // podia apagar o relatório guardado de OUTRO utilizador só por adivinhar o
    // ID — listSavedReports() já restringe a leitura ao próprio (+ templates),
    // mas a remoção não tinha nenhuma verificação equivalente.
    const report = await this.prisma.savedReport.findUnique({ where: { id: reportId } });
    if (report) {
      assertCanAccess(report, report.createdById, user, [Role.ADMIN, Role.RH]);
    }
    // deleteMany é idempotente: não lança P2025 se o id não existir,
    // preservando o "sempre devolve mensagem" do comportamento anterior.
    await this.prisma.savedReport.deleteMany({ where: { id: reportId } });
    return { message: 'Relatório removido' };
  }

  // ══════════════════════════════════════════════════════
  // SCHEDULES
  // ══════════════════════════════════════════════════════

  async createSchedule(userId: number, dto: CreateScheduleDto) {
    return this.prisma.reportSchedule.create({
      data: {
        savedReportId: dto.savedReportId,
        frequency: dto.frequency,
        startDate: dto.startDate ? new Date(dto.startDate) : new Date(),
        endDate: dto.endDate ? new Date(dto.endDate) : null,
        recipients: dto.recipients ?? [],
        formats: dto.formats ?? ['PDF'],
        createdById: userId,
        active: true,
      },
    });
  }

  async listSchedules(userId: number) {
    return this.prisma.read.reportSchedule.findMany({
      where: { createdById: userId, active: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async deleteSchedule(scheduleId: number, user: CurrentUserData) {
    // Mesma lacuna de ownership que deleteReport() — sem isto, qualquer
    // utilizador do tier ALL_MGMT podia cancelar o agendamento de outro.
    const schedule = await this.prisma.reportSchedule.findUnique({ where: { id: scheduleId } });
    if (schedule) {
      assertCanAccess(schedule, schedule.createdById, user, [Role.ADMIN, Role.RH]);
    }
    // updateMany é idempotente: não lança P2025 se o id não existir.
    await this.prisma.reportSchedule.updateMany({
      where: { id: scheduleId },
      data: { active: false },
    });
    return { message: 'Agendamento cancelado' };
  }

  // ══════════════════════════════════════════════════════
  // CSV / XLSX EXPORT HELPERS
  // ══════════════════════════════════════════════════════

  async exportToCsv<T extends Record<string, unknown>>(
    data: T[],
    headers: (keyof T & string)[],
  ): Promise<string> {
    return buildCsvString(data, headers);
  }

  async exportToXlsx<T extends Record<string, unknown>>(
    data: T[],
    headers: (keyof T & string)[],
    sheetName = 'Relatório',
  ): Promise<Buffer> {
    return buildXlsxBuffer(data, headers, sheetName);
  }

  // ══════════════════════════════════════════════════════
  // AI INSIGHTS
  // ══════════════════════════════════════════════════════

  async getInsights(filter: ReportFilterDto, scope?: Prisma.UserWhereInput) {
    const [training, performance, talent, engagement] = await Promise.all([
      this.trainingReportFull(filter, scope),
      this.performanceReportFull(filter, scope),
      this.talentReport(filter, scope),
      this.engagementReport(filter, scope),
    ]);

    const insights: { type: string; message: string; severity: string; recommendation: string }[] =
      [];

    // Training insights
    if (training.summary.completionRate < 60)
      insights.push({
        type: 'LEARNING',
        severity: 'HIGH',
        message: `Taxa de conclusão de cursos baixa: ${training.summary.completionRate}%`,
        recommendation: 'Identificar cursos com alta taxa de abandono e reavaliar o conteúdo',
      });

    if (training.summary.abandonment > 25)
      insights.push({
        type: 'LEARNING',
        severity: 'MEDIUM',
        message: `Taxa de abandono elevada: ${training.summary.abandonment}%`,
        recommendation: 'Considerar cursos mais curtos para aumentar conclusão',
      });

    // Performance insights
    const atRiskCount = performance.atRisk.length;
    if (atRiskCount > 0)
      insights.push({
        type: 'PERFORMANCE',
        severity: 'HIGH',
        message: `${atRiskCount} colaborador(es) com desempenho abaixo de 2.5`,
        recommendation: 'Agendar reunião individual e criar PDI de melhoria urgente',
      });

    if ((performance.summary.avgScore ?? 0) < 3)
      insights.push({
        type: 'PERFORMANCE',
        severity: 'MEDIUM',
        message: `Pontuação Média organizacional abaixo de 3.0: ${performance.summary.avgScore}`,
        recommendation: 'Rever programas de desenvolvimento e metas',
      });

    // Talent insights
    if (talent.summary.pdpCoverage < 40)
      insights.push({
        type: 'TALENT',
        severity: 'HIGH',
        message: `Apenas ${talent.summary.pdpCoverage}% dos colaboradores têm PDI activo`,
        recommendation: 'Lançar campanha de criação de PDIs com apoio dos gestores',
      });

    if (talent.summary.succession < 5)
      insights.push({
        type: 'TALENT',
        severity: 'MEDIUM',
        message: 'Plano de sucessão insuficiente',
        recommendation: 'Identificar e preparar sucessores para posições críticas',
      });

    // Engagement insights
    if (engagement.summary.participationRate < 50)
      insights.push({
        type: 'ENGAGEMENT',
        severity: 'MEDIUM',
        message: `Taxa de participação em questionários abaixo de 50%: ${engagement.summary.participationRate}%`,
        recommendation: 'Simplificar questionários e comunicar importância da participação',
      });

    return { insights, generatedAt: new Date(), count: insights.length };
  }

  // ══════════════════════════════════════════════════════
  // HELPERS — insight builders
  // ══════════════════════════════════════════════════════

  private buildTrainingInsights(completionRate: number, abandonment: number): string[] {
    const out = [];
    if (completionRate >= 80) out.push(`Taxa de conclusão excelente: ${completionRate}%`);
    else if (completionRate >= 60)
      out.push(`Taxa de conclusão aceitável: ${completionRate}% — há margem de melhoria`);
    else out.push(`Taxa de conclusão baixa: ${completionRate}% — rever conteúdo e metodologia`);
    if (abandonment > 25)
      out.push(`Alta taxa de abandono (${abandonment}%) — considerar microformação`);
    return out;
  }

  private buildPerformanceInsights(avg: number, atRisk: number, total: number): string[] {
    const out = [];
    if (avg >= 4) out.push(`Excelente desempenho médio da organização: ${avg}/5`);
    else if (avg >= 3) out.push(`Pontuação média na faixa aceitável: ${avg}/5`);
    else out.push(`Pontuação média abaixo do esperado: ${avg}/5 — acção necessária`);
    if (atRisk > 0)
      out.push(`${atRisk} colaborador(es) (${pct(atRisk, total)}%) com desempenho crítico`);
    return out;
  }

  private buildTalentInsights(
    hiPos: number,
    total: number,
    pdpCoverage: number,
    succession: number,
  ): string[] {
    const out = [];
    const hiPoRatio = pct(hiPos, total);
    if (hiPoRatio >= 15)
      out.push(`Alto índice de talentos de alto potencial: ${hiPoRatio}% da força de trabalho`);
    else if (hiPoRatio > 0)
      out.push(`${hiPos} talento(s) de alto potencial identificado(s) (${hiPoRatio}%)`);
    if (pdpCoverage < 40) out.push(`Baixa cobertura de PDI: ${pdpCoverage}%`);
    if (succession < 3) out.push(`Reserva de sucessão insuficiente: ${succession} plano(s)`);
    return out;
  }

  private getBuiltInTemplates() {
    return [
      {
        id: 'TPL_HEADCOUNT',
        name: 'Relatório de Colaboradores',
        category: 'HR',
        reportKey: 'headcount',
      },
      {
        id: 'TPL_TURNOVER',
        name: 'Análise da Rotatividade',
        category: 'HR',
        reportKey: 'turnover',
      },
      {
        id: 'TPL_TRAINING',
        name: 'Relatório de Formação',
        category: 'LEARNING',
        reportKey: 'training',
      },
      {
        id: 'TPL_SKILL_GAP',
        name: 'Lacunas de Competências',
        category: 'LEARNING',
        reportKey: 'skill-gap',
      },
      {
        id: 'TPL_PERFORMANCE',
        name: 'Relatório de Desempenho',
        category: 'PERFORMANCE',
        reportKey: 'performance',
      },
      {
        id: 'TPL_TALENT',
        name: 'Inteligência de Talentos',
        category: 'TALENT',
        reportKey: 'talent',
      },
      {
        id: 'TPL_ENGAGEMENT',
        name: 'Relatórios de Envolvimento dos Colaboradores',
        category: 'ENGAGEMENT',
        reportKey: 'engagement',
      },
      {
        id: 'TPL_COMPLIANCE',
        name: 'Relatório de Conformidade',
        category: 'COMPLIANCE',
        reportKey: 'compliance',
      },
      {
        id: 'TPL_USAGE',
        name: 'Utilização da Plataforma',
        category: 'OPERATIONAL',
        reportKey: 'usage',
        description: 'Conteúdos mais vistos e sessões activas',
      },
      {
        id: 'TPL_EVALUATIONS',
        name: 'Relatório de Avaliações',
        category: 'PERFORMANCE',
        reportKey: 'evaluations',
      },
    ];
  }
}
