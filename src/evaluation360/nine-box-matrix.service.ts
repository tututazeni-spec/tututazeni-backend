// ============================================================
// INNOVA — MATRIZ 9 BOX — SERVIÇO (leitura + classificação)
// Reúne os indicadores reais do Performance Management (avaliação aprovada,
// objectivos do ciclo, competências avaliadas e factores de potencial) e
// classifica cada colaborador com o motor de nine-box-engine.ts. Só lê.
//
// Regras: um colaborador só é classificado com a avaliação aprovada
// (PUBLISHED/FINALIZED) do gestor; só conta uma avaliação por pessoa (a do
// ciclo mais recente do período, nunca misturando ciclos); quem não tem dados
// suficientes fica fora das 9 categorias, com a razão.
// ============================================================

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { ActiveNineBoxConfig, NineBoxConfigService } from './nine-box-config.service';
import {
  ALL_BOXES,
  BOX_LABELS,
  BoxKey,
  Classification,
  INSUFFICIENT_REASON_LABEL,
  InsufficientReason,
  NineBoxConfig,
  classify,
  computePerformance,
  computePotential,
} from './nine-box-engine';
import { NineBoxMatrixQueryDto } from './evaluation360.dto';

const APPROVED_STATUSES = ['PUBLISHED', 'FINALIZED'] as const;

export interface NineBoxEmployee {
  userId: number;
  fullName: string;
  department: string | null;
  position: string | null;
  cycleId: number | null;
  classification: Classification | null;
  insufficientReason: InsufficientReason | null;
  insufficientLabel: string | null;
}

export interface NineBoxCard {
  box: BoxKey;
  label: string;
  performance: 'LOW' | 'MID' | 'HIGH';
  potential: 'LOW' | 'MID' | 'HIGH';
  count: number;
  /** % sobre os colaboradores classificados (0-100, 1 casa decimal). */
  percentage: number;
  /** Variação de contagem face ao período anterior; null sem período anterior. */
  delta: number | null;
}

export interface NineBoxMatrixResult {
  period: { cycleIds: number[]; cycleNames: string[]; previousCycleName: string | null };
  cards: NineBoxCard[];
  totals: { eligible: number; classified: number; insufficient: number };
  insufficientByReason: { reason: InsufficientReason; label: string; count: number }[];
  thresholds: NineBoxConfig['thresholds'];
  /** Versão e pesos (%) em vigor — o que explica a classificação mostrada. */
  config: { version: number; percent: ActiveNineBoxConfig['percent'] };
  lastUpdated: string | null;
}

