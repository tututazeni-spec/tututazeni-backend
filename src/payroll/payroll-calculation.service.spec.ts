import { Test } from '@nestjs/testing';
import { PayrollCalculationService } from './payroll-calculation.service';
import { PayrollEngineService } from './taxes/payroll-engine.service';
import { PrismaService } from '../prisma/prisma.service';
import { money } from './taxes/money.util';

const prismaMock = () => {
  const m: any = {
    read: {
      leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
      leaveTypeConfig: { findMany: jest.fn().mockResolvedValue([]) },
      userAttendance: { findMany: jest.fn().mockResolvedValue([]) },
      overtimeRecord: { findMany: jest.fn().mockResolvedValue([]) },
      attOvertimeRequest: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      employeeCompensation: { findFirst: jest.fn().mockResolvedValue(null) },
      payslip: { findFirst: jest.fn().mockResolvedValue(null) },
    },
  };
  return m;
};

describe('PayrollCalculationService.gatherInputs', () => {
  let svc: PayrollCalculationService;
  let prisma: any;

  beforeEach(async () => {
    prisma = prismaMock();
    const mod = await Test.createTestingModule({
      providers: [
        PayrollCalculationService,
        { provide: PrismaService, useValue: prisma },
        { provide: PayrollEngineService, useValue: { calculate: jest.fn() } },
      ],
    }).compile();
    svc = mod.get(PayrollCalculationService);
  });

  it('counts Mon-Fri working days for the period', () => {
    expect(svc.workingDaysInMonth('2026-09')).toBe(22); // Sep 2026: 22 weekdays
    expect(svc.workingDaysInMonth('not-a-date')).toBe(22);
  });

  it('sums approved unpaid-leave workDays overlapping the month', async () => {
    prisma.read.leaveTypeConfig.findMany.mockResolvedValue([{ code: 'UNPAID' }]);
    prisma.read.leaveRequest.findMany.mockResolvedValue([
      {
        leaveTypeCode: 'UNPAID',
        startDate: new Date('2026-09-10'),
        endDate: new Date('2026-09-14'),
        workDays: 3,
      },
    ]);
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.absenceDays).toBe(3);
  });

  it('adds ABSENT attendance days without double-counting leave days', async () => {
    prisma.read.leaveTypeConfig.findMany.mockResolvedValue([{ code: 'UNPAID' }]);
    prisma.read.leaveRequest.findMany.mockResolvedValue([
      {
        leaveTypeCode: 'UNPAID',
        startDate: new Date('2026-09-10'),
        endDate: new Date('2026-09-10'),
        workDays: 1,
      },
    ]);
    prisma.read.userAttendance.findMany.mockResolvedValue([
      { date: new Date('2026-09-10'), status: 'ABSENT' }, // same day — not double counted
      { date: new Date('2026-09-15'), status: 'ABSENT' },
    ]);
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.absenceDays).toBe(2);
  });

  it('converts approved/paid overtime minutes to hours', async () => {
    prisma.read.overtimeRecord.findMany.mockResolvedValue([
      { overtimeMinutes: 90, status: 'APPROVED' },
      { overtimeMinutes: 30, status: 'PAID' },
    ]);
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.overtimeHours).toBe(2);
    // sem origem de assiduidade: majoração por omissão (150 %)
    expect(r.overtimeRateMultiplier).toBe(1.5);
    expect(prisma.read.attOvertimeRequest.findMany).not.toHaveBeenCalled();
  });

  it('sem horas extra não há multiplicador', async () => {
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.overtimeRateMultiplier).toBeUndefined();
  });

  it('usa a majoração de cada pedido do fecho de assiduidade, ponderada pelos minutos', async () => {
    prisma.read.overtimeRecord.findMany.mockResolvedValue([
      { overtimeMinutes: 60, reason: 'ATT_CLOSE:c1|r1' }, // dia normal, ×1,5
      { overtimeMinutes: 60, reason: 'ATT_CLOSE:c1|r2' }, // feriado, ×2,5
      { overtimeMinutes: 120, reason: 'manual' }, // sem origem: ×1,5 por omissão
    ]);
    prisma.read.attOvertimeRequest.findMany.mockResolvedValue([
      { id: 'r1', rate: 1.5 },
      { id: 'r2', rate: 2.5 },
    ]);
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.overtimeHours).toBe(4);
    // (60×1,5 + 60×2,5 + 120×1,5) / 240 = 1,75
    expect(r.overtimeRateMultiplier).toBe(1.75);
  });

  it('pedido sem majoração gravada cai na majoração por omissão', async () => {
    prisma.read.overtimeRecord.findMany.mockResolvedValue([
      { overtimeMinutes: 60, reason: 'ATT_CLOSE:c1|r1' },
    ]);
    prisma.read.attOvertimeRequest.findMany.mockResolvedValue([{ id: 'r1', rate: null }]);
    const r = await svc.gatherInputs(1, '2026-09');
    expect(r.overtimeRateMultiplier).toBe(1.5);
  });
});

