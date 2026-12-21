// src/workforce-planning/scenarios/wfp-scenarios.service.ts
// 12.8 Cenários de força de trabalho — SANDBOX: nunca escreve em colaboradores, contratos,
// salários nem estrutura. Um cenário escolhido só vira plano por ação explícita («promover»), que
// cria uma NOVA VERSÃO EM RASCUNHO do plano de efetivos (segue o fluxo normal de aprovação).
// Cenários de redução/reorganização são restritos a uma lista explícita de utilizadores, cada
// leitura é auditada e as notificações nunca levam conteúdo.
import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WfpScenario, WfpScenarioAssumption } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpApprovalService } from '../wfp-approval.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService } from '../wfp-data.service';
import {
  buildPeriodKeys,
  periodEndMonthKey,
  projectScenario,
  ScenarioAssumptions,
  ScenarioBase,
  ScenarioMonth,
  sensitivity,
  totalCostOf,
} from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { SCENARIO_ASSUMPTION_KEYS, WFP_AUDIT, WFP_SCENARIO_ROLES } from '../wfp.constants';
import {
  ChooseScenarioDto,
  CreateScenarioDto,
  PromoteScenarioDto,
  ScenarioAssumptionDto,
  UpdateScenarioDto,
} from '../wfp.dto';