@Injectable()
export class NineBoxMatrixService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly configs: NineBoxConfigService,
  ) {}

  /** Ciclos de avaliação disponíveis para o filtro de período. */
  async listPeriods() {
    const cycles = await this.prisma.performanceCycle.findMany({
      where: { status: { in: ['ACTIVE', 'CLOSED'] } },
      orderBy: { endDate: 'desc' },
      select: { id: true, name: true, type: true, status: true, startDate: true, endDate: true },
    });
    return cycles;
  }

  async getMatrix(query: NineBoxMatrixQueryDto): Promise<NineBoxMatrixResult> {
    const active = await this.configs.getActive();
    const config = active.config;
    const cycles = await this.resolveCycles(query);
    const cycleIds = cycles.map(c => c.id);
    const employees = await this.classifyEmployees(cycleIds, query.departmentId, config);

    // Período anterior: só faz sentido quando se analisa um único ciclo.
    let previous: { id: number; name: string } | null = null;
    let previousCounts: Map<BoxKey, number> | null = null;
    if (cycles.length === 1) {
      previous =
        (await this.prisma.performanceCycle.findFirst({
          where: { status: { in: ['ACTIVE', 'CLOSED'] }, endDate: { lt: cycles[0].endDate } },
          orderBy: { endDate: 'desc' },
          select: { id: true, name: true },
        })) ?? null;
      if (previous) {
        const prevEmployees = await this.classifyEmployees(
          [previous.id],
          query.departmentId,
          config,
        );
        previousCounts = countByBox(prevEmployees);
      }
    }

    const counts = countByBox(employees);
    const classified = employees.filter(e => e.classification).length;
    const cards: NineBoxCard[] = ALL_BOXES.map(box => {
      const [performance, potential] = box.split('_') as [
        NineBoxCard['performance'],
        NineBoxCard['potential'],
      ];
      const count = counts.get(box) ?? 0;
      return {
        box,
        label: BOX_LABELS[box],
        performance,
        potential,
        count,
        percentage: classified > 0 ? Math.round((count / classified) * 1000) / 10 : 0,
        delta: previousCounts ? count - (previousCounts.get(box) ?? 0) : null,
      };
    });

    const reasonCounts = new Map<InsufficientReason, number>();
    for (const e of employees)
      if (e.insufficientReason)
        reasonCounts.set(e.insufficientReason, (reasonCounts.get(e.insufficientReason) ?? 0) + 1);

    const lastReview = cycleIds.length
      ? await this.prisma.performanceReview.aggregate({
          where: {
            cycleId: { in: cycleIds },
            type: 'MANAGER',
            status: { in: [...APPROVED_STATUSES] },
          },
          _max: { updatedAt: true },
        })
      : null;

    return {
      period: {
        cycleIds,
        cycleNames: cycles.map(c => c.name),
        previousCycleName: previous?.name ?? null,
      },
      cards,
      totals: {
        eligible: employees.length,
        classified,
        insufficient: employees.length - classified,
      },
      insufficientByReason: [...reasonCounts.entries()].map(([reason, count]) => ({
        reason,
        label: INSUFFICIENT_REASON_LABEL[reason],
        count,
      })),
      thresholds: config.thresholds,
      config: { version: active.version, percent: active.percent },
      lastUpdated: lastReview?._max.updatedAt?.toISOString() ?? null,
    };
  }

  /**
   * Lista de colaboradores de uma categoria (`box`) ou, com `box = 'INSUFFICIENT'`,
   * dos que ficaram fora das 9 categorias. Os totais batem com os cartões
   * porque usa exactamente a mesma classificação.
   */
  async getEmployees(
    query: NineBoxMatrixQueryDto,
    box: BoxKey | 'INSUFFICIENT',
    actorId: number,
  ): Promise<NineBoxEmployee[]> {
    const config = (await this.configs.getActive()).config;
    const cycles = await this.resolveCycles(query);
    const employees = await this.classifyEmployees(
      cycles.map(c => c.id),
      query.departmentId,
      config,
    );
    const list = employees
      .filter(e => (box === 'INSUFFICIENT' ? !e.classification : e.classification?.box === box))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'pt'));

    // Lista identifica colaboradores com pontuações: o acesso fica registado.
    await this.audit.log({
      action: 'NINE_BOX_EMPLOYEES_VIEWED',
      entity: 'NineBox',
      userId: actorId,
      metadata: { box, filters: query, count: list.length },
    });
    return list;
  }

  /**
   * Guarda a classificação actual (snapshot) dos colaboradores classificados
   * dos ciclos do período. Só cria linha nova quando algo mudou (posição,
   * pontuações ou versão dos pesos) — o histórico regista alterações, não
   * cada cálculo. Chamada explícita (nunca numa leitura).
   */
  async saveSnapshot(query: NineBoxMatrixQueryDto, actorId: number) {
    const cycles = await this.resolveCycles(query);
    const result = await this.snapshotCycles(
      cycles.map(c => c.id),
      query.departmentId,
    );
    await this.audit.log({
      action: 'NINE_BOX_SNAPSHOT_SAVED',
      entity: 'NineBox',
      userId: actorId,
      metadata: { filters: query, ...result },
    });
    return result;
  }

  /**
   * Núcleo do snapshot, sem auditoria nem contexto de pedido: serve tanto a
   * gravação manual como o recálculo automático (eventos/varrimento).
   */
  async snapshotCycles(cycleIds: number[], departmentId?: number) {
    const active = await this.configs.getActive();
    const employees = cycleIds.length
      ? await this.classifyEmployees(cycleIds, departmentId, active.config)
      : [];
    const classified = employees.filter(e => e.classification && e.cycleId !== null);
    const userIds = classified.map(e => e.userId);
    const classifiedCycleIds = [...new Set(classified.map(e => e.cycleId as number))];

    const existing = userIds.length
      ? await this.prisma.nineBoxClassification.findMany({
          where: { userId: { in: userIds }, cycleId: { in: classifiedCycleIds } },
          orderBy: { calculatedAt: 'desc' },
        })
      : [];
    const latest = new Map<string, (typeof existing)[number]>();
    for (const row of existing) {
      const key = `${row.userId}_${row.cycleId}`;
      if (!latest.has(key)) latest.set(key, row);
    }

    const toCreate: Prisma.NineBoxClassificationCreateManyInput[] = [];
    for (const e of classified) {
      const c = e.classification!;
      const prev = latest.get(`${e.userId}_${e.cycleId}`);
      const unchanged =
        prev &&
        prev.box === c.box &&
        prev.configVersion === active.version &&
        Math.abs(prev.performanceScore - c.performance) < 0.05 &&
        Math.abs(prev.potentialScore - c.potential) < 0.05;
      if (unchanged) continue;
      toCreate.push({
        userId: e.userId,
        cycleId: e.cycleId as number,
        configVersion: active.version,
        performanceScore: c.performance,
        potentialScore: c.potential,
        box: c.box,
        performanceSources: c.performanceSources,
        potentialSources: c.potentialSources,
      });
    }
    if (toCreate.length) await this.prisma.nineBoxClassification.createMany({ data: toCreate });

    return {
      configVersion: active.version,
      saved: toCreate.length,
      unchanged: classified.length - toCreate.length,
    };
  }

  /** Evolução de um colaborador entre períodos (acesso registado em auditoria). */
  async getHistory(userId: number, actorId: number) {
    const rows = await this.prisma.nineBoxClassification.findMany({
      where: { userId },
      orderBy: { calculatedAt: 'asc' },
    });
    const cycles = rows.length
      ? await this.prisma.performanceCycle.findMany({
          where: { id: { in: [...new Set(rows.map(r => r.cycleId))] } },
          select: { id: true, name: true },
        })
      : [];
    const names = new Map(cycles.map(c => [c.id, c.name]));
    await this.audit.log({
      action: 'NINE_BOX_HISTORY_VIEWED',
      entity: 'NineBox',
      entityId: userId,
      userId: actorId,
      metadata: { count: rows.length },
    });
    return rows.map(r => ({
      id: r.id,
      cycleId: r.cycleId,
      cycleName: names.get(r.cycleId) ?? `Ciclo ${r.cycleId}`,
      box: r.box,
      label: BOX_LABELS[r.box as BoxKey] ?? r.box,
      performance: r.performanceScore,
      potential: r.potentialScore,
      configVersion: r.configVersion,
      calculatedAt: r.calculatedAt.toISOString(),
    }));
  }

  // ── Período ────────────────────────────────────────────────
  private async resolveCycles(query: NineBoxMatrixQueryDto) {
    const select = { id: true, name: true, startDate: true, endDate: true } as const;
    const base: Prisma.PerformanceCycleWhereInput = { status: { in: ['ACTIVE', 'CLOSED'] } };

    if (query.cycleId) {
      const one = await this.prisma.performanceCycle.findFirst({
        where: { ...base, id: query.cycleId },
        select,
      });
      return one ? [one] : [];
    }

    let from: Date | undefined;
    let to: Date | undefined;
    if (query.from || query.to) {
      from = query.from ? new Date(query.from) : undefined;
      to = query.to ? new Date(query.to) : undefined;
    } else if (query.year) {
      const startMonth = query.semester === 2 ? 6 : 0;
      const endMonth = query.semester === 1 ? 6 : 12;
      from = new Date(Date.UTC(query.year, startMonth, 1));
      to = new Date(Date.UTC(query.year, endMonth, 1) - 1);
    }

    if (from || to) {
      return this.prisma.performanceCycle.findMany({
        where: { ...base, endDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
        orderBy: { endDate: 'desc' },
        select,
      });
    }

    // Sem filtro: o ciclo mais recente.
    const latest = await this.prisma.performanceCycle.findFirst({
      where: base,
      orderBy: { endDate: 'desc' },
      select,
    });
    return latest ? [latest] : [];
  }

  // ── Classificação ──────────────────────────────────────────
  private async classifyEmployees(
    cycleIds: number[],
    departmentId: number | undefined,
    config: NineBoxConfig,
  ): Promise<NineBoxEmployee[]> {
    const users = await this.prisma.user.findMany({
      where: { active: true, ...(departmentId ? { departmentId } : {}) },
      select: {
        id: true,
        fullName: true,
        department: { select: { name: true } },
        position: { select: { name: true } },
      },
    });
    if (users.length === 0) return [];
    const userIds = users.map(u => u.id);

    const cycleOrder = new Map<number, number>();
    const cycleRows = cycleIds.length
      ? await this.prisma.performanceCycle.findMany({
          where: { id: { in: cycleIds } },
          select: { id: true, startDate: true, endDate: true, scoreScale: true },
          orderBy: { endDate: 'desc' },
        })
      : [];
    cycleRows.forEach((c, i) => cycleOrder.set(c.id, i));
    const scaleByCycle = new Map(cycleRows.map(c => [c.id, c.scoreScale || 5]));
    const cycleDates = new Map(cycleRows.map(c => [c.id, { start: c.startDate, end: c.endDate }]));

    const reviews = cycleIds.length
      ? await this.prisma.performanceReview.findMany({
          where: { cycleId: { in: cycleIds }, userId: { in: userIds }, type: 'MANAGER' },
          select: {
            id: true,
            userId: true,
            cycleId: true,
            status: true,
            score: true,
            potentialScore: true,
            learningAgilityScore: true,
            adaptabilityScore: true,
            responsibilityReadinessScore: true,
            futureRoleReadinessScore: true,
          },
        })
      : [];

    // Uma avaliação por colaborador: prefere aprovada; entre iguais, o ciclo
    // mais recente do período (nunca se misturam ciclos no mesmo cálculo).
    const pick = new Map<number, (typeof reviews)[number]>();
    for (const r of reviews) {
      const cur = pick.get(r.userId);
      if (!cur) {
        pick.set(r.userId, r);
        continue;
      }
      const rApproved = isApproved(r.status);
      const cApproved = isApproved(cur.status);
      if (rApproved !== cApproved) {
        if (rApproved) pick.set(r.userId, r);
        continue;
      }
      // índice menor = ciclo mais recente
      if ((cycleOrder.get(r.cycleId) ?? 99) < (cycleOrder.get(cur.cycleId) ?? 99))
        pick.set(r.userId, r);
    }

    const approved = [...pick.values()].filter(r => isApproved(r.status));
    const approvedIds = approved.map(r => r.id);

    const compEvals = approvedIds.length
      ? await this.prisma.competencyEvaluation.findMany({
          where: { reviewId: { in: approvedIds } },
          select: { reviewId: true, competencyId: true, evaluatedLevel: true },
        })
      : [];
    const leadershipIds = compEvals.length
      ? new Set(
          (
            await this.prisma.competency.findMany({
              where: {
                id: { in: [...new Set(compEvals.map(e => e.competencyId))] },
                category: 'LEADERSHIP',
              },
              select: { id: true },
            })
          ).map(c => c.id),
        )
      : new Set<number>();
    const compByReview = new Map<number, { all: number[]; leadership: number[] }>();
    for (const e of compEvals) {
      const acc = compByReview.get(e.reviewId) ?? { all: [], leadership: [] };
      acc.all.push(e.evaluatedLevel);
      if (leadershipIds.has(e.competencyId)) acc.leadership.push(e.evaluatedLevel);
      compByReview.set(e.reviewId, acc);
    }

    // Objectivos do ciclo (Performance Management): progresso ponderado.
    const goals = approved.length
      ? await this.prisma.performanceGoal.findMany({
          where: {
            userId: { in: approved.map(r => r.userId) },
            cycleId: { in: cycleIds },
          },
          select: { userId: true, cycleId: true, progress: true, weight: true },
        })
      : [];
    const goalAgg = new Map<string, { total: number; weight: number }>();
    for (const g of goals) {
      const key = `${g.userId}_${g.cycleId}`;
      const acc = goalAgg.get(key) ?? { total: 0, weight: 0 };
      acc.total += g.progress * g.weight;
      acc.weight += g.weight;
      goalAgg.set(key, acc);
    }

    // Produtividade: entrega dos OKRs individuais (Objective, não rascunho) cujo
    // ciclo OKR se sobrepõe ao período da avaliação — progresso ponderado.
    const okrObjectives = approved.length
      ? await this.prisma.objective.findMany({
          where: {
            ownerId: { in: approved.map(r => r.userId) },
            status: { not: 'DRAFT' },
            deletedAt: null,
            cycle: { deletedAt: null },
          },
          select: {
            ownerId: true,
            progress: true,
            weight: true,
            cycle: { select: { startDate: true, endDate: true } },
          },
        })
      : [];
    const productivityOf = (userId: number, cycleId: number): number | null => {
      const win = cycleDates.get(cycleId);
      if (!win) return null;
      let total = 0;
      let weight = 0;
      for (const o of okrObjectives) {
        if (o.ownerId !== userId) continue;
        if (o.cycle.startDate > win.end || o.cycle.endDate < win.start) continue;
        total += o.progress * o.weight;
        weight += o.weight;
      }
      return weight > 0 ? total / weight : null;
    };

    // Evolução de competências: variação do nível médio avaliado face à
    // avaliação aprovada anterior do mesmo colaborador (sem anterior → sem dado).
    const earlier = approved.length
      ? await this.prisma.performanceReview.findMany({
          where: {
            userId: { in: approved.map(r => r.userId) },
            type: 'MANAGER',
            status: { in: [...APPROVED_STATUSES] },
            id: { notIn: approvedIds },
          },
          select: { id: true, userId: true, cycle: { select: { endDate: true } } },
        })
      : [];
    const previousReviewOf = new Map<number, number>();
    for (const r of approved) {
      const end = cycleDates.get(r.cycleId)?.end;
      if (!end) continue;
      const prev = earlier
        .filter(p => p.userId === r.userId && p.cycle.endDate < end)
        .sort((a, b) => b.cycle.endDate.getTime() - a.cycle.endDate.getTime())[0];
      if (prev) previousReviewOf.set(r.userId, prev.id);
    }
    const prevEvals = previousReviewOf.size
      ? await this.prisma.competencyEvaluation.findMany({
          where: { reviewId: { in: [...previousReviewOf.values()] } },
          select: { reviewId: true, evaluatedLevel: true },
        })
      : [];
    const prevLevels = new Map<number, number[]>();
    for (const e of prevEvals) {
      const arr = prevLevels.get(e.reviewId) ?? [];
      arr.push(e.evaluatedLevel);
      prevLevels.set(e.reviewId, arr);
    }
    const evolutionOf = (userId: number, current: number[] | undefined): number | null => {
      const prevId = previousReviewOf.get(userId);
      const before = prevId ? prevLevels.get(prevId) : undefined;
      if (!current?.length || !before?.length) return null;
      // 50 = sem variação; +2 níveis de média = 100; -2 = 0.
      return clamp100(50 + (avg(current) - avg(before)) * 25);
    };

    return users.map((u): NineBoxEmployee => {
      const base = {
        userId: u.id,
        fullName: u.fullName,
        department: u.department?.name ?? null,
        position: u.position?.name ?? null,
      };
      const review = pick.get(u.id);
      const insufficient = (reason: InsufficientReason): NineBoxEmployee => ({
        ...base,
        cycleId: review?.cycleId ?? null,
        classification: null,
        insufficientReason: reason,
        insufficientLabel: INSUFFICIENT_REASON_LABEL[reason],
      });

      if (!review) return insufficient('NO_REVIEW');
      if (!isApproved(review.status)) return insufficient('REVIEW_NOT_APPROVED');

      const scale = scaleByCycle.get(review.cycleId) ?? 5;
      const comps = compByReview.get(review.id);
      const goal = goalAgg.get(`${u.id}_${review.cycleId}`);

      const perf = computePerformance(
        {
          formal: review.score === null ? null : (review.score / scale) * 100,
          objectives: goal && goal.weight > 0 ? goal.total / goal.weight : null,
          productivity: productivityOf(u.id, review.cycleId),
          competencies: comps?.all.length ? (avg(comps.all) / 5) * 100 : null,
        },
        config,
      );
      if (!perf) return insufficient('NO_PERFORMANCE_DATA');

      const future = [review.futureRoleReadinessScore, review.responsibilityReadinessScore].filter(
        (v): v is number => v !== null,
      );
      const pot = computePotential(
        {
          learning: pct5(review.learningAgilityScore),
          adaptability: pct5(review.adaptabilityScore),
          leadership: comps?.leadership.length ? (avg(comps.leadership) / 5) * 100 : null,
          futureRoles: future.length ? (avg(future) / 5) * 100 : null,
          competencyEvolution: evolutionOf(u.id, comps?.all),
          overall: pct5(review.potentialScore),
        },
        config,
      );
      if (!pot) return insufficient('NO_POTENTIAL_DATA');

      return {
        ...base,
        cycleId: review.cycleId,
        classification: classify(perf, pot, config),
        insufficientReason: null,
        insufficientLabel: null,
      };
    });
  }
}

function isApproved(status: string): boolean {
  return (APPROVED_STATUSES as readonly string[]).includes(status);
}
function clamp100(v: number): number {
  return Math.min(100, Math.max(0, v));
}
function avg(arr: number[]): number {
  return arr.reduce((s, v) => s + v, 0) / arr.length;
}
function pct5(v: number | null | undefined): number | null {
  return v === null || v === undefined ? null : (v / 5) * 100;
}
function countByBox(employees: NineBoxEmployee[]): Map<BoxKey, number> {
  const m = new Map<BoxKey, number>();
  for (const e of employees)
    if (e.classification) m.set(e.classification.box, (m.get(e.classification.box) ?? 0) + 1);
  return m;
}
