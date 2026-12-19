import { NineBoxRecalcService } from './nine-box-recalc.service';

function build() {
  const prisma = {
    performanceReview: { findMany: jest.fn().mockResolvedValue([]) },
    performanceGoal: { findMany: jest.fn().mockResolvedValue([]) },
    objective: { count: jest.fn().mockResolvedValue(0) },
    performanceCycle: { findMany: jest.fn().mockResolvedValue([{ id: 9 }]) },
  };
  const matrix = {
    snapshotCycles: jest.fn().mockResolvedValue({ configVersion: 1, saved: 2, unchanged: 0 }),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const svc = new NineBoxRecalcService(prisma as never, matrix as never, audit as never);
  return { svc, prisma, matrix, audit };
}

describe('NineBoxRecalcService', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('agrupa uma rajada de eventos do mesmo ciclo numa só execução', async () => {
    const { svc, matrix } = build();
    svc.onTrigger({ cycleId: 3 });
    svc.onTrigger({ cycleId: 3 });
    svc.onTrigger({ cycleId: 4 });
    expect(matrix.snapshotCycles).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(matrix.snapshotCycles).toHaveBeenCalledTimes(1);
    expect(matrix.snapshotCycles).toHaveBeenCalledWith([3, 4]);
  });

  it('evento sem ciclo (ex.: pesos alterados) recalcula os ciclos activos', async () => {
    const { svc, matrix, prisma } = build();
    svc.onTrigger({});
    await jest.advanceTimersByTimeAsync(5_000);
    expect(prisma.performanceCycle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 'ACTIVE' } }),
    );
    expect(matrix.snapshotCycles).toHaveBeenCalledWith([9]);
  });

  it('audita como SYSTEM só quando algo mudou', async () => {
    const { svc, matrix, audit } = build();
    svc.onTrigger({ cycleId: 3 });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 0,
        action: 'NINE_BOX_AUTO_RECALCULATED',
        actorType: 'SYSTEM',
      }),
    );
    audit.log.mockClear();
    matrix.snapshotCycles.mockResolvedValue({ configVersion: 1, saved: 0, unchanged: 5 });
    svc.onTrigger({ cycleId: 3 });
    await jest.advanceTimersByTimeAsync(5_000);
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('varrimento: avaliações e metas alteradas dão os ciclos a recalcular', async () => {
    const { svc, matrix, prisma } = build();
    prisma.performanceReview.findMany.mockResolvedValue([{ cycleId: 3 }]);
    prisma.performanceGoal.findMany.mockResolvedValue([{ cycleId: 4 }]);
    await svc.sweep();
    expect(matrix.snapshotCycles).toHaveBeenCalledWith([3, 4]);
  });

  it('varrimento sem alterações não calcula nada', async () => {
    const { svc, matrix } = build();
    await svc.sweep();
    expect(matrix.snapshotCycles).not.toHaveBeenCalled();
  });

  it('falha no cálculo devolve os ciclos à fila e não rebenta', async () => {
    const { svc, matrix } = build();
    matrix.snapshotCycles.mockRejectedValueOnce(new Error('bd em baixo'));
    svc.onTrigger({ cycleId: 3 });
    await jest.advanceTimersByTimeAsync(5_000);
    svc.schedule([]);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(matrix.snapshotCycles).toHaveBeenCalledTimes(2);
    expect(matrix.snapshotCycles).toHaveBeenLastCalledWith([3]);
  });
});
