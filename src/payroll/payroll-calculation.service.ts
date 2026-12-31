import { assertPayrollCurrency } from './payroll-currency';
import { toJson } from '../common/helpers/prisma-json';
// src/payslips/payroll-calculation.service.ts
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DEFAULT_OVERTIME_MULTIPLIER, PayrollEngineService } from './taxes/payroll-engine.service';
import type {
  PayrollContext,
  PayrollResult,
  PayrollLineItem,
} from './taxes/payroll-engine.service';
import { money, assertNetInvariant } from './taxes/money.util';

export interface PayrollInputs {
  absenceDays: number;
  overtimeHours: number;
  /** Majoração média ponderada pelas horas (1,5 = 150 %); ausente se não há horas extra. */
  overtimeRateMultiplier?: number;
  workingDaysInMonth: number;
}

export interface CalcOverrides {
  absenceDays?: number;
  overtimeHours?: number;
  bonusAmount?: number;
  advanceDeduction?: number;
}

/** Opções do "Novo Processamento" (payroll.md §2); guardadas em PayrollRun.scope.options. */
export interface PayrollRunOptions {
  includeNewEmployees: boolean;
  includeAbsences: boolean;
  includeOvertime: boolean;
  includeSubsidies: boolean;
  includePrizes: boolean;
  includeBonuses: boolean;
  applyDeductions: boolean;
  calculateInss: boolean;
  calculateIrt: boolean;
  applyFaults: boolean;
  applyDiscounts: boolean;
}

export const DEFAULT_RUN_OPTIONS: PayrollRunOptions = {
  includeNewEmployees: true,
  includeAbsences: true,
  includeOvertime: true,
  includeSubsidies: true,
  includePrizes: true,
  includeBonuses: true,
  applyDeductions: true,
  calculateInss: true,
  calculateIrt: true,
  applyFaults: true,
  applyDiscounts: true,
};

/** Junta as opções guardadas no scope do run com os valores por omissão. */
export function resolveRunOptions(scope: unknown): PayrollRunOptions {
  const raw = ((scope ?? {}) as { options?: Partial<PayrollRunOptions> }).options ?? {};
  const out = { ...DEFAULT_RUN_OPTIONS };
  for (const k of Object.keys(out) as Array<keyof PayrollRunOptions>) {
    if (typeof raw[k] === 'boolean') out[k] = raw[k] as boolean;
  }
  return out;
}

export interface PayrollRunLike {
  countryCode: string;
  taxYear: number | null;
  period: string;
  scope?: unknown;
}

export interface PayslipItemWriteData {
  code: string;
  name: string;
  type: 'EARNING' | 'DEDUCTION';
  value: number;
  isTaxable: boolean;
  calcType: 'FIXED' | 'PERCENT' | 'FORMULA' | 'TABLE' | null;
  isEmployerCost: boolean;
  order: number;
}

export interface CalculatedPayslip {
  data: Record<string, unknown>;
  items: PayslipItemWriteData[];
  result: PayrollResult;
}

export type ExceptionSeverity = 'ERROR' | 'WARNING';
export interface PayrollException {
  code: string;
  severity: ExceptionSeverity;
  message: string;
}

@Injectable()
export class PayrollCalculationService {
  private readonly logger = new Logger(PayrollCalculationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly engine: PayrollEngineService,
  ) {}

