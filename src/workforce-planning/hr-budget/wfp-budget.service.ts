// src/workforce-planning/hr-budget/wfp-budget.service.ts
// 12.6 Planeamento orçamental de RH. Custo real de partida lido do Payroll (sem reimplementar a
// folha); encargos vêm de configuração ou dos encargos efetivos do Payroll; tudo em `Decimal`.
// Versionado por `rootId` (v1, v2, …) com fluxo rascunho → revisão → validação (Finanças) →
// aprovação (Direção) → vigente, e reprevisão a meio do ano.
import { randomUUID } from 'crypto';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, WfpBudgetCategory } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpApprovalService } from '../wfp-approval.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService } from '../wfp-data.service';
import {
  BudgetAssumptions,
  BudgetExit,
  BudgetNewHire,
  convertCurrency,
  periodStartMonth,
  projectBudget,
  totalsOf,
  variance,
} from '../wfp-engine';
import { isEditable, nextStatus, WorkflowStatus } from '../wfp-workflow';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import {
  BudgetQueryDto,
  CreateBudgetDto,
  ProjectBudgetDto,
  ReplaceBudgetLinesDto,
  SetAssumptionsDto,
  WorkflowActionDto,
} from '../wfp.dto';

const D = (v: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(v);
const dec2 = (d: Prisma.Decimal): string => d.toFixed(2);

@Injectable()
export class WfpBudgetService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly approvals: WfpApprovalService,
    private readonly settings: WfpSettingsService,
  ) {}

  async list(q: BudgetQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.wfpHrBudget.findMany({
      where: { tenantId, ...(q.fiscalYear ? { fiscalYear: q.fiscalYear } : {}) },
      orderBy: [{ fiscalYear: 'desc' }, { rootId: 'asc' }, { version: 'desc' }],
      take: 300,
    });
    const sums = await this.prisma.wfpHrBudgetLine.groupBy({
      by: ['budgetId'],
      where: { budgetId: { in: rows.map(r => r.id) } },
      _sum: { amount: true },
    });
    const total = new Map(sums.map(s => [s.budgetId, s._sum.amount ?? D(0)]));
    return {
      rows: rows.map(r => ({ ...r, total: dec2(D(total.get(r.id) ?? 0)) })),
    };
  }

  private async nextCode(tenantId: string, fiscalYear: number): Promise<string> {
    const n = await this.prisma.wfpHrBudget.count({ where: { tenantId, fiscalYear, version: 1 } });
    return `ORC-${fiscalYear}-${String(n + 1).padStart(3, '0')}`;
  }

  /** Pressupostos iniciais: configuração do tenant + encargos efetivos do Payroll. */
  private async defaultAssumptions(tenantId: string) {
    const s = await this.settings.get(tenantId);
    const base = s.employerChargesPct == null ? await this.data.payrollBaseline() : null;
    const out: { key: string; value: number; note: string }[] = [
      { key: 'INFLATION_PCT', value: Number(s.defaultInflationPct), note: 'Definições do módulo' },
      {
        key: 'SALARY_ADJUST_PCT',
        value: Number(s.defaultSalaryAdjustPct),
        note: 'Definições do módulo',
      },
      { key: 'PROMOTION_PCT', value: Number(s.defaultPromotionPct), note: 'Definições do módulo' },
      {
        key: 'EMPLOYER_CHARGES_PCT',
        value:
          s.employerChargesPct != null
            ? Number(s.employerChargesPct)
            : (base?.derivedChargesPct ?? 0),
        note: s.employerChargesPct != null ? 'Definições do módulo' : 'Deduzido do Payroll real',
      },
    ];
    const fx = (s.exchangeRates ?? {}) as Record<string, number>;
    for (const [cur, rate] of Object.entries(fx))
      out.push({ key: `FX_${cur}`, value: Number(rate), note: 'Taxa configurada' });
    return out;
  }

  async create(user: CurrentUserData, scope: WfpScope, dto: CreateBudgetDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const assumptions = await this.defaultAssumptions(tenantId);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const row = await this.prisma.wfpHrBudget.create({
          data: {
            tenantId,
            code: await this.nextCode(tenantId, dto.fiscalYear),
            rootId: randomUUID(),
            version: 1,
            name: dto.name,
            fiscalYear: dto.fiscalYear,
            currency: dto.currency ?? s.baseCurrency,
            planVersionId: dto.planVersionId,
            isForecast: dto.isForecast ?? false,
            notes: dto.notes,
            createdById: user.id,
            assumptions: {
              create: assumptions.map(a => ({
                tenantId,
                key: a.key,
                value: a.value,
                note: a.note,
                updatedById: user.id,
              })),
            },
          },
        });
        await this.audit.log(user.id, 'CREATE', WFP_AUDIT.BUDGET, row.id, { code: row.code });
        return row;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível gerar um código único. Tente novamente.');
  }

  private async find(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const b = await this.prisma.wfpHrBudget.findFirst({ where: { id, tenantId } });
    if (!b) throw new NotFoundException('Orçamento não encontrado.');
    return b;
  }

  private assertEditable(b: { status: string }) {
    if (!isEditable(b.status as WorkflowStatus)) {
      throw new BadRequestException(
        'Só versões em rascunho podem ser editadas. Crie uma nova versão.',
      );
    }
  }

  async get(user: CurrentUserData, id: string, currency?: string) {
    const b = await this.find(id);
    const [lines, assumptions, history, s] = await Promise.all([
      this.prisma.wfpHrBudgetLine.findMany({
        where: { budgetId: id },
        orderBy: [{ month: 'asc' }],
      }),
      this.prisma.wfpCostAssumption.findMany({ where: { budgetId: id }, orderBy: { key: 'asc' } }),
      this.approvals.history(b.tenantId, 'BUDGET', id),
      this.settings.get(b.tenantId),
    ]);
    const t = totalsOf(lines);
    let rate: Prisma.Decimal | null = null;
    if (currency && currency !== b.currency) {
      const fx =
        assumptions.find(a => a.key === `FX_${currency}`)?.value ??
        (s.exchangeRates as Record<string, number> | null)?.[currency];
      if (fx == null)
        throw new BadRequestException(`Não há taxa de câmbio configurada para ${currency}.`);
      rate = D(fx);
    }
    const conv = (v: Prisma.Decimal): string => dec2(rate ? convertCurrency(v, rate) : v);
    const headcount = (await this.data.payrollBaseline()).headcount;
    await this.audit.log(user.id, 'READ', WFP_AUDIT.BUDGET, id, {});
    return {
      budget: b,
      displayCurrency: rate ? currency : b.currency,
      lines: lines.map(l => ({ ...l, amount: dec2(D(l.amount)) })),
      assumptions: assumptions.map(a => ({ ...a, value: a.value.toString() })),
      approvals: history,
      editable: isEditable(b.status),
      totals: {
        total: conv(t.total),
        byMonth: t.byMonth.map(conv),
        byCategory: Object.fromEntries(Object.entries(t.byCategory).map(([k, v]) => [k, conv(v)])),
        byDepartment: Object.fromEntries(
          Object.entries(t.byDepartment).map(([k, v]) => [k, conv(v)]),
        ),
      },
      kpis: {
        totalCost: conv(t.total),
        avgCostPerEmployee: headcount > 0 ? conv(t.total.div(headcount)) : null,
      },
    };
  }

  async setAssumptions(user: CurrentUserData, scope: WfpScope, id: string, dto: SetAssumptionsDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const b = await this.find(id);
    this.assertEditable(b);
    await this.prisma.$transaction(
      dto.assumptions.map(a =>
        this.prisma.wfpCostAssumption.upsert({
          where: { budgetId_key: { budgetId: id, key: a.key } },
          update: { value: a.value, note: a.note, updatedById: user.id },
          create: {
            tenantId: b.tenantId,
            budgetId: id,
            key: a.key,
            value: a.value,
            note: a.note,
            updatedById: user.id,
          },
        }),
      ),
    );
    // Histórico de pressupostos: cada alteração fica auditada com o valor novo.
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.ASSUMPTION, id, {
      assumptions: Object.fromEntries(dto.assumptions.map(a => [a.key, a.value])),
    });
    return { updated: dto.assumptions.length };
  }

  async replaceLines(
    user: CurrentUserData,
    scope: WfpScope,
    id: string,
    dto: ReplaceBudgetLinesDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const b = await this.find(id);
    this.assertEditable(b);
    await this.prisma.$transaction([
      this.prisma.wfpHrBudgetLine.deleteMany({ where: { budgetId: id, source: 'MANUAL' } }),
      this.prisma.wfpHrBudgetLine.createMany({
        data: dto.lines.map(l => ({
          ...l,
          tenantId: b.tenantId,
          budgetId: id,
          source: 'MANUAL' as const,
        })),
      }),
    ]);
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.BUDGET, id, {
      manualLines: dto.lines.length,
    });
    return { lines: dto.lines.length };
  }

  /** Projeção: custo atual (Payroll) + contratações aprovadas (12.3) + saídas previstas (12.1) + pressupostos. */
  async project(user: CurrentUserData, scope: WfpScope, id: string, dto: ProjectBudgetDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const b = await this.find(id);
    this.assertEditable(b);
    const [s, assumptionRows, baseline] = await Promise.all([
      this.settings.get(b.tenantId),
      this.prisma.wfpCostAssumption.findMany({ where: { budgetId: id } }),
      this.data.payrollBaseline(dto.basePeriod),
    ]);
    if (!baseline.period) {
      throw new BadRequestException(
        'Não há recibos emitidos no Payroll para usar como custo de partida.',
      );
    }
    const val = (key: string, fallback = 0): number =>
      Number(assumptionRows.find(a => a.key === key)?.value ?? fallback);
    const a: BudgetAssumptions = {
      inflationPct: val('INFLATION_PCT'),
      salaryAdjustPct: val('SALARY_ADJUST_PCT'),
      salaryAdjustMonth: dto.salaryAdjustMonth ?? 1,
      promotionPct: val('PROMOTION_PCT'),
      chargesPct: val('EMPLOYER_CHARGES_PCT', baseline.derivedChargesPct),
      recruitmentCostPerHire: s.recruitmentCostPerHire,
      trainingCostPerHire: s.trainingCostPerHire,
      severanceMonthsPerYear: Number(s.severanceMonthsPerYear),
      avgTenureYears: (
        await this.data.movements(new Date(Date.now() - 365 * 86_400_000), new Date())
      ).avgTenureYears,
    };

    // Contratações aprovadas com entrada no ano fiscal.
    const needs = await this.prisma.wfpHiringNeed.findMany({
      where: {
        tenantId: b.tenantId,
        status: { in: ['APPROVED', 'CONVERTED'] },
        neededBy: {
          gte: new Date(Date.UTC(b.fiscalYear, 0, 1)),
          lt: new Date(Date.UTC(b.fiscalYear + 1, 0, 1)),
        },
      },
    });
    const hires: BudgetNewHire[] = needs.map(n => {
      const lo = n.salaryMin ? D(n.salaryMin) : null;
      const hi = n.salaryMax ? D(n.salaryMax) : null;
      const mid = lo && hi ? lo.plus(hi).div(2) : (lo ?? hi ?? baseline.avgMonthlyBase);
      return {
        needId: n.id,
        departmentId: n.departmentId,
        quantity: n.quantity,
        monthlySalary: mid,
        startMonth: n.neededBy.getUTCMonth() + 1,
      };
    });

    // Saídas previstas na versão de plano ligada (ou na vigente do ano).
    const versionId =
      b.planVersionId ??
      (
        await this.prisma.wfpPlanVersion.findFirst({
          where: { tenantId: b.tenantId, status: 'ACTIVE', plan: { fiscalYear: b.fiscalYear } },
          select: { id: true },
        })
      )?.id;
    const exits: BudgetExit[] = [];
    if (versionId) {
      const moves = await this.prisma.wfpHeadcountMovement.findMany({
        where: { versionId, type: 'EXIT' },
      });
      const avgByDept = new Map(
        baseline.baselines.map(x => [
          x.departmentId,
          x.headcount > 0 ? D(x.monthly.BASE_SALARY ?? 0).div(x.headcount) : D(0),
        ]),
      );
      for (const m of moves) {
        if (!m.period.startsWith(String(b.fiscalYear))) continue;
        exits.push({
          departmentId: m.departmentId,
          quantity: m.quantity,
          monthlySalary: avgByDept.get(m.departmentId) ?? baseline.avgMonthlyBase,
          exitMonth: Math.min(12, periodStartMonth(m.period) + 1),
        });
      }
    }

    const lines = projectBudget(baseline.baselines, hires, exits, a);
    await this.prisma.$transaction([
      this.prisma.wfpHrBudgetLine.deleteMany({
        where: { budgetId: id, source: { not: 'MANUAL' } },
      }),
      this.prisma.wfpHrBudgetLine.createMany({
        data: lines.map(l => ({
          tenantId: b.tenantId,
          budgetId: id,
          departmentId: l.departmentId,
          category: l.category as WfpBudgetCategory,
          month: l.month,
          amount: l.amount,
          source: l.source,
          hiringNeedId: l.hiringNeedId,
        })),
      }),
    ]);
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.BUDGET, id, {
      projected: lines.length,
      basePeriod: baseline.period,
      hires: hires.length,
      exits: exits.length,
    });
    return {
      lines: lines.length,
      basePeriod: baseline.period,
      hires: hires.length,
      exits: exits.length,
    };
  }

  async act(user: CurrentUserData, scope: WfpScope, id: string, dto: WorkflowActionDto) {
    this.access.assertCanWrite(user);
    this.access.assertAuthority(scope, dto.action);
    const b = await this.find(id);
    const status = nextStatus('BUDGET', b.status, dto.action);
    if ((dto.action === 'REJECT' || dto.action === 'RETURN') && !dto.comment?.trim()) {
      throw new BadRequestException('Indique o motivo.');
    }
    await this.prisma.$transaction(async tx => {
      if (status === 'ACTIVE') {
        await tx.wfpHrBudget.updateMany({
          where: { tenantId: b.tenantId, rootId: b.rootId, status: 'ACTIVE', id: { not: id } },
          data: { status: 'ARCHIVED' },
        });
      }
      await tx.wfpHrBudget.update({
        where: { id },
        data: {
          status,
          ...(dto.action === 'SUBMIT' ? { submittedAt: new Date() } : {}),
          ...(dto.action === 'APPROVE' ? { approvedAt: new Date(), approvedById: user.id } : {}),
        },
      });
    });
    await this.approvals.record(
      b.tenantId,
      'BUDGET',
      id,
      dto.action,
      user.id,
      scope.roleName,
      dto.comment,
    );
    await this.audit.log(user.id, dto.action, WFP_AUDIT.BUDGET, id, { from: b.status, to: status });
    return { id, status };
  }

  /** Nova versão no mesmo orçamento (ou reprevisão a meio do ano). */
  async clone(user: CurrentUserData, scope: WfpScope, id: string, forecast: boolean) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const src = await this.find(id);
    const [lines, assumptions] = await Promise.all([
      this.prisma.wfpHrBudgetLine.findMany({ where: { budgetId: id } }),
      this.prisma.wfpCostAssumption.findMany({ where: { budgetId: id } }),
    ]);
    for (let attempt = 0; attempt < 5; attempt++) {
      const max = await this.prisma.wfpHrBudget.aggregate({
        where: { rootId: src.rootId },
        _max: { version: true },
      });
      try {
        const created = await this.prisma.$transaction(async tx => {
          const nb = await tx.wfpHrBudget.create({
            data: {
              tenantId: src.tenantId,
              code: src.code,
              rootId: src.rootId,
              version: (max._max.version ?? 0) + 1,
              name: src.name,
              fiscalYear: src.fiscalYear,
              currency: src.currency,
              planVersionId: src.planVersionId,
              isForecast: forecast || src.isForecast,
              notes: src.notes,
              restoredFrom: src.status === 'ARCHIVED' ? src.version : null,
              createdById: user.id,
            },
          });
          await tx.wfpHrBudgetLine.createMany({
            data: lines.map(({ id: _i, budgetId: _b, ...l }) => ({ ...l, budgetId: nb.id })),
          });
          await tx.wfpCostAssumption.createMany({
            data: assumptions.map(({ id: _i, budgetId: _b, updatedAt: _u, ...a }) => ({
              ...a,
              budgetId: nb.id,
            })),
          });
          return nb;
        });
        await this.audit.log(
          user.id,
          src.status === 'ARCHIVED' ? 'RESTORE' : 'CREATE',
          WFP_AUDIT.BUDGET,
          created.id,
          {
            from: id,
            forecast,
          },
        );
        return created;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível criar a nova versão. Tente novamente.');
  }

  async compare(a: string, b: string) {
    const [ba, bb] = await Promise.all([this.find(a), this.find(b)]);
    if (ba.rootId !== bb.rootId)
      throw new BadRequestException('Só se comparam versões do mesmo orçamento.');
    const [la, lb] = await Promise.all([
      this.prisma.wfpHrBudgetLine.findMany({ where: { budgetId: a } }),
      this.prisma.wfpHrBudgetLine.findMany({ where: { budgetId: b } }),
    ]);
    const ta = totalsOf(la);
    const tb = totalsOf(lb);
    const cats = new Set([...Object.keys(ta.byCategory), ...Object.keys(tb.byCategory)]);
    return {
      a: { id: a, version: ba.version, status: ba.status, total: dec2(ta.total) },
      b: { id: b, version: bb.version, status: bb.status, total: dec2(tb.total) },
      delta: dec2(tb.total.minus(ta.total)),
      byCategory: [...cats].map(c => ({
        category: c,
        a: dec2(ta.byCategory[c] ?? D(0)),
        b: dec2(tb.byCategory[c] ?? D(0)),
        delta: dec2((tb.byCategory[c] ?? D(0)).minus(ta.byCategory[c] ?? D(0))),
      })),
    };
  }

  /** Orçamento vs. realizado (custo patronal total emitido no Payroll, mês a mês). */
  async vsActual(id: string) {
    const b = await this.find(id);
    const lines = await this.prisma.wfpHrBudgetLine.findMany({ where: { budgetId: id } });
    const planned = totalsOf(lines).byMonth;
    const periods = Array.from(
      { length: 12 },
      (_, i) => `${b.fiscalYear}-${String(i + 1).padStart(2, '0')}`,
    );
    const slips = await this.prisma.payslip.groupBy({
      by: ['period'],
      where: { period: { in: periods }, status: { in: ['ISSUED', 'ACKNOWLEDGED'] } },
      _sum: { totalEmployerCost: true },
      _count: { _all: true },
    });
    const real = new Map(slips.map(s => [s.period, s._sum.totalEmployerCost ?? 0]));
    let cumPlanned = D(0);
    let cumActual = D(0);
    const rows = periods.map((period, i) => {
      const has = real.has(period);
      const actual = has ? D(real.get(period) ?? 0) : null;
      cumPlanned = cumPlanned.plus(planned[i]);
      if (actual) cumActual = cumActual.plus(actual);
      const v = actual ? variance(planned[i], actual) : null;
      return {
        period,
        planned: dec2(planned[i]),
        actual: actual ? dec2(actual) : null,
        variance: v ? dec2(v.amount) : null,
        variancePct: v?.pct ?? null,
        exceeded: v ? v.amount.gt(0) : false,
      };
    });
    const closed = rows.filter(r => r.actual !== null);
    const plannedClosed = closed.reduce((s, r) => s.plus(r.planned), D(0));
    const consumedPct = D(rows.reduce((s, r) => s.plus(r.planned), D(0))).isZero()
      ? null
      : cumActual
          .div(rows.reduce((s, r) => s.plus(r.planned), D(0)))
          .mul(100)
          .toDecimalPlaces(1)
          .toNumber();
    return {
      rows,
      consumedPct,
      deviation: dec2(cumActual.minus(plannedClosed)),
      deviationPct: variance(plannedClosed, cumActual).pct,
    };
  }

  async exportCsv(user: CurrentUserData, id: string) {
    const b = await this.find(id);
    const [lines, names] = await Promise.all([
      this.prisma.wfpHrBudgetLine.findMany({
        where: { budgetId: id },
        orderBy: [{ month: 'asc' }],
      }),
      this.data.departmentNames(),
    ]);
    const esc = (v: string) => (/[",;\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const rows = [
      ['Departamento', 'Rubrica', 'Mês', 'Valor', 'Moeda', 'Origem'].join(';'),
      ...lines.map(l =>
        [
          esc(l.departmentId != null ? (names.get(l.departmentId) ?? String(l.departmentId)) : '—'),
          l.category,
          String(l.month),
          dec2(D(l.amount)),
          b.currency,
          l.source,
        ].join(';'),
      ),
    ];
    await this.audit.log(user.id, 'EXPORT', WFP_AUDIT.EXPORT, id, {
      type: 'budget-csv',
      rows: lines.length,
    });
    return { filename: `${b.code}-v${b.version}.csv`, content: `\uFEFF${rows.join('\n')}` };
  }
}
