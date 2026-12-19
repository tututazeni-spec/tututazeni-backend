import { ConflictException, NotFoundException } from '@nestjs/common';
import { PerformanceEntryService } from './performance-entry.service';
import { NINE_BOX_EVENTS } from './nine-box-recalc.service';
import { CurrentUserData } from '../common/types/current-user';

const user = (id: number, role: string): CurrentUserData =>
  ({ id, email: 'x@y.z', active: true, roleId: 1, role: { id: 1, name: role } }) as CurrentUserData;

function build() {
  const prisma = {
    performanceCycle: {
      create: jest.fn().mockResolvedValue({ id: 3, name: 'C', type: 'ANNUAL' }),
      findUnique: jest.fn().mockResolvedValue({ id: 3, status: 'ACTIVE' }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: {
      findMany: jest.fn().mockResolvedValue([
        { id: 20, managerId: 10 },
        { id: 21, managerId: 10 },
      ]),
      findUnique: jest.fn().mockResolvedValue({ managerId: 10 }),
    },
    performanceReview: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    performanceGoal: {
      create: jest.fn().mockResolvedValue({ id: 5, cycleId: 3 }),
      findUnique: jest.fn().mockResolvedValue({ id: 5, userId: 20, cycleId: 3, targetValue: 200 }),
      update: jest.fn().mockResolvedValue({ id: 5, progress: 50 }),
      delete: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const events = { emit: jest.fn() };
  const svc = new PerformanceEntryService(prisma as never, audit as never, events as never);
  return { svc, prisma, audit, events };
}

describe('PerformanceEntryService', () => {
  it('openReviews é idempotente (skipDuplicates) e reporta os já existentes', async () => {
    const { svc, prisma } = build();
    const out = await svc.openReviews(3, user(1, 'RH'));
    expect(prisma.performanceReview.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(out).toEqual({ created: 1, alreadyExisting: 1 });
  });

  it('openReviews recusa ciclo inexistente ou inactivo', async () => {
    const a = build();
    a.prisma.performanceCycle.findUnique.mockResolvedValue(null);
    await expect(a.svc.openReviews(9, user(1, 'RH'))).rejects.toBeInstanceOf(NotFoundException);
    const b = build();
    b.prisma.performanceCycle.findUnique.mockResolvedValue({ id: 3, status: 'CLOSED' });
    await expect(b.svc.openReviews(3, user(1, 'RH'))).rejects.toBeInstanceOf(ConflictException);
  });

  it('pendentes: gestor só vê as suas; RH vê todas', async () => {
    const g = build();
    await g.svc.listPendingManager(user(10, 'GESTOR'));
    expect(g.prisma.performanceReview.findMany.mock.calls[0][0].where.reviewerId).toBe(10);
    const rh = build();
    await rh.svc.listPendingManager(user(1, 'RH'));
    expect(rh.prisma.performanceReview.findMany.mock.calls[0][0].where.reviewerId).toBeUndefined();
  });

  it('progresso calcula %, marca COMPLETED a 100% e emite goal.consolidated', async () => {
    const { svc, prisma, events } = build();
    await svc.updateProgress(5, { currentValue: 100 }, user(10, 'GESTOR'));
    expect(prisma.performanceGoal.update.mock.calls[0][0].data).toMatchObject({
      progress: 50,
      status: 'ON_TRACK',
    });
    expect(events.emit).toHaveBeenCalledWith(NINE_BOX_EVENTS.GOAL_CONSOLIDATED, { cycleId: 3 });
    await svc.updateProgress(5, { currentValue: 500 }, user(10, 'GESTOR'));
    expect(prisma.performanceGoal.update.mock.calls[1][0].data).toMatchObject({
      progress: 100,
      status: 'COMPLETED',
    });
  });

  it('IDOR: gestor de outra equipa e o próprio avaliado não escrevem metas (404, sem evento)', async () => {
    const { svc, prisma, events } = build();
    await expect(
      svc.updateProgress(5, { currentValue: 1 }, user(99, 'GESTOR')),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      svc.updateProgress(5, { currentValue: 1 }, user(20, 'COLABORADOR')),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.deleteGoal(5, user(99, 'GESTOR'))).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.performanceGoal.update).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  });

  it('o próprio lê as suas metas; outro colaborador não', async () => {
    const { svc } = build();
    await expect(svc.listGoals(20, undefined, user(20, 'COLABORADOR'))).resolves.toEqual([]);
    await expect(svc.listGoals(20, undefined, user(77, 'COLABORADOR'))).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('criar e apagar metas emitem o evento; ciclo inactivo → 409', async () => {
    const { svc, events, prisma } = build();
    await svc.createGoal(
      { userId: 20, cycleId: 3, title: 'M', targetValue: 10 },
      user(10, 'GESTOR'),
    );
    await svc.deleteGoal(5, user(10, 'GESTOR'));
    expect(events.emit).toHaveBeenCalledTimes(2);
    prisma.performanceCycle.findUnique.mockResolvedValue({ id: 3, status: 'CLOSED' });
    await expect(
      svc.createGoal({ userId: 20, cycleId: 3, title: 'M', targetValue: 10 }, user(10, 'GESTOR')),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
