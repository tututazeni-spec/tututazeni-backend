import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { PerformanceReviewService } from './performance-review.service';
import { NINE_BOX_EVENTS } from './nine-box-recalc.service';
import { CurrentUserData } from '../common/types/current-user';

const user = (id: number, role: string): CurrentUserData =>
  ({ id, email: 'x@y.z', active: true, roleId: 1, role: { id: 1, name: role } }) as CurrentUserData;

function build(review: Record<string, unknown> | null) {
  const tx = {
    performanceReview: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    competencyEvaluation: {
      deleteMany: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    performanceReview: {
      findFirst: jest.fn().mockResolvedValue(review),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    competency: { count: jest.fn().mockResolvedValue(1) },
    $transaction: jest.fn().mockImplementation(fn => fn(tx)),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const events = { emit: jest.fn() };
  const svc = new PerformanceReviewService(prisma as never, audit as never, events as never);
  return { svc, prisma, tx, audit, events };
}

const pending = (over: Record<string, unknown> = {}) => ({
  id: 1,
  userId: 20,
  cycleId: 3,
  reviewerId: 10,
  status: 'PENDING_MANAGER',
  cycle: { scoreScale: 5 },
  user: { managerId: 10 },
  ...over,
});

describe('PerformanceReviewService', () => {
  it('gestor designado publica e emite os eventos da matriz', async () => {
    const { svc, tx, events, audit } = build(pending());
    const out = await svc.submitManagerReview(
      1,
      {
        score: 4,
        potentialScore: 4,
        competencyEvaluations: [{ competencyId: 7, evaluatedLevel: 4 }],
      },
      user(10, 'GESTOR'),
    );
    expect(out).toEqual({ id: 1, status: 'PUBLISHED' }); // sem nota na resposta
    expect(tx.performanceReview.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1, status: 'PENDING_MANAGER' } }),
    );
    expect(tx.competencyEvaluation.createMany).toHaveBeenCalled();
    const names = events.emit.mock.calls.map(c => c[0]);
    expect(names).toEqual([
      NINE_BOX_EVENTS.REVIEW_APPROVED,
      NINE_BOX_EVENTS.POTENTIAL_COMPLETED,
      NINE_BOX_EVENTS.COMPETENCY_UPDATED,
    ]);
    expect(JSON.stringify(audit.log.mock.calls[0][0])).not.toContain('"score"');
  });

  it('sem potencial nem competências só emite a aprovação', async () => {
    const { svc, events } = build(pending());
    await svc.submitManagerReview(1, { score: 3 }, user(10, 'GESTOR'));
    expect(events.emit.mock.calls.map(c => c[0])).toEqual([NINE_BOX_EVENTS.REVIEW_APPROVED]);
  });

  it('gestor de outra equipa recebe 404 (IDOR) e nada é escrito', async () => {
    const { svc, prisma, events } = build(pending());
    await expect(
      svc.submitManagerReview(1, { score: 3 }, user(99, 'GESTOR')),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('sem avaliador designado vale o gestor directo do avaliado', async () => {
    const { svc } = build(pending({ reviewerId: null, user: { managerId: 55 } }));
    await expect(
      svc.submitManagerReview(1, { score: 3 }, user(55, 'GESTOR')),
    ).resolves.toBeDefined();
  });

  it('RH pode submeter por qualquer equipa', async () => {
    const { svc } = build(pending());
    await expect(svc.submitManagerReview(1, { score: 3 }, user(99, 'RH'))).resolves.toBeDefined();
  });

  it('estado inválido → 409; nota acima da escala → 400; competência inexistente → 400', async () => {
    await expect(
      build(pending({ status: 'PUBLISHED' })).svc.submitManagerReview(
        1,
        { score: 3 },
        user(10, 'GESTOR'),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      build(pending()).svc.submitManagerReview(1, { score: 6 }, user(10, 'GESTOR')),
    ).rejects.toBeInstanceOf(BadRequestException);
    const b = build(pending());
    b.prisma.competency.count.mockResolvedValue(0);
    await expect(
      b.svc.submitManagerReview(
        1,
        { score: 3, competencyEvaluations: [{ competencyId: 7, evaluatedLevel: 3 }] },
        user(10, 'GESTOR'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('submissão concorrente: perde a corrida → 409 sem eventos', async () => {
    const b = build(pending());
    b.tx.performanceReview.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      b.svc.submitManagerReview(1, { score: 3 }, user(10, 'GESTOR')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(b.events.emit).not.toHaveBeenCalled();
  });

  it('finalizar só a partir de PUBLISHED', async () => {
    const ok = build(pending({ status: 'PUBLISHED' }));
    await expect(ok.svc.finalize(1, user(1, 'RH'))).resolves.toEqual({
      id: 1,
      status: 'FINALIZED',
    });
    expect(ok.events.emit).toHaveBeenCalledWith(NINE_BOX_EVENTS.REVIEW_APPROVED, { cycleId: 3 });
    await expect(build(pending()).svc.finalize(1, user(1, 'RH'))).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(build(null).svc.finalize(1, user(1, 'RH'))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