describe('PayrollCalculationService.calculatePayslip', () => {
  let svc: PayrollCalculationService;
  let prisma: any;
  let engine: any;

  beforeEach(async () => {
    prisma = prismaMock();
    engine = { calculate: jest.fn() };
    const mod = await Test.createTestingModule({
      providers: [
        PayrollCalculationService,
        { provide: PrismaService, useValue: prisma },
        { provide: PayrollEngineService, useValue: engine },
      ],
    }).compile();
    svc = mod.get(PayrollCalculationService);
  });

  const engineResult = {
    userId: 1,
    period: '2026-09',
    countryCode: 'AO',
    taxYear: 2026,
    lines: [
      {
        code: 'BASE_SALARY',
        name: 'Salário Base',
        type: 'EARNING',
        value: 100000,
        isTaxable: true,
        calcType: 'FIXED',
        isEmployerCost: false,
      },
      {
        code: 'ALLOWANCE_FOOD',
        name: 'Subsídio de Alimentação',
        type: 'EARNING',
        value: 25000,
        isTaxable: false,
        calcType: 'FIXED',
        isEmployerCost: false,
      },
      {
        code: 'INSS_EMPLOYEE',
        name: 'INSS Colaborador (3%)',
        type: 'DEDUCTION',
        value: 3000,
        isTaxable: false,
        calcType: 'PERCENT',
        isEmployerCost: false,
      },
      {
        code: 'IRT',
        name: 'IRT',
        type: 'DEDUCTION',
        value: 3230,
        isTaxable: false,
        calcType: 'TABLE',
        isEmployerCost: false,
      },
    ],
    totalEarnings: 125000,
    totalTaxableBase: 100000,
    grossSalary: 125000,
    totalDeductions: 6230,
    netSalary: 118770,
    employerSocialSecurity: 8000,
    totalEmployerCost: 133625,
    incomeTax: 3230,
    employeeSocialSecurity: 3000,
    taxBracketApplied: '11% (100.000 – 150.000 AOA)',
  };

  it('maps engine lines to PayslipItem write data with isEmployerCost + order', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      foodAllowance: 25000,
      components: [],
    });
    const out = await svc.calculatePayslip(
      { countryCode: 'AO', taxYear: 2026, period: '2026-09' },
      { id: 1 },
    );
    expect(out.items).toHaveLength(4);
    expect(out.items[0]).toMatchObject({
      code: 'BASE_SALARY',
      type: 'EARNING',
      order: 0,
      isEmployerCost: false,
    });
    expect(out.items.map(i => i.order)).toEqual([0, 1, 2, 3]);
  });

  it('fills the fixed compat columns from named lines', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      foodAllowance: 25000,
      components: [],
    });
    const out = await svc.calculatePayslip(
      { countryCode: 'AO', taxYear: 2026, period: '2026-09' },
      { id: 1 },
    );
    expect(out.data.baseSalary).toBe(100000);
    expect(out.data.mealAllowance).toBe(25000);
    expect(out.data.incomeTax).toBe(3230);
    expect(out.data.socialSecurity).toBe(3000);
    expect(out.data.grossSalary).toBe(125000);
    expect(out.data.netSalary).toBe(118770);
    expect(out.data.status).toBe('DRAFT');
  });

  it('passes overrides into the engine context', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      components: [],
    });
    await svc.calculatePayslip(
      { countryCode: 'AO', taxYear: 2026, period: '2026-09' },
      { id: 1 },
      { absenceDays: 2, bonusAmount: 5000 },
    );
    const [ctx] = engine.calculate.mock.calls[0];
    expect(ctx.absenceDays).toBe(2);
    expect(ctx.bonusAmount).toBe(5000);
  });

  it('defaults taxYear to the year of the period when run.taxYear is null', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      components: [],
    });
    await svc.calculatePayslip({ countryCode: 'AO', taxYear: null, period: '2026-09' }, { id: 1 });
    const [ctx] = engine.calculate.mock.calls[0];
    expect(ctx.taxYear).toBe(2026);
  });

  it('opções do run desligam subsídios, horas extra, faltas, INSS, IRT e deduções', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      foodAllowance: 25000,
      components: [
        { componentCode: 'PREMIO', value: 1000 },
        { componentCode: 'BONUS_ANUAL', value: 2000 },
        { componentCode: 'HORAS_NOCTURNAS', value: 300 },
      ],
    });
    await svc.calculatePayslip(
      {
        countryCode: 'AO',
        taxYear: 2026,
        period: '2026-09',
        scope: {
          options: {
            includeSubsidies: false,
            includeOvertime: false,
            applyFaults: false,
            includePrizes: false,
            includeBonuses: false,
            calculateInss: false,
            calculateIrt: false,
            applyDeductions: false,
          },
        },
      },
      { id: 1 },
      { absenceDays: 2, overtimeHours: 4, bonusAmount: 5000 },
    );
    const [ctx] = engine.calculate.mock.calls[0];
    expect(ctx).toMatchObject({
      foodAllowance: 0,
      transportAllowance: 0,
      absenceDays: 0,
      overtimeHours: 0,
      skipInss: true,
      skipIrt: true,
      skipOtherDeductions: true,
    });
    expect(ctx.bonusAmount).toBeUndefined();
    // prémios/bónus saem; componentes não classificadas continuam a entrar
    expect(ctx.extraComponents.map((c: any) => c.code)).toEqual(['HORAS_NOCTURNAS']);
  });

  it('sem opções, mantém o comportamento por omissão (tudo incluído)', async () => {
    engine.calculate.mockResolvedValue(engineResult);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      foodAllowance: 25000,
      components: [{ componentCode: 'PREMIO', value: 1000 }],
    });
    await svc.calculatePayslip(
      { countryCode: 'AO', taxYear: 2026, period: '2026-09' },
      { id: 1 },
      { absenceDays: 2 },
    );
    const [ctx] = engine.calculate.mock.calls[0];
    expect(ctx).toMatchObject({
      foodAllowance: 25000,
      absenceDays: 2,
      skipInss: false,
      skipIrt: false,
      skipOtherDeductions: false,
    });
    expect(ctx.extraComponents).toHaveLength(1);
  });

  it('resolveTargetUsers exclui novos colaboradores do mês quando includeNewEmployees=false', async () => {
    await svc.resolveTargetUsers({ scope: { options: { includeNewEmployees: false } } }, '2026-09');
    const where = prisma.read.user.findMany.mock.calls[0][0].where;
    expect(where.createdAt).toEqual({ lt: new Date(Date.UTC(2026, 8, 1)) });
  });
});