const D = (v: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(v);
const SENSITIVE_TYPES = new Set(['REDUCTION', 'REORGANIZATION']);
const SENSITIVITY_KEYS: (keyof ScenarioAssumptions)[] = [
  'volumeGrowthPct',
  'turnoverPct',
  'salaryAdjustPct',
  'inflationPct',
  'extraHeadcount',
  'reductionHeadcount',
];

/** Converte as linhas de pressupostos (chave/valor) no objeto numérico usado pelo motor. */
export function toAssumptions(
  rows: { key: string; value: Prisma.Decimal.Value }[],
): ScenarioAssumptions {
  const sum = (k: string): number =>
    rows.filter(r => r.key === k).reduce((s, r) => s + Number(r.value), 0);
  const has = (k: string): boolean => rows.some(r => r.key === k);
  return {
    volumeGrowthPct: sum('VOLUME_GROWTH_PCT'),
    turnoverPct: sum('TURNOVER_PCT'),
    hiringFreeze: sum('HIRING_FREEZE') > 0,
    extraHeadcount: sum('EXTRA_HEADCOUNT'),
    reductionHeadcount: sum('REDUCTION_HEADCOUNT'),
    salaryAdjustPct: sum('SALARY_ADJUST_PCT'),
    inflationPct: sum('INFLATION_PCT'),
    fxRate: has('FX_RATE') ? sum('FX_RATE') : 1,
    automationSavingPct: sum('AUTOMATION_SAVING_PCT'),
    rampMonths: has('RAMP_MONTHS') ? Math.max(1, sum('RAMP_MONTHS')) : 6,
  };
}

@Injectable()
export class WfpScenariosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly approvals: WfpApprovalService,
    private readonly settings: WfpSettingsService,
  ) {}

  // ─── Acesso ────────────────────────────────────────────────────────────

  private canOpen(user: CurrentUserData, scope: WfpScope, s: WfpScenario): boolean {
    if (s.createdById === user.id || s.allowedUserIds.includes(user.id)) return true;
    if (s.restricted) return false; // lista explícita: nem o admin entra sem estar na lista
    return scope.isAdmin || scope.isDirector;
  }

  private assertOpen(user: CurrentUserData, scope: WfpScope, s: WfpScenario): void {
    if (!this.canOpen(user, scope, s)) {
      throw new ForbiddenException('Não tem acesso a este cenário (acesso restrito por lista).');
    }
  }

  private assertRoleAllowed(scope: WfpScope): void {
    if (!scope.isAdmin && !scope.isDirector) {
      throw new ForbiddenException('Apenas RH e direção acedem aos cenários.');
    }
  }

  private async find(id: string): Promise<WfpScenario> {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.prisma.wfpScenario.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Cenário não encontrado.');
    return s;
  }

  // ─── CRUD ──────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, scope: WfpScope) {
    this.assertRoleAllowed(scope);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.wfpScenario.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: 'desc' }],
      take: 300,
    });
    // Cenários restritos a que o utilizador não tem acesso nem sequer aparecem.
    return {
      rows: rows
        .filter(r => this.canOpen(user, scope, r))
        .map(r => ({
          id: r.id,
          code: r.code,
          rootId: r.rootId,
          version: r.version,
          name: r.name,
          type: r.type,
          status: r.status,
          restricted: r.restricted,
          startPeriod: r.startPeriod,
          horizonMonths: r.horizonMonths,
          summary: r.summary,
          createdAt: r.createdAt,
        })),
    };
  }

  private async nextCode(tenantId: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    const n = await this.prisma.wfpScenario.count({
      where: { tenantId, version: 1, code: { startsWith: `CEN-${year}-` } },
    });
    return `CEN-${year}-${String(n + 1).padStart(3, '0')}`;
  }

  private validateAssumptions(rows: ScenarioAssumptionDto[]): void {
    const allowed = new Set<string>(SCENARIO_ASSUMPTION_KEYS);
    const bad = rows.find(r => !allowed.has(r.key));
    if (bad) throw new BadRequestException(`Pressuposto desconhecido: ${bad.key}.`);
  }

  async create(user: CurrentUserData, scope: WfpScope, dto: CreateScenarioDto) {
    this.access.assertCanWrite(user);
    this.assertRoleAllowed(scope);
    if (!scope.isAdmin) throw new ForbiddenException('Apenas RH/administração cria cenários.');
    this.validateAssumptions(dto.assumptions ?? []);
    const tenantId = await this.settings.resolveTenantId();
    const restricted = dto.restricted ?? SENSITIVE_TYPES.has(dto.type);
    const forced = SENSITIVE_TYPES.has(dto.type) ? true : restricted;
    const row = await this.prisma.$transaction(async tx => {
      const created = await tx.wfpScenario.create({
        data: {
          tenantId,
          code: await this.nextCode(tenantId),
          rootId: randomUUID(),
          name: dto.name,
          type: dto.type,
          description: dto.description,
          startPeriod: dto.startPeriod,
          horizonMonths: dto.horizonMonths ?? 12,
          restricted: forced,
          allowedUserIds: [...new Set([user.id, ...(dto.allowedUserIds ?? [])])],
          reorgMoves: dto.reorgMoves
            ? (dto.reorgMoves as unknown as Prisma.InputJsonValue)
            : undefined,
          createdById: user.id,
        },
      });
      if (dto.assumptions?.length) {
        await tx.wfpScenarioAssumption.createMany({
          data: dto.assumptions.map(a => ({ ...a, tenantId, scenarioId: created.id })),
        });
      }
      return created;
    });
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.SCENARIO, row.id, {
      type: dto.type,
      restricted: forced,
    });
    return row;
  }

  async get(user: CurrentUserData, scope: WfpScope, id: string) {
    this.assertRoleAllowed(scope);
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    const [assumptions, results, history] = await Promise.all([
      this.prisma.wfpScenarioAssumption.findMany({ where: { scenarioId: id } }),
      this.prisma.wfpScenarioResult.findMany({
        where: { scenarioId: id },
        orderBy: { period: 'asc' },
      }),
      this.approvals.history(s.tenantId, 'SCENARIO', id),
    ]);
    await this.audit.log(user.id, 'READ', WFP_AUDIT.SCENARIO_READ, id, {
      restricted: s.restricted,
    });
    return {
      scenario: s,
      assumptions: assumptions.map(a => ({ ...a, value: a.value.toString() })),
      results: results.map(r => ({
        period: r.period,
        headcount: r.headcount.toString(),
        fte: r.fte.toString(),
        personnelCost: r.personnelCost.toFixed(2),
        implementationCost: r.implementationCost.toFixed(2),
      })),
      approvals: history,
    };
  }

  async update(user: CurrentUserData, scope: WfpScope, id: string, dto: UpdateScenarioDto) {
    this.access.assertCanWrite(user);
    this.assertRoleAllowed(scope);
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    if (s.status === 'CHOSEN' || s.status === 'PROMOTED' || s.status === 'COMPUTING') {
      throw new BadRequestException('Este cenário já não pode ser editado. Crie uma nova versão.');
    }
    if (dto.assumptions) this.validateAssumptions(dto.assumptions);
    const { assumptions, allowedUserIds, reorgMoves, ...rest } = dto;
    await this.prisma.$transaction(async tx => {
      await tx.wfpScenario.update({
        where: { id },
        data: {
          ...rest,
          ...(allowedUserIds
            ? { allowedUserIds: [...new Set([s.createdById, ...allowedUserIds])] }
            : {}),
          ...(reorgMoves ? { reorgMoves: reorgMoves as unknown as Prisma.InputJsonValue } : {}),
          status: 'DRAFT',
          summary: Prisma.DbNull,
        },
      });
      if (assumptions) {
        await tx.wfpScenarioAssumption.deleteMany({ where: { scenarioId: id } });
        await tx.wfpScenarioAssumption.createMany({
          data: assumptions.map(a => ({ ...a, tenantId: s.tenantId, scenarioId: id })),
        });
      }
      await tx.wfpScenarioResult.deleteMany({ where: { scenarioId: id } });
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.SCENARIO, id, {
      changed: Object.keys(dto),
      assumptions: assumptions
        ? Object.fromEntries(assumptions.map(a => [a.key, a.value]))
        : undefined,
    });
    return { id, status: 'DRAFT' };
  }

  // ─── Cálculo assíncrono ────────────────────────────────────────────────

  async startCompute(user: CurrentUserData, scope: WfpScope, id: string) {
    this.access.assertCanWrite(user);
    this.assertRoleAllowed(scope);
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    if (s.status === 'COMPUTING') throw new BadRequestException('O cálculo já está em curso.');
    const job = await this.prisma.wfpJob.create({
      data: {
        tenantId: s.tenantId,
        type: 'SCENARIO_COMPUTE',
        entityId: id,
        status: 'QUEUED',
        requestedById: user.id,
      },
    });
    await this.prisma.wfpScenario.update({ where: { id }, data: { status: 'COMPUTING' } });
    // Fora do ciclo do pedido: o cliente acompanha o progresso em /jobs/:id.
    setImmediate(() => {
      void this.runJob(job.id, id, user.id);
    });
    return { jobId: job.id };
  }

  async job(user: CurrentUserData, scope: WfpScope, jobId: string) {
    this.assertRoleAllowed(scope);
    const j = await this.prisma.wfpJob.findFirst({
      where: { id: jobId, tenantId: await this.settings.resolveTenantId() },
    });
    if (!j) throw new NotFoundException('Tarefa não encontrada.');
    if (j.entityId) {
      const s = await this.find(j.entityId);
      this.assertOpen(user, scope, s);
    }
    return j;
  }

  private async progress(
    jobId: string,
    progress: number,
    status: 'RUNNING' | 'DONE' | 'FAILED' = 'RUNNING',
    extra: object = {},
  ) {
    await this.prisma.wfpJob.update({
      where: { id: jobId },
      data: {
        progress,
        status,
        ...(status !== 'RUNNING' ? { finishedAt: new Date() } : {}),
        ...extra,
      },
    });
  }

  private async runJob(jobId: string, scenarioId: string, userId: number): Promise<void> {
    try {
      await this.progress(jobId, 5);
      const s = await this.find(scenarioId);
      const rows = await this.prisma.wfpScenarioAssumption.findMany({ where: { scenarioId } });
      const settings = await this.settings.get(s.tenantId);
      const baseline = await this.data.payrollBaseline();
      await this.progress(jobId, 25);
      const totals = await this.data.headcountTotals(Number(settings.partTimeFtePct));
      const chargesPct =
        settings.employerChargesPct != null
          ? Number(settings.employerChargesPct)
          : baseline.derivedChargesPct;
      const base: ScenarioBase = {
        headcount: totals.count,
        fte: totals.fte,
        monthlyCost: baseline.totalMonthly,
        avgMonthlySalary: baseline.avgMonthlyBase,
        chargesPct,
        recruitmentCostPerHire: settings.recruitmentCostPerHire,
        trainingCostPerHire: settings.trainingCostPerHire,
        severanceMonthsPerYear: Number(settings.severanceMonthsPerYear),
        avgTenureYears: (
          await this.data.movements(new Date(Date.now() - 365 * 86_400_000), new Date())
        ).avgTenureYears,
      };
      const a = toAssumptions(rows);
      const months = projectScenario(base, a, s.startPeriod, s.horizonMonths);
      await this.progress(jobId, 55);
      const zero: ScenarioAssumptions = { ...toAssumptions([]) };
      const baselineMonths = projectScenario(base, zero, s.startPeriod, s.horizonMonths);
      const sens = sensitivity(base, a, s.startPeriod, s.horizonMonths, SENSITIVITY_KEYS);
      await this.progress(jobId, 75);
      const gapSummary = await this.latestGapSummary(s.tenantId);
      const total = totalCostOf(months);
      const baseTotal = totalCostOf(baselineMonths);
      const last = months[months.length - 1];
      const summary = {
        computedAt: new Date().toISOString(),
        totalPersonnelCost: months.reduce((x, m) => x.plus(m.personnelCost), D(0)).toFixed(2),
        totalImplementationCost: months
          .reduce((x, m) => x.plus(m.implementationCost), D(0))
          .toFixed(2),
        totalCost: total.toFixed(2),
        baselineTotalCost: baseTotal.toFixed(2),
        savingOrInvestment: total.minus(baseTotal).toFixed(2),
        startHeadcount: base.headcount,
        endHeadcount: last?.headcount ?? base.headcount,
        headcountVariation:
          Math.round(((last?.headcount ?? base.headcount) - base.headcount) * 100) / 100,
        endFte: last?.fte ?? base.fte,
        criticalGapsOpen: gapSummary?.openCriticalGaps ?? null,
        reorg: this.reorgImpact(s.reorgMoves),
        sensitivity: sens.map(x => ({
          key: x.key,
          deltaPct: x.deltaPct,
          totalCost: x.totalCost.toFixed(2),
          variationPct: x.variationPct,
        })),
        assumptionsUsed: Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v])),
        sourcePayrollPeriod: baseline.period,
      };
      await this.persist(s, months, summary);
      await this.progress(jobId, 100, 'DONE', { result: { total: summary.totalCost } });
      await this.audit.log(userId, 'COMPUTE', WFP_AUDIT.SCENARIO, scenarioId, {
        months: months.length,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'erro desconhecido';
      await this.prisma.wfpScenario
        .update({ where: { id: scenarioId }, data: { status: 'DRAFT' } })
        .catch((): void => undefined);
      await this.progress(jobId, 100, 'FAILED', { error: msg.slice(0, 500) }).catch(
        (): void => undefined,
      );
    }
  }

  private async persist(s: WfpScenario, months: ScenarioMonth[], summary: object) {
    await this.prisma.$transaction([
      this.prisma.wfpScenarioResult.deleteMany({ where: { scenarioId: s.id } }),
      this.prisma.wfpScenarioResult.createMany({
        data: months.map(m => ({
          tenantId: s.tenantId,
          scenarioId: s.id,
          period: m.period,
          headcount: m.headcount,
          fte: m.fte,
          personnelCost: m.personnelCost,
          implementationCost: m.implementationCost,
        })),
      }),
      this.prisma.wfpScenario.update({
        where: { id: s.id },
        data: { status: 'COMPUTED', summary: summary },
      }),
    ]);
  }

  private async latestGapSummary(tenantId: string): Promise<{ openCriticalGaps: number } | null> {
    const a = await this.prisma.wfpSkillGapAnalysis.findFirst({
      where: { tenantId },
      orderBy: { createdAt: 'desc' },
      select: { summary: true },
    });
    const sum = a?.summary as { openCriticalGaps?: number } | null;
    return sum?.openCriticalGaps != null ? { openCriticalGaps: sum.openCriticalGaps } : null;
  }

  /** Reorganização SÓ simulada: saldo de efetivos por unidade depois das movimentações. */
  private reorgImpact(moves: Prisma.JsonValue | null) {
    const list = (Array.isArray(moves) ? moves : []) as {
      fromDepartmentId: number;
      toDepartmentId: number;
      headcount: number;
    }[];
    const net = new Map<number, number>();
    for (const m of list) {
      net.set(m.fromDepartmentId, (net.get(m.fromDepartmentId) ?? 0) - m.headcount);
      net.set(m.toDepartmentId, (net.get(m.toDepartmentId) ?? 0) + m.headcount);
    }
    return [...net.entries()].map(([departmentId, delta]) => ({ departmentId, delta }));
  }

  // ─── Comparação, decisão e promoção ────────────────────────────────────

  async compare(user: CurrentUserData, scope: WfpScope, ids: string[]) {
    this.assertRoleAllowed(scope);
    if (ids.length < 2) throw new BadRequestException('Escolha pelo menos 2 cenários.');
    const out = [];
    for (const id of ids) {
      const s = await this.find(id);
      this.assertOpen(user, scope, s);
      const results = await this.prisma.wfpScenarioResult.findMany({
        where: { scenarioId: id },
        orderBy: { period: 'asc' },
      });
      out.push({
        id,
        code: s.code,
        name: s.name,
        type: s.type,
        status: s.status,
        summary: s.summary,
        series: results.map(r => ({
          period: r.period,
          headcount: Number(r.headcount),
          cost: r.personnelCost.plus(r.implementationCost).toFixed(2),
        })),
      });
    }
    await this.audit.log(user.id, 'READ', WFP_AUDIT.SCENARIO_READ, ids.join(','), {
      compare: ids.length,
    });
    return { scenarios: out };
  }

  async choose(user: CurrentUserData, scope: WfpScope, id: string, dto: ChooseScenarioDto) {
    this.access.assertCanWrite(user);
    this.access.assertAuthority(scope, 'APPROVE');
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    if (s.status !== 'COMPUTED')
      throw new BadRequestException('Só cenários calculados podem ser escolhidos.');
    const updated = await this.prisma.wfpScenario.update({
      where: { id },
      data: {
        status: 'CHOSEN',
        decisionNote: dto.decisionNote,
        chosenById: user.id,
        chosenAt: new Date(),
      },
    });
    await this.approvals.record(
      s.tenantId,
      'SCENARIO',
      id,
      'APPROVE',
      user.id,
      scope.roleName,
      dto.decisionNote,
    );
    await this.audit.log(user.id, 'APPROVE', WFP_AUDIT.SCENARIO, id, {});
    return updated;
  }

  /** Promove a nova VERSÃO EM RASCUNHO de um plano (12.1); nunca altera dados reais. */
  async promote(user: CurrentUserData, scope: WfpScope, id: string, dto: PromoteScenarioDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    if (s.status !== 'CHOSEN')
      throw new BadRequestException('Só um cenário escolhido pode ser promovido.');
    const plan = await this.prisma.wfpPlan.findFirst({
      where: { id: dto.planId, tenantId: s.tenantId },
    });
    if (!plan) throw new NotFoundException('Plano não encontrado.');
    const results = await this.prisma.wfpScenarioResult.findMany({ where: { scenarioId: id } });
    const keys = buildPeriodKeys(
      plan.fiscalYear,
      plan.horizon === 'ANNUAL' ? 1 : plan.horizon === 'THREE_YEARS' ? 3 : 5,
      plan.periodicity,
    );
    const byMonth = new Map(results.map(r => [r.period, r]));
    const current = (
      await this.data.headcountTotals(Number((await this.settings.get(s.tenantId)).partTimeFtePct))
    ).count;
    const lines = keys
      .map(k => ({ k, r: byMonth.get(periodEndMonthKey(k)) }))
      .filter((x): x is { k: string; r: NonNullable<typeof x.r> } => x.r !== undefined)
      .map(({ k, r }) => ({
        tenantId: s.tenantId,
        period: k,
        currentHeadcount: current,
        plannedHeadcount: Math.round(Number(r.headcount)),
        plannedFte: r.fte,
        notes: `Promovido do cenário ${s.code}`,
      }));
    const created = await this.prisma.$transaction(async tx => {
      const max = await tx.wfpPlanVersion.aggregate({
        where: { planId: plan.id },
        _max: { version: true },
      });
      const v = await tx.wfpPlanVersion.create({
        data: {
          tenantId: s.tenantId,
          planId: plan.id,
          version: (max._max.version ?? 0) + 1,
          label: `Cenário ${s.code}`,
          notes: `Promovido do cenário ${s.code} (${s.name}).`,
          createdById: user.id,
        },
      });
      await tx.wfpPositionPlan.createMany({ data: lines.map(l => ({ ...l, versionId: v.id })) });
      await tx.wfpScenario.update({
        where: { id },
        data: { status: 'PROMOTED', promotedPlanId: plan.id },
      });
      return v;
    });
    await this.audit.log(user.id, 'PROMOTE', WFP_AUDIT.SCENARIO, id, {
      planId: plan.id,
      versionId: created.id,
    });
    return { planVersionId: created.id, version: created.version, status: created.status };
  }

  async clone(user: CurrentUserData, scope: WfpScope, id: string) {
    this.access.assertCanWrite(user);
    this.assertRoleAllowed(scope);
    const src = await this.find(id);
    this.assertOpen(user, scope, src);
    const assumptions: WfpScenarioAssumption[] = await this.prisma.wfpScenarioAssumption.findMany({
      where: { scenarioId: id },
    });
    for (let attempt = 0; attempt < 5; attempt++) {
      const max = await this.prisma.wfpScenario.aggregate({
        where: { rootId: src.rootId },
        _max: { version: true },
      });
      try {
        const created = await this.prisma.$transaction(async tx => {
          const n = await tx.wfpScenario.create({
            data: {
              tenantId: src.tenantId,
              code: `${src.code}-v${(max._max.version ?? 0) + 1}`,
              rootId: src.rootId,
              version: (max._max.version ?? 0) + 1,
              name: src.name,
              type: src.type,
              description: src.description,
              startPeriod: src.startPeriod,
              horizonMonths: src.horizonMonths,
              restricted: src.restricted,
              allowedUserIds: src.allowedUserIds,
              reorgMoves:
                src.reorgMoves === null ? undefined : (src.reorgMoves as Prisma.InputJsonValue),
              restoredFrom: src.version,
              createdById: user.id,
            },
          });
          await tx.wfpScenarioAssumption.createMany({
            data: assumptions.map(({ id: _i, scenarioId: _s, ...a }) => ({
              ...a,
              scenarioId: n.id,
            })),
          });
          return n;
        });
        await this.audit.log(user.id, 'CREATE', WFP_AUDIT.SCENARIO, created.id, { from: id });
        return created;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível criar a nova versão. Tente novamente.');
  }

  async exportCsv(user: CurrentUserData, scope: WfpScope, id: string) {
    this.assertRoleAllowed(scope);
    const s = await this.find(id);
    this.assertOpen(user, scope, s);
    const results = await this.prisma.wfpScenarioResult.findMany({
      where: { scenarioId: id },
      orderBy: { period: 'asc' },
    });
    const lines = [
      'Período;Headcount;FTE;Custo de pessoal;Custo de implementação',
      ...results.map(r =>
        [
          r.period,
          r.headcount.toString(),
          r.fte.toString(),
          r.personnelCost.toFixed(2),
          r.implementationCost.toFixed(2),
        ].join(';'),
      ),
    ];
    await this.audit.log(user.id, 'EXPORT', WFP_AUDIT.EXPORT, id, {
      type: 'scenario-csv',
      restricted: s.restricted,
    });
    return { filename: `${s.code}.csv`, content: `\uFEFF${lines.join('\n')}` };
  }
}

export { WFP_SCENARIO_ROLES };
