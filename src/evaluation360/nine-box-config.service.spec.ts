import { BadRequestException } from '@nestjs/common';
import { NineBoxConfigService } from './nine-box-config.service';
import { UpdateNineBoxConfigDto } from './evaluation360.dto';

const valid = (): UpdateNineBoxConfigDto => ({
  performanceWeights: { formal: 50, objectives: 25, productivity: 15, competencies: 10 },
  potentialWeights: {
    learning: 20,
    adaptability: 20,
    leadership: 20,
    futureRoles: 20,
    competencyEvolution: 20,
  },
  thresholdMid: 55,
  thresholdHigh: 75,
  note: 'ajuste anual',
});

function build(active: unknown = null) {
  const tx = {
    nineBoxConfig: {
      findFirst: jest.fn().mockResolvedValue({ version: 2 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 7, ...data })),
    },
  };
  const prisma = {
    nineBoxConfig: { findFirst: jest.fn().mockResolvedValue(active) },
    $transaction: jest.fn().mockImplementation(fn => fn(tx)),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const events = { emit: jest.fn() };
  return {
    svc: new NineBoxConfigService(prisma as never, audit as never, events as never),
    prisma,
    tx,
    audit,
    events,
  };
}

describe('NineBoxConfigService', () => {
  it('ao guardar pesos novos emite o evento de recálculo', async () => {
    const { svc, events } = build();
    await svc.update(valid(), 5);
    expect(events.emit).toHaveBeenCalledWith('nine-box.config.updated', {});
  });

  it('sem registo usa a configuração de omissão (versão 0, 60/80)', async () => {
    const { svc } = build();
    const a = await svc.getActive();
    expect(a.version).toBe(0);
    expect(a.config.thresholds).toEqual({ mid: 60, high: 80 });
    expect(a.percent.performance.formal).toBe(40);
  });

  it('converte percentagens guardadas em fracções para o motor', async () => {
    const row = {
      version: 3,
      performanceWeights: { formal: 50, objectives: 25, productivity: 15, competencies: 10 },
      potentialWeights: {
        learning: 20,
        adaptability: 20,
        leadership: 20,
        futureRoles: 20,
        competencyEvolution: 20,
      },
      thresholdMid: 55,
      thresholdHigh: 75,
      note: null,
      createdAt: new Date('2026-12-01'),
    };
    const { svc } = build(row);
    const a = await svc.getActive();
    expect(a.config.performanceWeights.formal).toBe(0.5);
    expect(a.config.thresholds).toEqual({ mid: 55, high: 75 });
    expect(a.version).toBe(3);
  });

  it('cria nova versão, desactiva a anterior e regista em auditoria', async () => {
    const { svc, tx, audit } = build();
    await svc.update(valid(), 5);
    expect(tx.nineBoxConfig.updateMany).toHaveBeenCalledWith({
      where: { isActive: true },
      data: { isActive: false },
    });
    expect(tx.nineBoxConfig.create.mock.calls[0][0].data).toMatchObject({
      version: 3,
      isActive: true,
      createdById: 5,
      thresholdMid: 55,
    });
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'NINE_BOX_CONFIG_UPDATED', userId: 5 }),
    );
  });

  it('rejeita pesos que não somam 100%', async () => {
    const { svc, tx } = build();
    const dto = valid();
    dto.performanceWeights.formal = 10;
    await expect(svc.update(dto, 5)).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.nineBoxConfig.create).not.toHaveBeenCalled();
  });

  it.each([
    [80, 60],
    [60, 60],
    [0, 80],
    [60, 101],
  ])('rejeita limiares inválidos (médio %s, alto %s)', async (mid, high) => {
    const { svc } = build();
    const dto = { ...valid(), thresholdMid: mid, thresholdHigh: high };
    await expect(svc.update(dto, 5)).rejects.toBeInstanceOf(BadRequestException);
  });
});
