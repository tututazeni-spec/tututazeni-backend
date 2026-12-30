import { BadRequestException } from '@nestjs/common';
import { setPlatformCurrency } from '../common/utils/money-format.util';
import { PayrollCalculationService } from './payroll-calculation.service';
import { PayslipsService } from './payslip/payslips.service';

describe('salários só em AOA', () => {
  const prisma = {
    payrollRun: { findUnique: jest.fn() },
    payslip: { create: jest.fn(), findFirst: jest.fn() },
  };

  beforeEach(() => setPlatformCurrency('USD'));
  afterEach(() => setPlatformCurrency(null));

  it('processRun recusa sem ler nem criar recibos', async () => {
    const service = Object.create(PayrollCalculationService.prototype) as PayrollCalculationService;
    Object.assign(service, { prisma });
    await expect(service.processRun(1)).rejects.toThrow(BadRequestException);
    expect(prisma.payslip.create).not.toHaveBeenCalled();
  });

  it('criar um recibo à mão recusa', async () => {
    const service = Object.create(PayslipsService.prototype) as PayslipsService;
    Object.assign(service, { prisma });
    await expect(service.create({ userId: 1, period: '2026-12' } as never)).rejects.toThrow(
      'A moeda da plataforma é USD.',
    );
    expect(prisma.payslip.create).not.toHaveBeenCalled();
  });
});