  /** Limites [início, fimExclusivo) do mês de "YYYY-MM". */
  private monthRange(period: string): { start: Date; end: Date } {
    const [y, m] = period.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, 1));
    const end = new Date(Date.UTC(y, m, 1));
    return { start, end };
  }

  workingDaysInMonth(period: string): number {
    const [y, m] = period.split('-').map(Number);
    if (!y || !m || m < 1 || m > 12) return 22;
    let count = 0;
    const d = new Date(Date.UTC(y, m - 1, 1));
    while (d.getUTCMonth() === m - 1) {
      const day = d.getUTCDay();
      if (day !== 0 && day !== 6) count++;
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return count || 22;
  }

  /** Expande [startDate, endDate] em dias úteis (chaves "YYYY-MM-DD") dentro do mês. */
  private weekdayKeysInRange(start: Date, end: Date, monthStart: Date, monthEnd: Date): string[] {
    const from = start < monthStart ? monthStart : start;
    const to = end < monthEnd ? end : new Date(monthEnd.getTime() - 1);
    const keys: string[] = [];
    const d = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
    while (d <= to) {
      const day = d.getUTCDay();
      if (day !== 0 && day !== 6) keys.push(d.toISOString().slice(0, 10));
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return keys;
  }

  /** Prémios e bónus identificam-se pelo código da componente; as restantes entram sempre. */
  private componentAllowed(code: string, opts: PayrollRunOptions): boolean {
    if (/BONUS|BONI|COMISS|COMMISSION/i.test(code)) return opts.includeBonuses;
    if (/PREMI|PRIZE|AWARD/i.test(code)) return opts.includePrizes;
    return true;
  }

  /**
   * Horas extra enviadas pelo fecho de assiduidade (`reason` = «ATT_CLOSE:<fecho>|<pedido>») trazem a
   * majoração do tipo de dia (normal, descanso, feriado…), configurável no módulo de ponto. Devolve
   * a média ponderada pelos minutos; os registos sem essa origem entram à majoração por omissão.
   */
  private async overtimeMultiplier(
    rows: Array<{ overtimeMinutes: number | null; reason: string | null }>,
  ): Promise<number | undefined> {
    const total = rows.reduce((a, r) => a + (r.overtimeMinutes ?? 0), 0);
    if (total <= 0) return undefined;
    const requestIds = rows
      .map(r => (r.reason?.startsWith('ATT_CLOSE:') ? r.reason.split('|')[1] : undefined))
      .filter((v): v is string => !!v);
    const rates = new Map<string, number>();
    if (requestIds.length > 0) {
      const found = await this.prisma.read.attOvertimeRequest.findMany({
        where: { id: { in: requestIds } },
        select: { id: true, rate: true },
      });
      for (const f of found) if (f.rate !== null) rates.set(f.id, Number(f.rate));
    }
    const weighted = rows.reduce((a, r) => {
      const id = r.reason?.startsWith('ATT_CLOSE:') ? r.reason.split('|')[1] : undefined;
      const rate = (id && rates.get(id)) || DEFAULT_OVERTIME_MULTIPLIER;
      return a + (r.overtimeMinutes ?? 0) * rate;
    }, 0);
    return Math.round((weighted / total) * 10000) / 10000;
  }

  async gatherInputs(userId: number, period: string): Promise<PayrollInputs> {
    const { start, end } = this.monthRange(period);
    const workingDaysInMonth = this.workingDaysInMonth(period);

    const unpaidTypes = await this.prisma.read.leaveTypeConfig.findMany({
      where: { isPaid: false },
      select: { code: true },
    });
    const unpaidCodes = unpaidTypes.map(t => t.code);

    const absentDayKeys = new Set<string>();

    if (unpaidCodes.length > 0) {
      const leaves = await this.prisma.read.leaveRequest.findMany({
        where: {
          userId,
          status: 'APPROVED',
          leaveTypeCode: { in: unpaidCodes },
          startDate: { lt: end },
          endDate: { gte: start },
        },
        select: { startDate: true, endDate: true },
      });
      for (const lv of leaves) {
        for (const k of this.weekdayKeysInRange(lv.startDate, lv.endDate, start, end)) {
          absentDayKeys.add(k);
        }
      }
    }

    const attendance = await this.prisma.read.userAttendance.findMany({
      where: { userId, status: 'ABSENT', date: { gte: start, lt: end } },
      select: { date: true },
    });
    for (const a of attendance) absentDayKeys.add(a.date.toISOString().slice(0, 10));

    const overtime = await this.prisma.read.overtimeRecord.findMany({
      where: { userId, status: { in: ['APPROVED', 'PAID'] }, date: { gte: start, lt: end } },
      select: { overtimeMinutes: true, reason: true },
    });
    const overtimeHours = money(
      overtime.reduce((sum, o) => sum + (o.overtimeMinutes ?? 0), 0) / 60,
    );
    const overtimeRateMultiplier = await this.overtimeMultiplier(overtime);

    return {
      absenceDays: absentDayKeys.size,
      overtimeHours,
      overtimeRateMultiplier,
      workingDaysInMonth,
    };
  }

  private lineValue(lines: PayrollLineItem[], code: string): number {
    return money(lines.filter(l => l.code === code).reduce((s, l) => s + l.value, 0));
  }

  async calculatePayslip(
    run: PayrollRunLike,
    user: { id: number },
    overrides: CalcOverrides = {},
  ): Promise<CalculatedPayslip> {
    const taxYear = run.taxYear ?? Number(run.period.slice(0, 4));
    const compensation = await this.prisma.read.employeeCompensation.findFirst({
      where: {
        userId: user.id,
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
      include: { components: true },
      orderBy: { effectiveFrom: 'desc' },
    });

    const inputs = await this.gatherInputs(user.id, run.period);
    const opts = resolveRunOptions(run.scope);
    // Faltas só descontam se estiverem incluídas E se "aplicar faltas" estiver activo.
    const useAbsences = opts.includeAbsences && opts.applyFaults;

    const ctx: PayrollContext = {
      userId: user.id,
      baseSalary: compensation?.baseSalary ?? 0,
      countryCode: run.countryCode,
      taxYear,
      // 0 (e não undefined) impede o motor de recorrer ao subsídio por omissão do país.
      foodAllowance: opts.includeSubsidies ? (compensation?.foodAllowance ?? undefined) : 0,
      transportAllowance: opts.includeSubsidies
        ? (compensation?.transportAllowance ?? undefined)
        : 0,
      absenceDays: useAbsences ? (overrides.absenceDays ?? inputs.absenceDays) : 0,
      overtimeHours: opts.includeOvertime ? (overrides.overtimeHours ?? inputs.overtimeHours) : 0,
      overtimeRateMultiplier: inputs.overtimeRateMultiplier,
      workingDaysInMonth: inputs.workingDaysInMonth,
      bonusAmount: opts.includeBonuses ? overrides.bonusAmount : undefined,
      advanceDeduction: opts.applyDiscounts ? overrides.advanceDeduction : undefined,
      skipInss: !opts.calculateInss,
      skipIrt: !opts.calculateIrt,
      skipOtherDeductions: !opts.applyDeductions,
      extraComponents: (compensation?.components ?? [])
        .filter(c => this.componentAllowed(c.componentCode, opts))
        .map(c => ({
          code: c.componentCode,
          value: c.value,
          isTaxable: true,
        })),
    };

    const result = await this.engine.calculate(ctx, run.period);

    const items: PayslipItemWriteData[] = result.lines.map((l, i) => ({
      code: l.code,
      name: l.name,
      type: l.type,
      value: money(l.value),
      isTaxable: l.isTaxable,
      calcType: (['FIXED', 'PERCENT', 'FORMULA', 'TABLE'].includes(l.calcType)
        ? l.calcType
        : null) as PayslipItemWriteData['calcType'],
      isEmployerCost: l.isEmployerCost,
      order: i,
    }));

    const totals = {
      grossSalary: money(result.grossSalary),
      totalDeductions: money(result.totalDeductions),
      netSalary: money(result.netSalary),
    };
    assertNetInvariant(totals);

    const data: Record<string, unknown> = {
      userId: user.id,
      period: run.period,
      countryCode: run.countryCode,
      baseSalary: this.lineValue(result.lines, 'BASE_SALARY'),
      mealAllowance: this.lineValue(result.lines, 'ALLOWANCE_FOOD'),
      otherAllowances: this.lineValue(result.lines, 'ALLOWANCE_TRANSPORT'),
      overtime: this.lineValue(result.lines, 'OVERTIME'),
      bonuses: this.lineValue(result.lines, 'BONUS'),
      vacationAllowance: 0,
      christmasAllowance: 0,
      grossSalary: totals.grossSalary,
      totalEarnings: money(result.totalEarnings),
      netSalary: totals.netSalary,
      totalDeductions: totals.totalDeductions,
      totalEmployerCost: money(result.totalEmployerCost),
      incomeTax: money(result.incomeTax),
      socialSecurity: money(result.employeeSocialSecurity),
      employerInss: money(result.employerSocialSecurity),
      healthInsurance: this.lineValue(result.lines, 'HEALTH_INSURANCE'),
      advanceDeduction: this.lineValue(result.lines, 'ADVANCE'),
      otherDeductions: this.lineValue(result.lines, 'UNION_FEE'),
      taxBracket: result.taxBracketApplied ?? null,
      calcInputs: {
        absenceDays: ctx.absenceDays,
        overtimeHours: ctx.overtimeHours,
        overtimeRateMultiplier: ctx.overtimeRateMultiplier ?? null,
        bonusAmount: ctx.bonusAmount ?? null,
        advanceDeduction: ctx.advanceDeduction ?? null,
        workingDaysInMonth: ctx.workingDaysInMonth,
      },
      calcSnapshot: toJson(result),
      status: 'DRAFT',
    };

    return { data, items, result };
  }

  detectExceptions(args: {
    period: string;
    user: { id: number; fullName?: string };
    compensation: { baseSalary: number; iban?: string | null } | null;
    result: { netSalary: number; grossSalary: number };
    minimumWage: number;
    usedFallbackConfig: boolean;
    prevNetSalary: number | null;
    conflictingPayslip: boolean;
  }): PayrollException[] {
    const ex: PayrollException[] = [];
    const { compensation, result } = args;

    if (!compensation) {
      ex.push({
        code: 'NO_COMPENSATION',
        severity: 'ERROR',
        message: 'Sem compensação activa registada.',
      });
    } else if (compensation.baseSalary <= 0) {
      ex.push({ code: 'ZERO_BASE_SALARY', severity: 'ERROR', message: 'Salário-base é 0.' });
    }

    if (result.netSalary < 0) {
      ex.push({
        code: 'NEGATIVE_NET',
        severity: 'ERROR',
        message: `Líquido negativo (${result.netSalary}).`,
      });
    }
    if (args.conflictingPayslip) {
      ex.push({
        code: 'DUPLICATE_PAYSLIP_FOR_PERIOD',
        severity: 'ERROR',
        message: `Já existe recibo de ${args.period} para este colaborador noutro run.`,
      });
    }
    if (result.netSalary >= 0 && result.netSalary < args.minimumWage) {
      ex.push({
        code: 'NET_BELOW_MINIMUM_WAGE',
        severity: 'WARNING',
        message: `Líquido ${result.netSalary} abaixo do salário mínimo ${args.minimumWage}.`,
      });
    }
    if (compensation && !compensation.iban) {
      ex.push({
        code: 'MISSING_BANK_DETAILS',
        severity: 'WARNING',
        message: 'IBAN em falta na compensação.',
      });
    }
    if (args.prevNetSalary && args.prevNetSalary > 0) {
      const variance = Math.abs(result.netSalary - args.prevNetSalary) / args.prevNetSalary;
      if (variance > 0.3) {
        ex.push({
          code: 'HIGH_VARIANCE_VS_PREV_MONTH',
          severity: 'WARNING',
          message: `Variação de ${(variance * 100).toFixed(0)}% face ao mês anterior.`,
        });
      }
    }
    if (args.usedFallbackConfig) {
      ex.push({
        code: 'USING_FALLBACK_TAX_CONFIG',
        severity: 'WARNING',
        message: 'CountryConfig em falta — cálculo com tabela fiscal por omissão.',
      });
    }
    return ex;
  }

  /**
   * Reavalia as exceções de um único recibo já calculado, refazendo os mesmos
   * lookups que o `processRun` faz inline para cada colaborador (config do país,
   * compensação activa, recibo do mês anterior, recibo em conflito noutro run).
   * Fonte ÚNICA de detecção de exceções — usada pelo `processRun` e pelo
   * `recalcPayslip` do workflow, para que um recalc de inputs volte a limpar
   * (ou a marcar) o `exceptions`/`hasExceptions` do recibo.
   * Lê via `this.prisma.read.*` (sem tx): são leituras pré-cálculo sem
   * necessidade de isolamento transaccional.
   *
   * `preloaded`: `countryCode`/`taxYear` são invariantes por run — o `processRun`
   * carrega a config UMA vez antes do loop de colaboradores e passa
   * `minimumWage`/`usedFallbackConfig` já derivados, evitando N
   * `loadCountryConfig` (com join a `irtBrackets`) dentro da janela da
   * transacção. O `recalcPayslip` (recibo único) chama sem `preloaded`.
   */
  async reassessExceptions(
    run: { id: number; countryCode: string; taxYear: number | null; period: string },
    user: { id: number; fullName?: string },
    result: PayrollResult,
    preloaded?: { minimumWage: number; usedFallbackConfig: boolean },
  ): Promise<PayrollException[]> {
    let minimumWage: number;
    let usedFallbackConfig: boolean;
    if (preloaded) {
      ({ minimumWage, usedFallbackConfig } = preloaded);
    } else {
      const config = await this.engine.loadCountryConfig(
        run.countryCode,
        run.taxYear ?? Number(run.period.slice(0, 4)),
      );
      minimumWage = config.minimumWage ?? 0;
      usedFallbackConfig = !('id' in (config as Record<string, unknown>));
    }

    const compensation = await this.prisma.read.employeeCompensation.findFirst({
      where: {
        userId: user.id,
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: new Date() } }],
      },
      orderBy: { effectiveFrom: 'desc' },
    });

    const prev = await this.prisma.read.payslip.findFirst({
      where: { userId: user.id, period: { lt: run.period }, status: { not: 'DRAFT' } },
      orderBy: { period: 'desc' },
      select: { netSalary: true },
    });

    const conflicting = await this.prisma.read.payslip.findFirst({
      where: { userId: user.id, period: run.period, runId: { not: run.id } },
      select: { id: true },
    });

    return this.detectExceptions({
      period: run.period,
      user,
      compensation,
      result,
      minimumWage,
      usedFallbackConfig,
      prevNetSalary: prev?.netSalary ?? null,
      conflictingPayslip: !!conflicting,
    });
  }

  async resolveTargetUsers(
    run: { scope: unknown },
    period?: string,
  ): Promise<Array<{ id: number; fullName: string }>> {
    const scope = (run.scope ?? {}) as { departmentIds?: number[]; userIds?: number[] };
    const where: Prisma.UserWhereInput = { active: true };
    if (scope.userIds?.length) where.id = { in: scope.userIds };
    else if (scope.departmentIds?.length) where.departmentId = { in: scope.departmentIds };
    // NB: User não tem countryCode — um scope vazio abrange todos os utilizadores activos.
    if (period && !resolveRunOptions(run.scope).includeNewEmployees) {
      // Exclui quem foi criado dentro (ou depois) do mês do processamento.
      where.createdAt = { lt: this.monthRange(period).start };
    }
    return this.prisma.read.user.findMany({ where, select: { id: true, fullName: true } });
  }

  async processRun(runId: number) {
    assertPayrollCurrency();
    const run = await this.prisma.payrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('PayrollRun não encontrado');

    const targets = await this.resolveTargetUsers(run, run.period);

    // countryCode/taxYear são invariantes por run — carrega a config UMA vez
    // (join a irtBrackets) e reutiliza para todos os colaboradores.
    const config = await this.engine.loadCountryConfig(
      run.countryCode,
      run.taxYear ?? Number(run.period.slice(0, 4)),
    );
    const minimumWage = config.minimumWage ?? 0;
    const usedFallbackConfig = !('id' in (config as Record<string, unknown>));

    let totalGross = 0,
      totalNet = 0,
      totalDeductions = 0,
      totalEmployerCost = 0;
    let exceptionsCount = 0,
      errorCount = 0;

    await this.prisma.$transaction(
      async tx => {
        await tx.payslipItem.deleteMany({
          where: { payslip: { runId, status: 'DRAFT' } },
        });
        await tx.payslip.deleteMany({
          where: { runId, status: 'DRAFT' },
        });

        for (const user of targets) {
          const calc = await this.calculatePayslip(
            {
              countryCode: run.countryCode,
              taxYear: run.taxYear,
              period: run.period,
              scope: run.scope,
            },
            user,
          );

          const exceptions = await this.reassessExceptions(
            {
              id: runId,
              countryCode: run.countryCode,
              taxYear: run.taxYear,
              period: run.period,
            },
            user,
            calc.result,
            { minimumWage, usedFallbackConfig },
          );
          const hasError = exceptions.some(e => e.severity === 'ERROR');
          exceptionsCount += exceptions.length;
          if (hasError) errorCount += 1;

          try {
            const created = await tx.payslip.create({
              data: {
                ...calc.data,
                runId,
                hasExceptions: exceptions.length > 0,
                exceptions: exceptions.length ? toJson(exceptions) : undefined,
              } as Prisma.PayslipUncheckedCreateInput,
            });
            if (calc.items.length) {
              await tx.payslipItem.createMany({
                data: calc.items.map(i => ({ ...i, payslipId: created.id })),
              });
            }
          } catch (e) {
            if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
              errorCount += 1;
              exceptionsCount += 1;
              continue;
            }
            throw e;
          }

          totalGross += calc.data.grossSalary as number;
          totalNet += calc.data.netSalary as number;
          totalDeductions += calc.data.totalDeductions as number;
          totalEmployerCost += calc.data.totalEmployerCost as number;
        }

        await tx.payrollRun.update({
          where: { id: runId },
          data: {
            employeeCount: targets.length,
            exceptionsCount,
            errorCount,
            totalGross: money(totalGross),
            totalNet: money(totalNet),
            totalDeductions: money(totalDeductions),
            totalEmployerCost: money(totalEmployerCost),
          },
        });
      },
      {
        // Calcula todos os colaboradores do run numa só transacção; o default (5s)
        // expira logo com algumas centenas de utilizadores.
        timeout: 10 * 60_000,
        maxWait: 10_000,
      },
    );

    return {
      employeeCount: targets.length,
      exceptionsCount,
      errorCount,
      totalGross: money(totalGross),
      totalNet: money(totalNet),
      totalDeductions: money(totalDeductions),
      totalEmployerCost: money(totalEmployerCost),
    };
  }
}