describe('PayrollCalculationService.detectExceptions', () => {
  let svc: PayrollCalculationService;
  beforeEach(async () => {
    const mod = await Test.createTestingModule({
      providers: [
        PayrollCalculationService,
        { provide: PrismaService, useValue: prismaMock() },
        { provide: PayrollEngineService, useValue: { calculate: jest.fn() } },
      ],
    }).compile();
    svc = mod.get(PayrollCalculationService);
  });

  const base = {
    period: '2026-09',
    user: { id: 1, fullName: 'Ana' },
    compensation: { baseSalary: 100000, iban: 'AO06000000000000000000000' } as any,
    result: { netSalary: 90000, grossSalary: 100000 } as any,
    minimumWage: 70000,
    usedFallbackConfig: false,
    prevNetSalary: 90000,
    conflictingPayslip: false,
  };

  it('flags NO_COMPENSATION as ERROR', () => {
    const ex = svc.detectExceptions({ ...base, compensation: null });
    expect(ex.find(e => e.code === 'NO_COMPENSATION')?.severity).toBe('ERROR');
  });
  it('flags ZERO_BASE_SALARY as ERROR', () => {
    const ex = svc.detectExceptions({ ...base, compensation: { baseSalary: 0 } as any });
    expect(ex.find(e => e.code === 'ZERO_BASE_SALARY')?.severity).toBe('ERROR');
  });
  it('flags NEGATIVE_NET as ERROR', () => {
    const ex = svc.detectExceptions({
      ...base,
      result: { netSalary: -10, grossSalary: 100 } as any,
    });
    expect(ex.find(e => e.code === 'NEGATIVE_NET')?.severity).toBe('ERROR');
  });
  it('flags DUPLICATE_PAYSLIP_FOR_PERIOD as ERROR', () => {
    const ex = svc.detectExceptions({ ...base, conflictingPayslip: true });
    expect(ex.find(e => e.code === 'DUPLICATE_PAYSLIP_FOR_PERIOD')?.severity).toBe('ERROR');
  });
  it('flags NET_BELOW_MINIMUM_WAGE as WARNING', () => {
    const ex = svc.detectExceptions({
      ...base,
      result: { netSalary: 50000, grossSalary: 60000 } as any,
    });
    expect(ex.find(e => e.code === 'NET_BELOW_MINIMUM_WAGE')?.severity).toBe('WARNING');
  });
  it('flags MISSING_BANK_DETAILS as WARNING', () => {
    const ex = svc.detectExceptions({
      ...base,
      compensation: { baseSalary: 100000, iban: '' } as any,
    });
    expect(ex.find(e => e.code === 'MISSING_BANK_DETAILS')?.severity).toBe('WARNING');
  });
  it('flags HIGH_VARIANCE_VS_PREV_MONTH when abs delta > 30%', () => {
    const ex = svc.detectExceptions({
      ...base,
      result: { netSalary: 40000, grossSalary: 50000 } as any,
      prevNetSalary: 90000,
    });
    expect(ex.find(e => e.code === 'HIGH_VARIANCE_VS_PREV_MONTH')?.severity).toBe('WARNING');
  });
  it('flags USING_FALLBACK_TAX_CONFIG as WARNING', () => {
    const ex = svc.detectExceptions({ ...base, usedFallbackConfig: true });
    expect(ex.find(e => e.code === 'USING_FALLBACK_TAX_CONFIG')?.severity).toBe('WARNING');
  });
  it('returns [] for a clean payslip', () => {
    expect(svc.detectExceptions(base)).toEqual([]);
  });
});

