import { TaPrivacyService } from './ta-privacy.service';
import { CurrentUserData } from '../../common/types/current-user';

const SETTINGS = { tenantId: 't1', retentionDays: 30, timezone: 'Africa/Luanda' };
const USER = { id: 7 } as CurrentUserData;

function build() {
  const prisma = {
    attTimeEntry: {
      count: jest.fn().mockResolvedValue(3),
      updateMany: jest.fn().mockResolvedValue({ count: 3 }),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'e1',
          tenantId: 't1',
          userId: 7,
          localDate: new Date('2026-12-01T00:00:00Z'),
          latitude: -8.8,
          longitude: 13.2,
        },
      ]),
    },
    attDay: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'd1', tenantId: 't1', date: new Date('2026-12-01T00:00:00Z') }]),
    },
    attJustification: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'j1',
          tenantId: 't1',
          date: new Date('2026-12-01T00:00:00Z'),
          attachments: ['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB'],
        },
      ]),
    },
    attCorrectionRequest: { findMany: jest.fn().mockResolvedValue([]) },
    attOvertimeRequest: { findMany: jest.fn().mockResolvedValue([]) },
    attTimeBankLedger: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const ctx = {
    settings: jest.fn().mockResolvedValue(SETTINGS),
    today: jest.fn().mockReturnValue('2026-12-18'),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const svc = new TaPrivacyService(prisma as never, ctx as never, audit as never);
  return { svc, prisma, audit };
}

describe('TaPrivacyService — retenção', () => {
  it('calcula o corte como hoje − retentionDays e só anonimiza marcações anteriores', async () => {
    const { svc, prisma } = build();
    const r = await svc.runRetention(USER, false);
    expect(r.cutoff).toBe('2026-11-18');
    expect(r.entries).toBe(3);
    const arg = prisma.attTimeEntry.updateMany.mock.calls[0][0];
    expect(arg.where.tenantId).toBe('t1');
    expect(arg.where.localDate.lt).toEqual(new Date('2026-11-18T00:00:00Z'));
    // só localização: nunca apaga a marcação nem toca na hora/tipo
    expect(arg.data).toEqual({ latitude: null, longitude: null });
  });

  it('dryRun só conta: não altera nem audita', async () => {
    const { svc, prisma, audit } = build();
    const r = await svc.runRetention(USER, true);
    expect(r).toMatchObject({ dryRun: true, entries: 3 });
    expect(prisma.attTimeEntry.updateMany).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('audita a anonimização; o job do sistema usa o actor 0 (evento de sistema)', async () => {
    const { svc, audit } = build();
    await svc.runRetention(null, false);
    expect(audit.log).toHaveBeenCalledWith(
      0,
      'ANONYMIZE_GEOLOCATION',
      expect.any(String),
      '2026-11-18',
      expect.objectContaining({ entries: 3, retentionDays: 30 }),
    );
  });

  it('sem nada para anonimizar não escreve auditoria', async () => {
    const { svc, prisma, audit } = build();
    prisma.attTimeEntry.updateMany.mockResolvedValue({ count: 0 });
    await svc.runRetention(USER, false);
    expect(audit.log).not.toHaveBeenCalled();
  });
});

describe('TaPrivacyService — exportação dos próprios dados', () => {
  it('filtra sempre pelo próprio utilizador e tenant (nunca por parâmetro externo)', async () => {
    const { svc, prisma } = build();
    await svc.exportOwnData(USER);
    for (const m of [
      prisma.attTimeEntry,
      prisma.attDay,
      prisma.attJustification,
      prisma.attCorrectionRequest,
      prisma.attOvertimeRequest,
      prisma.attTimeBankLedger,
    ]) {
      expect(m.findMany.mock.calls[0][0].where).toEqual({ tenantId: 't1', userId: 7 });
    }
  });

  it('remove tenantId, formata datas e reduz anexos a uma contagem', async () => {
    const { svc } = build();
    const { filename, data } = await svc.exportOwnData(USER);
    expect(filename).toBe('os-meus-dados-de-ponto-2026-12-18.json');
    expect(data.timeEntries[0]).not.toHaveProperty('tenantId');
    expect(data.timeEntries[0].localDate).toBe('2026-12-01');
    expect(data.justifications[0].attachments).toBe(2);
    expect(JSON.stringify(data)).not.toContain('base64');
  });

  it('audita a exportação', async () => {
    const { svc, audit } = build();
    await svc.exportOwnData(USER);
    expect(audit.log).toHaveBeenCalledWith(
      7,
      'EXPORT_OWN_DATA',
      expect.any(String),
      '7',
      expect.any(Object),
    );
  });
});
