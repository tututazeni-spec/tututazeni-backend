// Limpeza de ficheiros não associados: só apaga o que é antigo E nunca foi reclamado.
import { ORPHAN_GRACE_HOURS, UploadsCleanupService } from './uploads-cleanup.service';

const NOW = new Date('2027-03-10T04:30:00.000Z');

function build(batches: { id: string }[][], deleted = (ids: string[]) => ids.length) {
  const queue = [...batches];
  const prisma = {
    storedFile: {
      findMany: jest.fn().mockImplementation(() => Promise.resolve(queue.shift() ?? [])),
      deleteMany: jest
        .fn()
        .mockImplementation(({ where }) => Promise.resolve({ count: deleted(where.id.in) })),
    },
  };
  const audit = { logEntity: jest.fn().mockResolvedValue(undefined) };
  return { svc: new UploadsCleanupService(prisma as never, audit as never), prisma, audit };
}

describe('UploadsCleanupService.purgeOrphans', () => {
  it('procura só ficheiros não reclamados e mais antigos que a carência', async () => {
    const { svc, prisma } = build([[]]);
    await svc.purgeOrphans(NOW);
    const where = prisma.storedFile.findMany.mock.calls[0][0].where;
    expect(where.claimedAt).toBeNull();
    expect(where.createdAt.lt.getTime()).toBe(NOW.getTime() - ORPHAN_GRACE_HOURS * 3_600_000);
  });

  it('ao apagar volta a exigir «não reclamado» (corrida com uma associação em curso)', async () => {
    const { svc, prisma } = build([[{ id: 'a' }, { id: 'b' }]]);
    await svc.purgeOrphans(NOW);
    expect(prisma.storedFile.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['a', 'b'] }, claimedAt: null },
    });
  });

  it('devolve o que removeu de facto, não o que encontrou', async () => {
    const { svc } = build([[{ id: 'a' }, { id: 'b' }]], () => 1);
    expect(await svc.purgeOrphans(NOW)).toBe(1);
  });

  it('processa vários lotes até esgotar', async () => {
    const full = Array.from({ length: 500 }, (_, i) => ({ id: `f${i}` }));
    const { svc, prisma } = build([full, [{ id: 'z' }]]);
    expect(await svc.purgeOrphans(NOW)).toBe(501);
    expect(prisma.storedFile.deleteMany).toHaveBeenCalledTimes(2);
  });

  it('audita só execuções manuais que removeram algo', async () => {
    const a = build([[{ id: 'a' }]]);
    await a.svc.purgeOrphans(NOW);
    expect(a.audit.logEntity).not.toHaveBeenCalled();
    const b = build([[{ id: 'a' }]]);
    await b.svc.purgeOrphans(NOW, 9);
    expect(b.audit.logEntity).toHaveBeenCalledWith(9, 'DELETE', 'StoredFile', 'orphans', {
      removed: 1,
    });
    const c = build([[]]);
    await c.svc.purgeOrphans(NOW, 9);
    expect(c.audit.logEntity).not.toHaveBeenCalled();
  });
});