describe('PayrollCalculationService.processRun', () => {
  let svc: PayrollCalculationService;
  let prisma: any;
  let engine: any;

  beforeEach(async () => {
    prisma = prismaMock();
    prisma.payrollRun = { findUnique: jest.fn(), update: jest.fn().mockResolvedValue({}) };
    prisma.payslip = {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 10 }),
    };
    prisma.payslipItem = {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
    engine = {
      calculate: jest.fn().mockResolvedValue({
        lines: [],
        grossSalary: 125000,
        totalDeductions: 6230,
        netSalary: 118770,
        totalEarnings: 125000,
        totalEmployerCost: 133625,
        incomeTax: 3230,
        employeeSocialSecurity: 3000,
        employerSocialSecurity: 8000,
        taxBracketApplied: 'x',
      }),
      loadCountryConfig: jest.fn().mockResolvedValue({ id: 1, minimumWage: 70000 }),
    };
    const mod = await Test.createTestingModule({
      providers: [
        PayrollCalculationService,
        { provide: PrismaService, useValue: prisma },
        { provide: PayrollEngineService, useValue: engine },
      ],
    }).compile();
    svc = mod.get(PayrollCalculationService);
  });

  it('recreates payslips for all targets and returns the totals snapshot', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 1,
      period: '2026-09',
      countryCode: 'AO',
      taxYear: 2026,
      scope: { userIds: [1, 2] },
    });
    prisma.read.user.findMany.mockResolvedValue([
      { id: 1, fullName: 'Ana' },
      { id: 2, fullName: 'Rui' },
    ]);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue({
      baseSalary: 100000,
      components: [],
    });

    const snap = await svc.processRun(1);

    expect(prisma.payslip.deleteMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { runId: 1, status: 'DRAFT' } }),
    );
    expect(prisma.payslip.create).toHaveBeenCalledTimes(2);
    // config do país é carregada UMA vez por run, não por colaborador
    expect(engine.loadCountryConfig).toHaveBeenCalledTimes(1);
    expect(snap.employeeCount).toBe(2);
    expect(snap.totalNet).toBe(money(118770 * 2));
    expect(snap.errorCount).toBe(0);
  });

  it('counts NO_COMPENSATION as an error exception', async () => {
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 1,
      period: '2026-09',
      countryCode: 'AO',
      taxYear: 2026,
      scope: { userIds: [1] },
    });
    prisma.read.user.findMany.mockResolvedValue([{ id: 1, fullName: 'Ana' }]);
    prisma.read.employeeCompensation.findFirst.mockResolvedValue(null);

    const snap = await svc.processRun(1);
    expect(snap.errorCount).toBeGreaterThanOrEqual(1);
    expect(snap.exceptionsCount).toBeGreaterThanOrEqual(1);
  });
});
