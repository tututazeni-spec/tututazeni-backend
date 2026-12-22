// src/workforce-planning/succession/wfp-succession.service.ts
// 12.7 Planeamento de sucessão — visão ESTRATÉGICA sobre o que o módulo Carreira já guarda
// (CriticalPosition + SuccessionPlan; documento 1.5.3: integrar em vez de duplicar). Este módulo
// só acrescenta planos de contingência (WfpContingencyPlan) e indicadores/alertas.
// CONFIDENCIAL: lista de sucessores só para RH, direção, auditoria e chefia da própria área; o
// colaborador não vê o seu estatuto (salvo `employeeSeesSuccession`). Cada leitura é auditada.
import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService, activeUsersWhere } from '../wfp-data.service';
import { suppressSmall } from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import { ContingencyDto } from '../wfp.dto';

const RISK_SCORE: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };
const YEAR = 365 * 86_400_000;

type Bucket = 'LOW' | 'MEDIUM' | 'HIGH';
const potentialBucket = (p: number | null): Bucket | null =>
  p == null ? null : p <= 2 ? 'LOW' : p === 3 ? 'MEDIUM' : 'HIGH';

@Injectable()
export class WfpSuccessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly settings: WfpSettingsService,
  ) {}

  private positionWhere(scope: WfpScope) {
    return scope.all
      ? {}
      : {
          position: {
            departmentId: { in: scope.departmentIds.length ? scope.departmentIds : [-1] },
          },
        };
  }

  async overview(user: CurrentUserData, scope: WfpScope) {
    const rows = await this.prisma.criticalPosition.findMany({
      where: this.positionWhere(scope),
      include: {
        position: { select: { id: true, name: true, departmentId: true } },
        successionPlans: {
          select: { readinessLevel: true, available: true, readinessByDate: true, priority: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    const names = await this.data.departmentNames();
    const now = Date.now();
    const positions = rows.map(r => {
      const successors = r.successionPlans.filter(s => s.available);
      const readyNow = successors.filter(s => s.readinessLevel === 'READY_NOW').length;
      const soon = successors.filter(
        s => s.readinessLevel === 'READY_SOON' || s.readinessLevel === 'READY_1_2_YEARS',
      ).length;
      const expired = successors.filter(
        s => s.readinessByDate && s.readinessByDate.getTime() < now,
      ).length;
      const exitSoon = r.expectedExitDate != null && r.expectedExitDate.getTime() - now < YEAR;
      return {
        id: r.id,
        positionId: r.positionId,
        position: r.position.name,
        departmentId: r.position.departmentId,
        department:
          r.position.departmentId != null ? (names.get(r.position.departmentId) ?? null) : null,
        businessImpact: r.businessImpact,
        exitRisk: r.exitRisk,
        replacementTime: r.replacementTime,
        expectedExitDate: r.expectedExitDate,
        keyPersonRisk: r.keyPersonRisk,
        minSuccessorsRequired: r.minSuccessorsRequired,
        successors: successors.length,
        readyNow,
        readySoon: soon,
        expiredReadiness: expired,
        exitSoon,
        noSuccessor: successors.length === 0,
        noReadySuccessor: readyNow === 0,
        covered: successors.length >= r.minSuccessorsRequired,
      };
    });
    const total = positions.length;
    const kpis = {
      criticalPositions: total,
      withReadySuccessorPct: total
        ? Math.round((positions.filter(p => p.readyNow > 0).length / total) * 1000) / 10
        : null,
      coveragePct: total
        ? Math.round((positions.filter(p => p.covered).length / total) * 1000) / 10
        : null,
      avgRisk: total
        ? Math.round((rows.reduce((s, r) => s + (RISK_SCORE[r.exitRisk] ?? 0), 0) / total) * 100) /
          100
        : null,
      internalPromotionRatePct: await this.internalPromotionRate(scope),
    };
    await this.audit.log(user.id, 'READ', WFP_AUDIT.SUCCESSION_READ, 'overview', {
      positions: total,
    });
    return { kpis, positions };
  }

  /** Promoções internas / (promoções + admissões) nos últimos 12 meses. */
  private async internalPromotionRate(scope: WfpScope): Promise<number | null> {
    const from = new Date(Date.now() - YEAR);
    const mv = await this.data.movements(
      from,
      new Date(),
      scope.all ? undefined : scope.departmentIds,
    );
    const denom = mv.promotions + mv.hires;
    return denom > 0 ? Math.round((mv.promotions / denom) * 1000) / 10 : null;
  }

  /** Pipeline de uma posição: sucessores com prontidão. Sensível e auditado. */
  async pipeline(user: CurrentUserData, scope: WfpScope, criticalId: number) {
    const cp = await this.prisma.criticalPosition.findUnique({
      where: { id: criticalId },
      include: {
        position: { select: { id: true, name: true, departmentId: true } },
        successionPlans: {
          include: { candidate: { select: { id: true, fullName: true, positionId: true } } },
          orderBy: [{ priority: 'asc' }],
        },
      },
    });
    if (!cp) throw new NotFoundException('Posição crítica não encontrada.');
    if (!scope.all) this.access.assertDepartment(scope, cp.position.departmentId);
    const contingency = await this.prisma.wfpContingencyPlan.findUnique({
      where: { criticalPositionId: criticalId },
    });
    await this.audit.log(user.id, 'READ', WFP_AUDIT.SUCCESSION_READ, String(criticalId), {
      successors: cp.successionPlans.length,
    });
    return {
      position: cp.position,
      businessImpact: cp.businessImpact,
      exitRisk: cp.exitRisk,
      expectedExitDate: cp.expectedExitDate,
      minSuccessorsRequired: cp.minSuccessorsRequired,
      successors: cp.successionPlans.slice(0, 10).map(s => ({
        id: s.id,
        userId: s.candidate.id,
        fullName: s.candidate.fullName,
        readiness: s.readinessLevel,
        priority: s.priority,
        matchScore: s.matchScore,
        available: s.available,
        readinessByDate: s.readinessByDate,
      })),
      contingency,
    };
  }

  /** Matriz 9-box agregada (desempenho × potencial); grupos pequenos suprimidos. */
  async nineBox(user: CurrentUserData, scope: WfpScope) {
    const s = await this.settings.get();
    const reviews = await this.prisma.performanceReview.findMany({
      where: {
        status: { in: ['PUBLISHED', 'FINALIZED'] },
        user: {
          ...activeUsersWhere(),
          ...(scope.all
            ? {}
            : { departmentId: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } }),
        },
      },
      select: { userId: true, category: true, potentialScore: true, submittedAt: true },
      orderBy: { submittedAt: 'desc' },
      take: 20000,
    });
    const latest = new Map<number, (typeof reviews)[number]>();
    for (const r of reviews) if (!latest.has(r.userId)) latest.set(r.userId, r);
    const cells = new Map<string, number>();
    for (const r of latest.values()) {
      const pot = potentialBucket(r.potentialScore);
      if (!r.category || !pot) continue;
      const k = `${r.category}|${pot}`;
      cells.set(k, (cells.get(k) ?? 0) + 1);
    }
    const rows = [...cells.entries()].map(([k, count]) => {
      const [performance, potential] = k.split('|');
      return { performance, potential, count };
    });
    await this.audit.log(user.id, 'READ', WFP_AUDIT.SUCCESSION_READ, 'ninebox', {
      people: latest.size,
    });
    return {
      minGroupSize: s.aggregateMinGroupSize,
      cells: suppressSmall(rows, s.aggregateMinGroupSize),
    };
  }

  /** Alertas: sem sucessor, prontidão expirada, titular a aproximar-se da saída. */
  async alerts(scope: WfpScope) {
    const { positions } = await this.alertsSource(scope);
    return {
      noSuccessor: positions.filter(p => p.noSuccessor),
      noReadySuccessor: positions.filter(p => !p.noSuccessor && p.noReadySuccessor),
      expiredReadiness: positions.filter(p => p.expiredReadiness > 0),
      exitSoon: positions.filter(p => p.exitSoon),
    };
  }

  private async alertsSource(scope: WfpScope) {
    const rows = await this.prisma.criticalPosition.findMany({
      where: this.positionWhere(scope),
      include: {
        position: { select: { name: true, departmentId: true } },
        successionPlans: {
          select: { readinessLevel: true, available: true, readinessByDate: true },
        },
      },
    });
    const now = Date.now();
    return {
      positions: rows.map(r => {
        const s = r.successionPlans.filter(x => x.available);
        return {
          id: r.id,
          position: r.position.name,
          departmentId: r.position.departmentId,
          noSuccessor: s.length === 0,
          noReadySuccessor: !s.some(x => x.readinessLevel === 'READY_NOW'),
          expiredReadiness: s.filter(x => x.readinessByDate && x.readinessByDate.getTime() < now)
            .length,
          exitSoon: r.expectedExitDate != null && r.expectedExitDate.getTime() - now < YEAR,
        };
      }),
    };
  }

  async upsertContingency(
    user: CurrentUserData,
    scope: WfpScope,
    criticalId: number,
    dto: ContingencyDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const cp = await this.prisma.criticalPosition.findUnique({
      where: { id: criticalId },
      select: { id: true },
    });
    if (!cp) throw new NotFoundException('Posição crítica não encontrada.');
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpContingencyPlan.upsert({
      where: { criticalPositionId: criticalId },
      update: { ...dto, updatedById: user.id },
      create: { ...dto, tenantId, criticalPositionId: criticalId, updatedById: user.id },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.CONTINGENCY, row.id, {
      criticalPositionId: criticalId,
    });
    return row;
  }

  /** Estatuto próprio — só devolve dados se a empresa decidiu comunicá-lo. */
  async mine(user: CurrentUserData) {
    const s = await this.settings.get();
    if (!s.employeeSeesSuccession) return { visible: false };
    const plans = await this.prisma.successionPlan.findMany({
      where: { candidateId: user.id, available: true },
      select: {
        readinessLevel: true,
        criticalPosition: { select: { position: { select: { name: true } } } },
      },
    });
    return {
      visible: true,
      plans: plans.map(p => ({
        position: p.criticalPosition.position.name,
        readiness: p.readinessLevel,
      })),
    };
  }
}
