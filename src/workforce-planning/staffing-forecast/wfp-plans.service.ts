// src/workforce-planning/staffing-forecast/wfp-plans.service.ts
// 12.1 Planeamento de efetivos: planos versionados (rascunho → revisão → aprovado → vigente).
// O plano vive na camada de planeamento; só LÊ os efetivos reais (WfpDataService).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpApprovalService } from '../wfp-approval.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService } from '../wfp-data.service';
import {
  buildPeriodKeys,
  ForecastFactors,
  forecastHeadcount,
  horizonYears,
  periodEndMonthKey,
  RatioConfig,
} from '../wfp-engine';
import { isEditable, nextStatus, WorkflowStatus } from '../wfp-workflow';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import {
  CreatePlanDto,
  ReplaceMovementsDto,
  ReplacePositionLinesDto,
  RunForecastDto,
  UpdatePlanDto,
  UpdateVersionFactorsDto,
  WorkflowActionDto,
} from '../wfp.dto';

const json = (v: unknown): Prisma.InputJsonValue => v as Prisma.InputJsonValue;

@Injectable()
export class WfpPlansService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly approvals: WfpApprovalService,
    private readonly settings: WfpSettingsService,
  ) {}

  // ─── Planos ────────────────────────────────────────────────────────────

  async list(scope: WfpScope, fiscalYear?: number) {
    const tenantId = await this.settings.resolveTenantId();
    const plans = await this.prisma.wfpPlan.findMany({
      where: { tenantId, ...(fiscalYear ? { fiscalYear } : {}) },
      orderBy: [{ fiscalYear: 'desc' }, { createdAt: 'desc' }],
      take: 200,
      include: {
        versions: {
          orderBy: { version: 'desc' },
          select: { id: true, version: true, status: true, label: true, updatedAt: true },
        },
      },
    });
    const visible = scope.all
      ? plans
      : plans.filter(
          p =>
            p.scopeType === 'COMPANY' ||
            (p.scopeDepartmentId != null && scope.departmentIds.includes(p.scopeDepartmentId)),
        );
    return visible.map(p => ({
      ...p,
      latestVersion: p.versions[0] ?? null,
      activeVersion: p.versions.find(v => v.status === 'ACTIVE') ?? null,
    }));
  }

  private async nextPlanCode(tenantId: string, fiscalYear: number): Promise<string> {
    const n = await this.prisma.wfpPlan.count({ where: { tenantId, fiscalYear } });
    return `PEF-${fiscalYear}-${String(n + 1).padStart(3, '0')}`;
  }

  async create(user: CurrentUserData, scope: WfpScope, dto: CreatePlanDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    if (dto.scopeType === 'DEPARTMENT' && dto.scopeDepartmentId == null) {
      throw new BadRequestException('Indique o departamento do âmbito do plano.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const { strategicObjectives, ...rest } = dto;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const code = await this.nextPlanCode(tenantId, dto.fiscalYear);
        const plan = await this.prisma.wfpPlan.create({
          data: {
            ...rest,
            tenantId,
            code,
            currency: dto.currency ?? s.baseCurrency,
            strategicObjectives: strategicObjectives ? json(strategicObjectives) : undefined,
            createdById: user.id,
            versions: {
              create: {
                tenantId,
                version: 1,
                createdById: user.id,
                factors: json({
                  growthPct: 0,
                  turnoverPct: Number(s.defaultTurnoverPct),
                  absenteeismPct: Number(s.defaultAbsenteeismPct),
                  retirements: 0,
                }),
              },
            },
          },
          include: { versions: true },
        });
        await this.audit.log(user.id, 'CREATE', WFP_AUDIT.PLAN, plan.id, { code });
        return plan;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível gerar um código único. Tente novamente.');
  }

  async update(user: CurrentUserData, scope: WfpScope, id: string, dto: UpdatePlanDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const plan = await this.findPlan(id);
    const { strategicObjectives, ...rest } = dto;
    const updated = await this.prisma.wfpPlan.update({
      where: { id: plan.id },
      data: {
        ...rest,
        ...(strategicObjectives ? { strategicObjectives: json(strategicObjectives) } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.PLAN, id, { changed: Object.keys(dto) });
    return updated;
  }

  async get(scope: WfpScope, id: string) {
    const plan = await this.findPlan(id);
    this.assertPlanVisible(scope, plan);
    const versions = await this.prisma.wfpPlanVersion.findMany({
      where: { planId: id },
      orderBy: { version: 'desc' },
    });
    return { ...plan, versions };
  }

  private async findPlan(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const plan = await this.prisma.wfpPlan.findFirst({ where: { id, tenantId } });
    if (!plan) throw new NotFoundException('Plano não encontrado.');
    return plan;
  }

  private assertPlanVisible(
    scope: WfpScope,
    plan: { scopeType: string; scopeDepartmentId: number | null },
  ) {
    if (scope.all || plan.scopeType === 'COMPANY') return;
    this.access.assertDepartment(scope, plan.scopeDepartmentId);
  }

  // ─── Versões ───────────────────────────────────────────────────────────

  private async findVersion(vid: string) {
    const tenantId = await this.settings.resolveTenantId();
    const v = await this.prisma.wfpPlanVersion.findFirst({
      where: { id: vid, tenantId },
      include: { plan: true },
    });
    if (!v) throw new NotFoundException('Versão não encontrada.');
    return v;
  }

  private periodKeysOf(v: {
    plan: {
      fiscalYear: number;
      horizon: 'ANNUAL' | 'THREE_YEARS' | 'FIVE_YEARS';
      periodicity: 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
    };
  }) {
    return buildPeriodKeys(v.plan.fiscalYear, horizonYears(v.plan.horizon), v.plan.periodicity);
  }

  async getVersion(scope: WfpScope, vid: string) {
    const v = await this.findVersion(vid);
    this.assertPlanVisible(scope, v.plan);
    const deptFilter = this.access.departmentFilter(scope);
    const [positions, movements, history] = await Promise.all([
      this.prisma.wfpPositionPlan.findMany({
        where: { versionId: vid, ...deptFilter },
        orderBy: [{ period: 'asc' }, { departmentId: 'asc' }],
      }),
      this.prisma.wfpHeadcountMovement.findMany({
        where: { versionId: vid, ...deptFilter },
        orderBy: [{ period: 'asc' }],
      }),
      this.approvals.history(v.tenantId, 'PLAN_VERSION', vid),
    ]);
    const periods = this.periodKeysOf(v);
    const totals = periods.map(period => {
      const rows = positions.filter(p => p.period === period && p.positionId == null);
      return {
        period,
        planned: rows.reduce((s, r) => s + r.plannedHeadcount, 0),
        current: rows.reduce((s, r) => s + r.currentHeadcount, 0),
        hires: movements
          .filter(m => m.period === period && m.type === 'HIRE')
          .reduce((s, m) => s + m.quantity, 0),
        exits: movements
          .filter(m => m.period === period && m.type === 'EXIT')
          .reduce((s, m) => s + m.quantity, 0),
      };
    });
    const first = totals.find(t => t.current > 0) ?? totals[0];
    const last = totals[totals.length - 1];
    const currentHeadcount = first?.current ?? 0;
    const endPlanned = last?.planned ?? 0;
    const exitsTotal = totals.reduce((s, t) => s + t.exits, 0);
    return {
      version: v,
      periods,
      positions,
      movements,
      totals,
      approvals: history,
      editable: isEditable(v.status),
      kpis: {
        currentHeadcount,
        endPlanned,
        netVariation: endPlanned - currentHeadcount,
        expectedTurnoverPct:
          currentHeadcount > 0 ? Math.round((exitsTotal / currentHeadcount) * 1000) / 10 : 0,
      },
    };
  }

  private assertEditable(v: { status: string }) {
    if (!isEditable(v.status as WorkflowStatus)) {
      throw new BadRequestException(
        'Só versões em rascunho podem ser editadas. Crie uma nova versão.',
      );
    }
  }

  async updateFactors(
    user: CurrentUserData,
    scope: WfpScope,
    vid: string,
    dto: UpdateVersionFactorsDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const v = await this.findVersion(vid);
    this.assertEditable(v);
    const updated = await this.prisma.wfpPlanVersion.update({
      where: { id: vid },
      data: {
        ...(dto.factors ? { factors: json(dto.factors) } : {}),
        ...(dto.ratioConfig ? { ratioConfig: json(dto.ratioConfig) } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
        ...(dto.label !== undefined ? { label: dto.label } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.PLAN_VERSION, vid, {
      changed: Object.keys(dto),
      factors: dto.factors ?? undefined,
    });
    return updated;
  }

  /** Calcula a previsão por departamento a partir dos dados reais e grava as linhas da versão. */
  async runForecast(user: CurrentUserData, scope: WfpScope, vid: string, dto: RunForecastDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const v = await this.findVersion(vid);
    this.assertEditable(v);
    const s = await this.settings.get(v.tenantId);
    const method = dto.method ?? v.plan.method;
    const periods = this.periodKeysOf(v);
    const factors = (v.factors ?? {}) as unknown as ForecastFactors;
    const ratio = (v.ratioConfig ?? undefined) as unknown as RatioConfig | undefined;
    const deptIds =
      v.plan.scopeType === 'DEPARTMENT' && v.plan.scopeDepartmentId != null
        ? [v.plan.scopeDepartmentId]
        : undefined;
    const byDept = await this.data.headcountByDepartment(Number(s.partTimeFtePct), deptIds);
    const totalNow = [...byDept.values()].reduce((a, b) => a + b.count, 0);

    // Série histórica por departamento (snapshots mensais).
    const snaps = await this.prisma.wfpHeadcountSnapshot.findMany({
      where: { tenantId: v.tenantId, scopeKey: { startsWith: 'DEPT:' } },
      orderBy: { period: 'asc' },
      take: 20000,
    });

    const lines: Prisma.WfpPositionPlanCreateManyInput[] = [];
    const moves: Prisma.WfpHeadcountMovementCreateManyInput[] = [];
    for (const [dept, cur] of byDept) {
      const history = snaps.filter(x => x.departmentId === dept).map(x => x.headcount);
      const share = totalNow > 0 ? cur.count / totalNow : 0;
      const points = forecastHeadcount({
        currentHeadcount: cur.count,
        periodKeys: periods,
        periodicity: v.plan.periodicity,
        method,
        factors: {
          ...factors,
          // Reformas e novas unidades definidas para a empresa repartem-se pelo peso do departamento.
          retirements: Math.round((factors.retirements ?? 0) * share),
          newUnits: [],
          sourcing: [],
        },
        ratio: ratio ? { ...ratio, currentVolume: ratio.currentVolume * share } : undefined,
        history,
        manual: undefined,
      });
      for (const p of points) {
        lines.push({
          tenantId: v.tenantId,
          versionId: vid,
          departmentId: dept,
          period: p.period,
          currentHeadcount: cur.count,
          plannedHeadcount: p.planned,
          plannedFte: new Prisma.Decimal(p.planned)
            .mul(cur.count > 0 ? cur.fte / cur.count : 1)
            .toDecimalPlaces(2),
        });
        if (p.hires > 0)
          moves.push({
            tenantId: v.tenantId,
            versionId: vid,
            departmentId: dept,
            period: p.period,
            type: 'HIRE',
            quantity: p.hires,
            reason: 'Previsão',
          });
        if (p.exits > 0)
          moves.push({
            tenantId: v.tenantId,
            versionId: vid,
            departmentId: dept,
            period: p.period,
            type: 'EXIT',
            quantity: p.exits,
            reason: 'Previsão',
          });
      }
    }
    await this.prisma.$transaction(async tx => {
      if (dto.replace !== false) {
        await tx.wfpPositionPlan.deleteMany({ where: { versionId: vid } });
        await tx.wfpHeadcountMovement.deleteMany({ where: { versionId: vid } });
      }
      await tx.wfpPositionPlan.createMany({ data: lines });
      await tx.wfpHeadcountMovement.createMany({ data: moves });
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.PLAN_VERSION, vid, {
      forecast: method,
      lines: lines.length,
    });
    return { lines: lines.length, movements: moves.length, method };
  }

  async replaceLines(
    user: CurrentUserData,
    scope: WfpScope,
    vid: string,
    dto: ReplacePositionLinesDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const v = await this.findVersion(vid);
    this.assertEditable(v);
    await this.prisma.$transaction([
      this.prisma.wfpPositionPlan.deleteMany({ where: { versionId: vid } }),
      this.prisma.wfpPositionPlan.createMany({
        data: dto.lines.map(l => ({
          ...l,
          plannedFte: l.plannedFte,
          tenantId: v.tenantId,
          versionId: vid,
        })),
      }),
    ]);
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.POSITION_PLAN, vid, {
      lines: dto.lines.length,
    });
    return { lines: dto.lines.length };
  }

  async replaceMovements(
    user: CurrentUserData,
    scope: WfpScope,
    vid: string,
    dto: ReplaceMovementsDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const v = await this.findVersion(vid);
    this.assertEditable(v);
    await this.prisma.$transaction([
      this.prisma.wfpHeadcountMovement.deleteMany({ where: { versionId: vid } }),
      this.prisma.wfpHeadcountMovement.createMany({
        data: dto.movements.map(m => ({ ...m, tenantId: v.tenantId, versionId: vid })),
      }),
    ]);
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.MOVEMENT, vid, {
      movements: dto.movements.length,
    });
    return { movements: dto.movements.length };
  }

  async act(user: CurrentUserData, scope: WfpScope, vid: string, dto: WorkflowActionDto) {
    this.access.assertCanWrite(user);
    this.access.assertAuthority(scope, dto.action);
    const v = await this.findVersion(vid);
    const status = nextStatus('PLAN', v.status, dto.action);
    if ((dto.action === 'REJECT' || dto.action === 'RETURN') && !dto.comment?.trim()) {
      throw new BadRequestException('Indique o motivo.');
    }
    await this.prisma.$transaction(async tx => {
      if (status === 'ACTIVE') {
        await tx.wfpPlanVersion.updateMany({
          where: { planId: v.planId, status: 'ACTIVE', id: { not: vid } },
          data: { status: 'ARCHIVED' },
        });
      }
      await tx.wfpPlanVersion.update({
        where: { id: vid },
        data: {
          status,
          ...(dto.action === 'SUBMIT' ? { submittedAt: new Date() } : {}),
          ...(dto.action === 'APPROVE' ? { approvedAt: new Date(), approvedById: user.id } : {}),
        },
      });
    });
    await this.approvals.record(
      v.tenantId,
      'PLAN_VERSION',
      vid,
      dto.action,
      user.id,
      scope.roleName,
      dto.comment,
    );
    await this.audit.log(user.id, dto.action, WFP_AUDIT.PLAN_VERSION, vid, {
      from: v.status,
      to: status,
    });
    return { id: vid, status };
  }

  /** Nova versão (rascunho) a partir de uma existente; se a origem estiver arquivada, é «restaurar». */
  async cloneVersion(user: CurrentUserData, scope: WfpScope, vid: string) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const src = await this.findVersion(vid);
    const [positions, movements] = await Promise.all([
      this.prisma.wfpPositionPlan.findMany({ where: { versionId: vid } }),
      this.prisma.wfpHeadcountMovement.findMany({ where: { versionId: vid } }),
    ]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const max = await this.prisma.wfpPlanVersion.aggregate({
        where: { planId: src.planId },
        _max: { version: true },
      });
      const version = (max._max.version ?? 0) + 1;
      try {
        const created = await this.prisma.$transaction(async tx => {
          const nv = await tx.wfpPlanVersion.create({
            data: {
              tenantId: src.tenantId,
              planId: src.planId,
              version,
              status: 'DRAFT',
              label:
                src.status === 'ARCHIVED'
                  ? `Restaurada da v${src.version}`
                  : `Cópia da v${src.version}`,
              factors: src.factors === null ? undefined : json(src.factors),
              ratioConfig: src.ratioConfig === null ? undefined : json(src.ratioConfig),
              notes: src.notes,
              restoredFrom: src.status === 'ARCHIVED' ? src.version : null,
              createdById: user.id,
            },
          });
          await tx.wfpPositionPlan.createMany({
            data: positions.map(({ id: _id, versionId: _v, ...p }) => ({ ...p, versionId: nv.id })),
          });
          await tx.wfpHeadcountMovement.createMany({
            data: movements.map(({ id: _id, versionId: _v, ...m }) => ({ ...m, versionId: nv.id })),
          });
          return nv;
        });
        await this.audit.log(
          user.id,
          src.status === 'ARCHIVED' ? 'RESTORE' : 'CREATE',
          WFP_AUDIT.PLAN_VERSION,
          created.id,
          { from: vid, version },
        );
        return created;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível criar a nova versão. Tente novamente.');
  }

  async compare(scope: WfpScope, a: string, b: string) {
    const [va, vb] = await Promise.all([this.getVersion(scope, a), this.getVersion(scope, b)]);
    if (va.version.planId !== vb.version.planId) {
      throw new BadRequestException('Só se comparam versões do mesmo plano.');
    }
    const key = (p: { departmentId: number | null; positionId: number | null; period: string }) =>
      `${p.departmentId ?? 'N'}|${p.positionId ?? 'N'}|${p.period}`;
    const mapB = new Map(vb.positions.map(p => [key(p), p]));
    const mapA = new Map(va.positions.map(p => [key(p), p]));
    const keys = new Set([...mapA.keys(), ...mapB.keys()]);
    const diffs = [...keys]
      .map(k => {
        const pa = mapA.get(k);
        const pb = mapB.get(k);
        const ref = pa ?? pb;
        return {
          departmentId: ref.departmentId,
          positionId: ref.positionId,
          period: ref.period,
          plannedA: pa?.plannedHeadcount ?? 0,
          plannedB: pb?.plannedHeadcount ?? 0,
          delta: (pb?.plannedHeadcount ?? 0) - (pa?.plannedHeadcount ?? 0),
        };
      })
      .filter(d => d.delta !== 0)
      .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));
    return {
      a: {
        id: a,
        version: va.version.version,
        status: va.version.status,
        kpis: va.kpis,
        factors: va.version.factors,
      },
      b: {
        id: b,
        version: vb.version.version,
        status: vb.version.status,
        kpis: vb.kpis,
        factors: vb.version.factors,
      },
      diffs,
    };
  }

  /** Planeado vs. realizado ao longo do período (snapshots; mês corrente = headcount atual). */
  async vsActual(scope: WfpScope, vid: string) {
    const v = await this.getVersion(scope, vid);
    const s = await this.settings.get(v.version.tenantId);
    const now = new Date();
    const nowKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const snaps = await this.prisma.wfpHeadcountSnapshot.findMany({
      where: { tenantId: v.version.tenantId, scopeKey: 'ALL' },
    });
    const byPeriod = new Map(snaps.map(x => [x.period, x.headcount]));
    const live = scope.all
      ? (await this.data.headcountTotals(Number(s.partTimeFtePct))).count
      : (await this.data.headcountTotals(Number(s.partTimeFtePct), scope.departmentIds)).count;
    const rows = v.totals.map(t => {
      const end = periodEndMonthKey(t.period);
      const actual = end <= nowKey ? (end === nowKey ? live : (byPeriod.get(end) ?? null)) : null;
      return {
        period: t.period,
        planned: t.planned,
        actual,
        delta: actual == null ? null : actual - t.planned,
      };
    });
    return { rows };
  }
}
