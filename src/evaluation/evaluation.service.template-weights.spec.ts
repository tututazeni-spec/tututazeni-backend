import { Test } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { EvaluationService } from './evaluation.service';
import { PrismaService } from '../prisma/prisma.service';
import { OneOnOneService } from '../one-on-one/one-on-one.service';

describe('EvaluationService — pesos dos critérios do modelo', () => {
  let svc: EvaluationService;
  const prisma: any = {
    evaluationTemplate: {
      create: jest.fn().mockResolvedValue({ id: 1 }),
      update: jest.fn().mockResolvedValue({ id: 1 }),
      findFirst: jest.fn().mockResolvedValue({ id: 1, criteria: [] }),
    },
    evaluationTemplateCriteria: { deleteMany: jest.fn() },
    $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(prisma)),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const mod = await Test.createTestingModule({
      providers: [
        EvaluationService,
        { provide: PrismaService, useValue: prisma },
        { provide: OneOnOneService, useValue: {} },
      ],
    }).compile();
    svc = mod.get(EvaluationService);
  });

  const link = (...weights: number[]) =>
    weights.map((weight, i) => ({ criteriaId: i + 1, weight }));

  it('create aceita pesos que somam 100', async () => {
    await svc.createTemplate({ name: 'M', criteria: link(33.33, 33.33, 33.34) } as any, 1);
    expect(prisma.evaluationTemplate.create).toHaveBeenCalled();
  });

  it.each([[[50, 40]], [[60, 50]], [[]]])('create rejeita pesos %j', async weights => {
    await expect(
      svc.createTemplate({ name: 'M', criteria: link(...weights) } as any, 1),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.evaluationTemplate.create).not.toHaveBeenCalled();
  });

  it('create rejeita modelo sem critérios', async () => {
    await expect(svc.createTemplate({ name: 'M' } as any, 1)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('update com critérios que não somam 100 é rejeitado', async () => {
    await expect(svc.updateTemplate(1, { criteria: link(70, 20) } as any)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.evaluationTemplateCriteria.deleteMany).not.toHaveBeenCalled();
  });

  it('update sem critérios (ex.: activar/desactivar) não valida pesos', async () => {
    await svc.updateTemplate(1, { isActive: false } as any);
    expect(prisma.evaluationTemplate.update).toHaveBeenCalled();
  });
});
