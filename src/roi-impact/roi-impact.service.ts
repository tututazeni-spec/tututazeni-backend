// src/roi-impact/roi-impact.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { EnrollmentStatus, Prisma, ReviewStatus, RoiAnalysisStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RoiFilterDto, CalculateRoiDto, WhatIfDto, RoiConfidence } from './roi-impact.dto';
import { MetricsAggregationService } from '../metrics-aggregation/metrics-aggregation.service';
import { RoiAnalysisService } from './roi-analysis.service';
import { formatKz } from './roi-money';

// ─────────────────────────────────────────────────────────────────
// CONSTANTS & HELPERS
// ─────────────────────────────────────────────────────────────────

const DEFAULTS = {
  costPerEnrollment: 200, // AOA per enrollment (training cost)
  benefitPerCompletion: 500, // AOA estimated value per completion
  avgSalaryPerDay: 200, // AOA avg daily salary
  turnoverCost: 15000, // AOA avg cost to replace an employee
};

function pct(num: number, den: number): number {
  return den > 0 ? +((num / den) * 100).toFixed(1) : 0;
}

function roiFormula(benefit: number, cost: number): number {
  return cost > 0 ? +(((benefit - cost) / cost) * 100).toFixed(1) : 0;
}

function bcr(benefit: number, cost: number): number {
  return cost > 0 ? +(benefit / cost).toFixed(2) : 0;
}

function dateRange(filter: RoiFilterDto): { gte: Date; lte: Date } {
  const lte = filter.to ? new Date(filter.to) : new Date();
  const gte = filter.from
    ? new Date(filter.from)
    : new Date(lte.getFullYear() - 1, lte.getMonth(), 1);
  return { gte, lte };
}

function groupAvgRoi<T extends { roiPercent: number | null }, K>(
  rows: T[],
  keyFn: (row: T) => K,
): { key: K; avgRoi: number; count: number }[] {
  const map = new Map<K, { sum: number; count: number }>();
  for (const row of rows) {
    if (row.roiPercent == null) continue;
    const key = keyFn(row);
    const entry = map.get(key) ?? { sum: 0, count: 0 };
    entry.sum += row.roiPercent;
    entry.count += 1;
    map.set(key, entry);
  }
  return Array.from(map.entries()).map(([key, { sum, count }]) => ({
    key,
    avgRoi: +(sum / count).toFixed(1),
    count,
  }));
}

function confidenceLevel(sampleSize: number, dataPoints: number): RoiConfidence {
  if (sampleSize >= 50 && dataPoints >= 3) return RoiConfidence.HIGH;
  if (sampleSize >= 20 && dataPoints >= 2) return RoiConfidence.MEDIUM;
  return RoiConfidence.LOW;
}

function buildNarrative(roi: number, benefit: number, cost: number, completions: number): string {
  if (completions === 0)
    return 'Ainda não há conclusões no período, por isso não é possível calcular o resultado.';
  const diff = benefit - cost;
  const result =
    diff < 0
      ? `um prejuízo de ${formatKz(-diff)}`
      : diff > 0
        ? `um lucro de ${formatKz(diff)}`
        : 'sem lucro nem prejuízo';
  return (
    `Gastou-se ${formatKz(cost)} e o benefício estimado foi de ${formatKz(benefit)}: ${result}. ` +
    `Conclusões no período: ${completions}.`
  );
}

/** Narrativa do ROI total: só com análises aprovadas, nunca com estimativas. */
function buildValidatedNarrative(benefit: number, cost: number, count: number): string {
  if (count === 0)
    return 'Ainda não há análises de ROI validadas no período. Valide uma análise para ver o resultado.';
  const diff = benefit - cost;
  const result =
    diff < 0
      ? `um prejuízo de ${formatKz(-diff)}`
      : diff > 0
        ? `um lucro de ${formatKz(diff)}`
        : 'sem lucro nem prejuízo';
  const source = count === 1 ? '1 análise de ROI validada' : `${count} análises de ROI validadas`;
  return (
    `Com base em ${source}: investiram-se ${formatKz(cost)} e o benefício foi de ` +
    `${formatKz(benefit)}: ${result}.`
  );
}

// ─────────────────────────────────────────────────────────────────
// SERVICE
// ─────────────────────────────────────────────────────────────────

@Injectable()
export class RoiImpactService {
  private readonly logger = new Logger(RoiImpactService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsAggregationService,
    private readonly analysisSvc: RoiAnalysisService,
  ) {}

  // ══════════════════════════════════════════════════════
  // CORE ROI CALCULATION
  // ══════════════════════════════════════════════════════

  async calculateTrainingRoi(from: string, to: string, departmentId?: number) {
    const filter: RoiFilterDto = { from, to, departmentId };
    return this.calculateRoiFull(filter, {});
  }

  async calculateRoiFull(filter: RoiFilterDto, params: Partial<CalculateRoiDto>) {
    const range = dateRange(filter);
    const uWhere = filter.departmentId ? { user: { departmentId: filter.departmentId } } : {};

    const where: Prisma.EnrollmentWhereInput = {
      enrolledAt: { gte: range.gte, lte: range.lte },
      ...uWhere,
      ...(filter.courseId ? { courseId: filter.courseId } : {}),
    };

    // Núcleo financeiro (Fase H, nota §3.2): volume + custo/benefício + ROI% /
    // BCR / payback / confiança / horas de formação vêm da camada canónica
    // (`metrics.trainingRoi`). Deltas deliberados p/ ratificação no PR da Task
    // 10: `totalHours` = Σ Course.workloadHours (era `Σ lessons × 15min`);
    // `confidence` usa o limiar simples do canónico. Overlays (retenção,
    // performance-lift, competência, narrativa) continuam calculados aqui.
    const r = await this.metrics
      .trainingRoi({
        from: range.gte,
        to: range.lte,
        ...(filter.departmentId != null ? { departmentId: filter.departmentId } : {}),
        ...(filter.courseId != null ? { courseId: filter.courseId } : {}),
        ...(params.costPerEnrollment != null
          ? { costPerEnrollment: params.costPerEnrollment }
          : {}),
        ...(params.benefitPerCompletion != null
          ? { benefitPerCompletion: params.benefitPerCompletion }
          : {}),
      })
      .catch((e: unknown): null => {
        this.logger.warn({
          departmentId: filter.departmentId,
          action: 'ROI_IMPACT_TRAINING_ROI',
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao obter núcleo financeiro canónico para ROI de formação',
        });
        return null;
      });

    const [
      inProgress,
      avgAssessmentScore,
      performanceBefore,
      performanceAfter,
      turnoverBefore,
      turnoverAfter,
      competencyEvolution,
      uniqueLearnerRows,
    ] = await Promise.all([
      this.prisma.read.enrollment.count({
        where: { ...where, status: EnrollmentStatus.IN_PROGRESS },
      }),
      // Achado real: AssessmentAttempt NÃO tem coluna `createdAt` (só
      // startedAt/submittedAt/deadline/lastSavedAt) — este where rebentava
      // sempre com "Unknown argument createdAt", mascarado pelo `as any` E
      // pelo .catch() (que engolia o erro e devolvia score:null em
      // silêncio) — avgAssessmentScore ficava sempre null em todos os
      // relatórios de ROI. `submittedAt` é o campo correcto (quando a
      // tentativa foi entregue).
      this.prisma.assessmentAttempt
        .aggregate({
          where: { submittedAt: { gte: range.gte, lte: range.lte } },
          _avg: { score: true },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgAssessmentScore',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular média de notas de avaliação para ROI de formação',
          });
          return { _avg: { score: null as number } };
        }),
      // Performance before training period
      this.prisma.performanceReview
        .aggregate({
          where: {
            createdAt: { lt: range.gte },
            ...(filter.departmentId ? { user: { departmentId: filter.departmentId } } : {}),
          },
          _avg: { score: true },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'performanceBefore',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular performance média antes do período para ROI',
          });
          return { _avg: { score: null as number } };
        }),
      // Performance after training period
      this.prisma.performanceReview
        .aggregate({
          where: {
            createdAt: { gte: range.gte },
            ...(filter.departmentId ? { user: { departmentId: filter.departmentId } } : {}),
          },
          _avg: { score: true },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'performanceAfter',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular performance média depois do período para ROI',
          });
          return { _avg: { score: null as number } };
        }),
      // Saídas antes do período vs. no período (sinal canónico: exitDate).
      this.prisma.read.user.count({
        where: {
          exitDate: {
            gte: new Date(range.gte.getTime() - (range.lte.getTime() - range.gte.getTime())),
            lt: range.gte,
          },
        },
      }),
      this.prisma.read.user.count({ where: { exitDate: { gte: range.gte, lte: range.lte } } }),
      // Competency evolution
      this.prisma.userCompetency
        .aggregate({
          where: filter.departmentId ? { user: { departmentId: filter.departmentId } } : {},
          _avg: { currentLevel: true },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'competencyEvolution',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular evolução média de competências para ROI',
          });
          return { _avg: { currentLevel: null as number } };
        }),
      this.prisma.read.enrollment.findMany({
        where,
        select: { userId: true },
        distinct: ['userId'],
      }),
    ]);

    // Núcleo financeiro canónico (com degradação all-zero em caso de falha).
    const enrollments = r?.enrollments ?? 0;
    const completed = r?.completed ?? 0;
    const completionRate = r?.completionRate ?? 0;
    const totalCost = r?.totalCost ?? 0;
    const totalBenefit = r?.grossBenefit ?? 0;
    const roi = r?.roiPct ?? 0;
    const bcrVal = r?.bcr ?? 0;
    const payback = r?.paybackMonths ?? 0;
    const netBenefit = r?.netBenefit ?? 0;
    const totalHours = r?.trainingHours ?? 0;
    const confidence: RoiConfidence = (r?.confidence as RoiConfidence) ?? RoiConfidence.LOW;
    const costPerEnroll =
      r?.costPerEnrollment ?? params.costPerEnrollment ?? DEFAULTS.costPerEnrollment;
    const benefitPerC =
      r?.benefitPerCompletion ?? params.benefitPerCompletion ?? DEFAULTS.benefitPerCompletion;

    // Retention impact
    const retentionSaved = Math.max(0, turnoverBefore - turnoverAfter);
    const retentionBenefit = retentionSaved * DEFAULTS.turnoverCost;

    // Performance lift
    const perfBefore = performanceBefore._avg.score ?? 0;
    const perfAfter = performanceAfter._avg.score ?? 0;
    const perfLift = perfBefore > 0 ? +(perfAfter - perfBefore).toFixed(2) : 0;

    return {
      period: { from: range.gte, to: range.lte },
      volume: {
        enrollments,
        completed,
        inProgress,
        completionRate,
        uniqueLearners: uniqueLearnerRows.length,
        totalHours,
        avgScore: avgAssessmentScore._avg.score ? +avgAssessmentScore._avg.score.toFixed(1) : null,
      },
      financial: {
        totalCost,
        totalBenefit,
        roi,
        bcrVal,
        paybackMonths: payback,
        netBenefit: +netBenefit.toFixed(0),
        retentionBenefit,
        totalWithRetention: +(totalBenefit + retentionBenefit).toFixed(0),
        roiWithRetention: roiFormula(totalBenefit + retentionBenefit, totalCost),
        roiLabel:
          roi >= 200
            ? 'EXCEPTIONAL'
            : roi >= 100
              ? 'EXCELLENT'
              : roi >= 0
                ? 'POSITIVE'
                : 'NEGATIVE',
        status: roi >= 100 ? '🟢' : roi >= 0 ? '🟡' : '🔴',
      },
      impact: {
        perfBefore: perfBefore > 0 ? +perfBefore.toFixed(2) : null,
        perfAfter: perfAfter > 0 ? +perfAfter.toFixed(2) : null,
        perfLift,
        retentionSaved,
        avgCompetency: competencyEvolution._avg.currentLevel
          ? +competencyEvolution._avg.currentLevel.toFixed(2)
          : null,
      },
      confidence,
      assumptions: {
        costPerEnrollment: costPerEnroll,
        benefitPerCompletion: benefitPerC,
        note: confidence === 'LOW' ? '⚠️ Amostra pequena — use com cautela' : null,
      },
      narrative: buildNarrative(roi, totalBenefit, totalCost, completed),
    };
  }

  // ══════════════════════════════════════════════════════
  // IMPACT METRICS (Kirkpatrick L1–L5)
  // ══════════════════════════════════════════════════════

  async getImpactMetrics(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    const uWhere = filter.departmentId ? { user: { departmentId: filter.departmentId } } : {};

    const [
      // L1: Reaction
      surveyResponses,
      avgSurveyScore,
      // L2: Learning
      completions,
      avgAssessmentScore,
      lessonHours,
      // L3: Behaviour (PDI actions, skill evolution)
      completedActions,
      skillAvg,
      // L4: Results (performance, retention)
      avgPerf,
      prevAvgPerf,
      totalActive,
      inactiveThisPeriod,
      // L5: ROI proxy
      totalEnroll,
    ] = await Promise.all([
      // L1
      this.prisma.read.surveyResponse.count({
        where: { createdAt: { gte: range.gte }, ...uWhere },
      }),
      this.prisma.surveyResponse
        .aggregate({ where: { createdAt: { gte: range.gte }, ...uWhere }, _avg: { score: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgSurveyScore',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular média de surveys para métricas de impacto (L1)',
          });
          return { _avg: { score: null as number } };
        }),
      // L2
      this.prisma.read.enrollment.count({
        where: {
          status: EnrollmentStatus.COMPLETED,
          enrolledAt: { gte: range.gte, lte: range.lte },
          ...uWhere,
          ...(filter.courseId ? { courseId: filter.courseId } : {}),
        },
      }),
      // Mesmos achados reais de calculateRoiFull() acima — AssessmentAttempt
      // não tem `createdAt` (usar submittedAt) e LessonProgress não tem
      // `updatedAt` (usar completedAt).
      this.prisma.assessmentAttempt
        .aggregate({
          where: { submittedAt: { gte: range.gte, lte: range.lte } },
          _avg: { score: true },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgAssessmentScore',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular média de avaliações para métricas de impacto (L2)',
          });
          return { _avg: { score: null as number } };
        }),
      this.prisma.lessonProgress
        .count({ where: { completed: true, completedAt: { gte: range.gte } } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'lessonHours',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar lições concluídas para métricas de impacto (L2)',
          });
          return 0;
        }),
      // L3
      this.prisma.developmentPlanAction
        .count({
          where: {
            status: 'COMPLETED',
            completedAt: { gte: range.gte },
            plan: uWhere ? { user: uWhere.user } : {},
          },
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'completedActions',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao contar acções de PDI concluídas para métricas de impacto (L3)',
          });
          return 0;
        }),
      this.prisma.userCompetency
        .aggregate({ where: uWhere, _avg: { currentLevel: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'skillAvg',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular média de competências para métricas de impacto (L3)',
          });
          return { _avg: { currentLevel: null as number } };
        }),
      // L4
      this.prisma.performanceReview
        .aggregate({ where: { createdAt: { gte: range.gte }, ...uWhere }, _avg: { score: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgPerf',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular performance actual para métricas de impacto (L4)',
          });
          return { _avg: { score: null as number } };
        }),
      this.prisma.performanceReview
        .aggregate({ where: { createdAt: { lt: range.gte }, ...uWhere }, _avg: { score: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'prevAvgPerf',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular performance anterior para métricas de impacto (L4)',
          });
          return { _avg: { score: null as number } };
        }),
      this.prisma.read.user.count({
        where: {
          active: true,
          ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
        },
      }),
      this.prisma.read.user.count({
        where: {
          active: false,
          updatedAt: { gte: range.gte },
          ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
        },
      }),
      // L5
      this.prisma.read.enrollment.count({
        where: {
          enrolledAt: { gte: range.gte, lte: range.lte },
          ...uWhere,
          ...(filter.courseId ? { courseId: filter.courseId } : {}),
        },
      }),
    ]);

    const perfBefore = prevAvgPerf._avg.score ?? 0;
    const perfAfter = avgPerf._avg.score ?? 0;
    const perfLift = perfBefore > 0 && perfAfter > 0 ? +(perfAfter - perfBefore).toFixed(2) : null;
    const retentionRate =
      totalActive > 0 ? pct(totalActive - inactiveThisPeriod, totalActive) : null;
    const engScore = avgSurveyScore._avg.score
      ? +(avgSurveyScore._avg.score * 20).toFixed(1)
      : null; // scale to 100

    const costEst = totalEnroll * DEFAULTS.costPerEnrollment;
    const benefitEst = completions * DEFAULTS.benefitPerCompletion;

    return {
      period: { from: range.gte, to: range.lte },
      levels: {
        L1_reaction: {
          label: 'Reação & Satisfação',
          score: engScore,
          responses: surveyResponses,
          confidence: RoiConfidence.MEDIUM,
        },
        L2_learning: {
          label: 'Aprendizagem',
          completions,
          avgScore: avgAssessmentScore._avg.score
            ? +avgAssessmentScore._avg.score.toFixed(1)
            : null,
          hoursEstimated: Math.round((lessonHours * 15) / 60),
          confidence: completions >= 20 ? RoiConfidence.HIGH : RoiConfidence.MEDIUM,
        },
        L3_behaviour: {
          label: 'Mudança de Comportamento',
          idpActionsCompleted: completedActions,
          avgCompetencyLevel: skillAvg._avg.currentLevel
            ? +skillAvg._avg.currentLevel.toFixed(2)
            : null,
          confidence: RoiConfidence.MEDIUM,
        },
        L4_results: {
          label: 'Resultados',
          avgPerfBefore: perfBefore > 0 ? +perfBefore.toFixed(2) : null,
          avgPerfAfter: perfAfter > 0 ? +perfAfter.toFixed(2) : null,
          perfLift,
          retentionRate,
          confidence: perfLift !== null ? RoiConfidence.HIGH : RoiConfidence.LOW,
        },
        L5_roi: {
          label: 'ROI Financeiro',
          estimatedCost: costEst,
          estimatedBenefit: benefitEst,
          roi: roiFormula(benefitEst, costEst),
          confidence: RoiConfidence.MEDIUM,
          note: 'Baseado em estimativas padrão — configure valores reais para maior precisão',
        },
      },
      summary: {
        totalCompletions: completions,
        totalHours: Math.round((lessonHours * 15) / 60),
        highPotentials: 0,
        newHiresThisYear: await this.prisma.read.user.count({
          where: { createdAt: { gte: new Date(new Date().getFullYear(), 0, 1) }, active: true },
        }),
      },
    };
  }

  // ══════════════════════════════════════════════════════
  // RETENTION IMPACT
  // ══════════════════════════════════════════════════════

  async getRetentionImpact(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    const uWhere = filter.departmentId ? { departmentId: filter.departmentId } : {};

    const [total, active, leftInPeriod, prevLeft] = await Promise.all([
      this.prisma.read.user.count({ where: uWhere }),
      this.prisma.read.user.count({ where: { ...uWhere, active: true } }),
      this.prisma.read.user.count({
        where: { ...uWhere, exitDate: { gte: range.gte, lte: range.lte } },
      }),
      this.prisma.read.user.count({
        where: {
          ...uWhere,
          exitDate: {
            gte: new Date(range.gte.getTime() - (range.lte.getTime() - range.gte.getTime())),
            lt: range.gte,
          },
        },
      }),
    ]);

    const turnoverRate = pct(leftInPeriod, total);
    const prevTurnoverRate = pct(prevLeft, total);
    const saved = Math.max(0, prevLeft - leftInPeriod);
    const savedValue = saved * DEFAULTS.turnoverCost;

    return {
      period: { from: range.gte, to: range.lte },
      headcount: { total, active },
      turnoverRate,
      prevTurnoverRate,
      turnoverTrend: +(turnoverRate - prevTurnoverRate).toFixed(1),
      leftInPeriod,
      prevLeft,
      retentionRate: pct(active, total),
      saved,
      savedValue,
      insights:
        turnoverRate < prevTurnoverRate
          ? [
              `✅ A rotatividade reduziu ${(prevTurnoverRate - turnoverRate).toFixed(1)}% — economia estimada: ${formatKz(savedValue)}`,
            ]
          : turnoverRate > prevTurnoverRate
            ? [
                `⚠️ A rotatividade aumentou ${(turnoverRate - prevTurnoverRate).toFixed(1)}% face ao período anterior`,
              ]
            : ['Rotatividade estável'],
    };
  }

  // ══════════════════════════════════════════════════════
  // PERFORMANCE IMPACT
  // ══════════════════════════════════════════════════════

  // Compara os dois últimos ciclos com avaliações finalizadas, só com quem foi
  // avaliado em ambos. Não é monetizado: o valor em dinheiro vem das análises
  // de ROI validadas.
  async getPerformanceImpact(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    const uWhere = filter.departmentId ? { user: { departmentId: filter.departmentId } } : {};
    const finalized: Prisma.PerformanceReviewWhereInput = {
      status: ReviewStatus.FINALIZED,
      score: { not: null },
      ...uWhere,
    };

    const [cycles, highPerformers, atRisk] = await Promise.all([
      this.prisma.read.performanceReview.findMany({
        where: { ...finalized, cycle: { startDate: { lte: range.lte } } },
        select: { cycleId: true },
        distinct: ['cycleId'],
        orderBy: [{ cycle: { endDate: 'desc' } }, { cycleId: 'desc' }],
        take: 2,
      }),
      this.prisma.read.performanceReview.count({ where: { score: { gte: 4 }, ...uWhere } }),
      this.prisma.read.performanceReview.count({ where: { score: { lt: 2.5 }, ...uWhere } }),
    ]);

    const [current, previous] = cycles.map(c => c.cycleId);
    const rows =
      previous == null
        ? []
        : await this.prisma.read.performanceReview.findMany({
            where: { ...finalized, cycleId: { in: [previous, current] } },
            select: { userId: true, cycleId: true, score: true },
          });

    // Média de cada pessoa em cada ciclo (pode haver várias avaliações).
    const byUser = new Map<number, Map<number, number[]>>();
    for (const r of rows) {
      const perCycle = byUser.get(r.userId) ?? new Map<number, number[]>();
      perCycle.set(r.cycleId, [...(perCycle.get(r.cycleId) ?? []), r.score ?? 0]);
      byUser.set(r.userId, perCycle);
    }
    const avg = (v: number[]) => v.reduce((sum, n) => sum + n, 0) / v.length;
    const pairs = [...byUser.values()].flatMap(perCycle => {
      const prev = perCycle.get(previous);
      const curr = perCycle.get(current);
      return prev && curr ? [{ before: avg(prev), after: avg(curr) }] : [];
    });

    const compared = pairs.length;
    const perfBefore = compared ? +avg(pairs.map(p => p.before)).toFixed(2) : null;
    const perfAfter = compared ? +avg(pairs.map(p => p.after)).toFixed(2) : null;
    const lift =
      perfBefore != null && perfAfter != null ? +(perfAfter - perfBefore).toFixed(2) : null;
    const liftPct = lift != null && perfBefore > 0 ? pct(lift, perfBefore) : null;

    return {
      period: { from: range.gte, to: range.lte },
      before: perfBefore,
      after: perfAfter,
      lift,
      liftPct,
      compared,
      highPerformers,
      atRisk,
      confidence: confidenceLevel(compared, lift !== null ? 2 : 0),
      insights:
        lift === null
          ? ['Sem dados comparativos suficientes']
          : lift > 0
            ? [`✅ Performance melhorou ${lift} pts (${liftPct}%) em ${compared} colaborador(es)`]
            : lift < 0
              ? [`⚠️ Performance diminuiu ${Math.abs(lift)} pts face ao ciclo anterior`]
              : ['Performance estável face ao ciclo anterior'],
    };
  }

  // ══════════════════════════════════════════════════════
  // LEARNING IMPACT
  // ══════════════════════════════════════════════════════

  async getLearningImpact(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    const uWhere = filter.departmentId ? { user: { departmentId: filter.departmentId } } : {};
    const where: Prisma.EnrollmentWhereInput = {
      enrolledAt: { gte: range.gte, lte: range.lte },
      ...uWhere,
      ...(filter.courseId ? { courseId: filter.courseId } : {}),
    };

    const [
      total,
      completed,
      inProgress,
      cancelled,
      topCourses,
      mandatoryRate,
      avgCompetencyBefore,
      avgCompetencyAfter,
    ] = await Promise.all([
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
      // Top courses by completions
      this.prisma.enrollment
        .groupBy({
          by: ['courseId'],
          where: { ...where, status: EnrollmentStatus.COMPLETED },
          _count: { id: true },
          orderBy: { _count: { id: 'desc' } },
          take: 5,
        })
        .then(async rows => {
          const ids = rows.map(r => r.courseId);
          const courses = await this.prisma.read.course.findMany({
            where: { id: { in: ids } },
            select: { id: true, title: true, category: true },
          });
          const cMap = new Map(courses.map(c => [c.id, c]));
          return rows.map(r => ({ course: cMap.get(r.courseId), completions: r._count.id }));
        }),
      this.prisma.enrollment
        .count({
          where: {
            course: { mandatory: true },
            status: EnrollmentStatus.COMPLETED,
            ...uWhere,
          },
        })
        .then(async mandC => {
          const mandT = await this.prisma.enrollment
            .count({ where: { course: { mandatory: true }, ...uWhere } })
            .catch(e => {
              this.logger.warn({
                departmentId: filter.departmentId,
                metric: 'mandatoryTotal',
                err: { message: e instanceof Error ? e.message : String(e) },
                msg: 'Falha ao contar total de matrículas obrigatórias para impacto de aprendizagem',
              });
              return 0;
            });
          return pct(mandC, mandT);
        })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'mandatoryRate',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular taxa de conclusão de formações obrigatórias',
          });
          return 0;
        }),
      this.prisma.userCompetency
        .aggregate({ where: uWhere, _avg: { currentLevel: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgCompetencyBefore',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular nível médio de competência actual para impacto de aprendizagem',
          });
          return { _avg: { currentLevel: null as number } };
        }),
      this.prisma.userCompetency
        .aggregate({ where: uWhere, _avg: { targetLevel: true } })
        .catch(e => {
          this.logger.warn({
            departmentId: filter.departmentId,
            metric: 'avgCompetencyAfter',
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao calcular nível médio de competência alvo para impacto de aprendizagem',
          });
          return { _avg: { targetLevel: null as number } };
        }),
    ]);

    const completionRate = pct(completed, total);
    const hoursEstimated = Math.round(completed * 2); // ~2h avg course
    const costEstimated = total * DEFAULTS.costPerEnrollment;
    const benefitEst = completed * DEFAULTS.benefitPerCompletion;

    return {
      period: { from: range.gte, to: range.lte },
      volume: { total, completed, inProgress, cancelled, completionRate },
      quality: {
        mandatoryCompliance: mandatoryRate,
        avgCompetencyLevel: avgCompetencyBefore._avg.currentLevel
          ? +avgCompetencyBefore._avg.currentLevel.toFixed(2)
          : null,
        targetCompetencyLevel: avgCompetencyAfter._avg.targetLevel
          ? +avgCompetencyAfter._avg.targetLevel.toFixed(2)
          : null,
      },
      financial: {
        costEstimated,
        benefitEstimated: benefitEst,
        roi: roiFormula(benefitEst, costEstimated),
        hoursEstimated,
      },
      topCourses,
      insights: this.buildLearningInsights(completionRate, mandatoryRate),
    };
  }

  // ══════════════════════════════════════════════════════
  // WHAT-IF SIMULATOR
  // ══════════════════════════════════════════════════════

  async simulateWhatIf(dto: WhatIfDto) {
    const currentEnrollments = await this.prisma.read.enrollment.count();
    const currentCompleted = await this.prisma.read.enrollment.count({
      where: { status: EnrollmentStatus.COMPLETED },
    });

    const targetEnrollments = dto.targetEnrollments ?? currentEnrollments;
    const costPerEnroll = dto.costPerEnrollment ?? DEFAULTS.costPerEnrollment;
    const benefitPerC = dto.benefitPerCompletion ?? DEFAULTS.benefitPerCompletion;

    const currentRate = pct(currentCompleted, currentEnrollments);
    const targetCompletions = Math.round(targetEnrollments * (dto.targetCompletionRate / 100));
    const currentCost = currentEnrollments * costPerEnroll;
    const currentBenefit = currentCompleted * benefitPerC;
    const projectedCost = targetEnrollments * costPerEnroll;
    const projectedBenefit = targetCompletions * benefitPerC;

    const currentRoi = roiFormula(currentBenefit, currentCost);
    const projectedRoi = roiFormula(projectedBenefit, projectedCost);
    const roiLift = +(projectedRoi - currentRoi).toFixed(1);
    const benefitDelta = projectedBenefit - currentBenefit;

    return {
      current: {
        enrollments: currentEnrollments,
        completions: currentCompleted,
        completionRate: currentRate,
        cost: currentCost,
        benefit: currentBenefit,
        roi: currentRoi,
      },
      projected: {
        enrollments: targetEnrollments,
        completions: targetCompletions,
        completionRate: dto.targetCompletionRate,
        cost: projectedCost,
        benefit: projectedBenefit,
        roi: projectedRoi,
      },
      delta: {
        completionRateDelta: +(dto.targetCompletionRate - currentRate).toFixed(1),
        roiLift,
        benefitDelta,
        costDelta: +(projectedCost - currentCost).toFixed(0),
      },
      narrative:
        roiLift > 0
          ? `Aumentar a taxa de conclusão para ${dto.targetCompletionRate}% geraria um ROI de ${projectedRoi}% (+${roiLift}pts), com benefício adicional estimado de ${formatKz(benefitDelta)}.`
          : `A alteração projectada resultaria numa redução de ROI para ${projectedRoi}% (${roiLift}pts).`,
    };
  }

  // ══════════════════════════════════════════════════════
  // EXECUTIVE DASHBOARD
  // ══════════════════════════════════════════════════════

  async getExecutiveDashboard(filter: RoiFilterDto = {}) {
    const [roi, retention, performance, learning, analysisOverview] = await Promise.all([
      this.calculateRoiFull(filter, {}),
      this.getRetentionImpact(filter),
      this.getPerformanceImpact(filter),
      this.getLearningImpact(filter),
      this.getRoiAnalysisOverview(filter),
    ]);

    // O ROI total vem só das análises aprovadas; a estimativa por inscrições
    // (`roi.financial`) fica nos cartões de formação.
    const {
      count: validatedAnalyses,
      benefit: totalBenefit,
      cost: totalCost,
    } = analysisOverview.validated;
    const overallRoi = roiFormula(totalBenefit, totalCost);
    const narrative = buildValidatedNarrative(totalBenefit, totalCost, validatedAnalyses);
    const trainingCost = roi.financial.totalCost ?? 0;
    const costPerLearner =
      roi.volume.uniqueLearners > 0 ? +(trainingCost / roi.volume.uniqueLearners).toFixed(2) : null;
    const costPerHour =
      roi.volume.totalHours > 0 ? +(trainingCost / roi.volume.totalHours).toFixed(2) : null;

    const alerts = [...analysisOverview.alerts];
    if (validatedAnalyses > 0 && overallRoi < 0)
      alerts.push({
        severity: 'HIGH',
        message: 'ROI das análises validadas negativo — rever investimento',
      });
    if (retention.turnoverRate > 15)
      alerts.push({
        severity: 'HIGH',
        message: `Rotatividade elevada: ${retention.turnoverRate}%`,
      });
    if (performance.lift !== null && performance.lift < 0)
      alerts.push({ severity: 'MEDIUM', message: 'Performance organizacional a deteriorar' });

    return {
      period:
        filter.from && filter.to ? { from: filter.from, to: filter.to } : { label: 'Último ano' },
      headline: {
        validatedAnalyses,
        overallRoi,
        totalBenefit,
        totalCost,
        costPerLearner,
        costPerHour,
        impactedEmployees: roi.volume.uniqueLearners,
        activeMeasuring: analysisOverview.activeMeasuring,
        positiveRoiInitiatives: analysisOverview.positive,
        negativeOrIndeterminateInitiatives: analysisOverview.negativeOrInsufficient,
        status: overallRoi >= 100 ? '🟢' : overallRoi >= 0 ? '🟡' : '🔴',
        narrative,
      },
      domains: {
        learning: {
          roi: roi.volume.completed > 0 ? roi.financial.roi : 0,
          completions: roi.volume.completed,
          cost: roi.financial.totalCost,
        },
        retention: { savedValue: retention.savedValue, turnoverRate: retention.turnoverRate },
        performance: {
          lift: performance.lift,
          compared: performance.compared,
        },
      },
      // Segmentação e evolução vêm das análises formais de ROI (secção 2 do
      // spec) — começam vazias até o RH criar a primeira "Nova Análise de
      // ROI"; não se inventa segmentação a partir do cálculo agregado de
      // cursos acima, que não tem departamento/tipo de iniciativa fiável.
      byDepartment: analysisOverview.byDepartment,
      byUnit: analysisOverview.byUnit,
      byInitiativeType: analysisOverview.byType,
      roiEvolution: analysisOverview.evolution,
      topInitiatives: analysisOverview.top10,
      topInsights: [
        narrative,
        ...(retention.insights ?? []),
        ...(performance.insights ?? []),
        ...(learning.insights ?? []),
      ].slice(0, 5),
      alerts,
      confidence: roi.confidence,
    };
  }

  // ══════════════════════════════════════════════════════
  // ANÁLISES DE ROI — agregados para a Visão Geral (docs/roi-impact.md §1)
  // ══════════════════════════════════════════════════════

  async getRoiAnalysisOverview(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    const analyses = await this.prisma.read.roiAnalysis.findMany({
      where: {
        createdAt: { gte: range.gte, lte: range.lte },
        ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
      },
    });

    const activeMeasuring = analyses.filter(a => a.status === 'EM_MEDICAO').length;
    const positive = analyses.filter(a => a.roiPercent != null && a.roiPercent > 0).length;
    const insufficientCount = analyses.filter(a => a.status === 'DADOS_INSUFICIENTES').length;
    const negativeOrInsufficient = analyses.filter(
      a => a.status === 'DADOS_INSUFICIENTES' || (a.roiPercent != null && a.roiPercent <= 0),
    ).length;

    const byType = groupAvgRoi(analyses, a => a.initiativeType);
    const byDepartment = groupAvgRoi(analyses, a => a.departmentId);
    const byUnit = groupAvgRoi(analyses, a => a.unit);
    const evolution = groupAvgRoi(analyses, a => a.createdAt.toISOString().slice(0, 7));

    const top10Source = [...analyses]
      .filter(a => a.computedBenefit != null)
      .sort((a, b) => (b.computedBenefit ?? 0) - (a.computedBenefit ?? 0))
      .slice(0, 10);
    const top10 = await Promise.all(
      top10Source.map(async a => ({
        id: a.id,
        name: a.name,
        initiativeType: a.initiativeType,
        initiative:
          (await this.analysisSvc.resolveInitiative(a.initiativeType, a.initiativeId))?.label ??
          null,
        roiPercent: a.roiPercent,
        computedBenefit: a.computedBenefit,
      })),
    );

    const expensiveNoReturn = analyses.filter(
      a =>
        a.status === 'DADOS_INSUFICIENTES' &&
        [a.costDirect, a.costIndirect, a.costOpportunity].some(v => (v ?? 0) > 0),
    ).length;

    const approved: RoiAnalysisStatus[] = [RoiAnalysisStatus.VALIDADO, RoiAnalysisStatus.REVISTO];
    const validatedRows = analyses.filter(
      a => approved.includes(a.status) && a.computedBenefit != null && a.computedCost != null,
    );
    const validated = {
      count: validatedRows.length,
      benefit: validatedRows.reduce((sum, a) => sum + (a.computedBenefit ?? 0), 0),
      cost: validatedRows.reduce((sum, a) => sum + (a.computedCost ?? 0), 0),
    };

    const alerts: { severity: string; message: string }[] = [];
    if (insufficientCount > 0)
      alerts.push({
        severity: 'MEDIUM',
        message: `${insufficientCount} análise(s) de ROI com dados insuficientes para calcular`,
      });
    if (expensiveNoReturn > 0)
      alerts.push({
        severity: 'HIGH',
        message: `${expensiveNoReturn} iniciativa(s) com custo registado e sem retorno demonstrado`,
      });

    return {
      total: analyses.length,
      activeMeasuring,
      positive,
      negativeOrInsufficient,
      byType,
      byDepartment,
      byUnit,
      evolution,
      top10,
      alerts,
      validated,
    };
  }

  // ══════════════════════════════════════════════════════
  // PROGRAM LIBRARY (ranked by ROI)
  // ══════════════════════════════════════════════════════

  async getProgramLibrary(filter: RoiFilterDto = {}) {
    const range = dateRange(filter);
    // filter.departmentId/courseId eram aceites pelo DTO mas nunca usados
    // aqui — a "biblioteca de programas" ignorava-os silenciosamente,
    // devolvendo sempre todos os cursos independentemente do filtro pedido.
    const uWhere = filter.departmentId ? { user: { departmentId: filter.departmentId } } : {};
    const courseFilter = filter.courseId ? { courseId: filter.courseId } : {};

    const courseStats = await this.prisma.read.enrollment.groupBy({
      by: ['courseId'],
      where: { enrolledAt: { gte: range.gte, lte: range.lte }, ...uWhere, ...courseFilter },
      _count: { id: true },
    });

    const completedStats = await this.prisma.read.enrollment.groupBy({
      by: ['courseId'],
      where: {
        status: EnrollmentStatus.COMPLETED,
        enrolledAt: { gte: range.gte, lte: range.lte },
        ...uWhere,
        ...courseFilter,
      },
      _count: { id: true },
    });

    const courseIds = courseStats.map(c => c.courseId);
    const courses = await this.prisma.read.course.findMany({
      where: { id: { in: courseIds } },
      select: { id: true, title: true, category: true, workloadHours: true, mandatory: true },
    });

    const completedMap = new Map(completedStats.map(c => [c.courseId, c._count.id]));
    const cMap = new Map(courses.map(c => [c.id, c]));

    const programs = courseStats
      .map(s => {
        const completions = completedMap.get(s.courseId) ?? 0;
        const enrollments = s._count.id;
        const completionRate = pct(completions, enrollments);
        const cost = enrollments * DEFAULTS.costPerEnrollment;
        const benefit = completions * DEFAULTS.benefitPerCompletion;
        const roi = roiFormula(benefit, cost);
        return {
          course: cMap.get(s.courseId),
          enrollments,
          completions,
          completionRate,
          cost,
          benefit,
          roi,
          bcr: bcr(benefit, cost),
          rank: roi,
        };
      })
      .sort((a, b) => b.roi - a.roi);

    return {
      programs,
      total: programs.length,
      avgRoi: programs.length
        ? +(programs.reduce((s, p) => s + p.roi, 0) / programs.length).toFixed(1)
        : 0,
      topByRoi: programs.slice(0, 5),
      bottomByRoi: [...programs].sort((a, b) => a.roi - b.roi).slice(0, 3),
    };
  }

  // ══════════════════════════════════════════════════════
  // HELPERS
  // ══════════════════════════════════════════════════════

  private buildLearningInsights(completionRate: number, mandatoryRate: number): string[] {
    const out = [];
    if (completionRate >= 80) out.push(`✅ Taxa de conclusão excelente: ${completionRate}%`);
    else if (completionRate >= 60)
      out.push(`Taxa de conclusão aceitável: ${completionRate}% — há margem de melhoria`);
    else out.push(`⚠️ Taxa de conclusão baixa: ${completionRate}% — rever conteúdo e metodologia`);
    if (mandatoryRate < 80)
      out.push(`⚠️ Conformidade de formações obrigatórias abaixo de 80%: ${mandatoryRate}%`);
    return out;
  }
}
