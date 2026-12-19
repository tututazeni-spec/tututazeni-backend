// Suspensões do módulo 11 em Assiduidade: janelas, privacidade e composição com Licenças.
import {
  CompositeAbsenceProvider,
  DisciplinarySuspensionAbsenceProvider,
  SUSPENSION_CODE,
  daysWithin,
} from './suspension-absence-provider';

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function build(susp: unknown[], props: unknown[]) {
  const prisma = {
    read: {
      lrDisciplinarySuspension: { findMany: jest.fn().mockResolvedValue(susp) },
      lrDisciplinaryProposal: { findMany: jest.fn().mockResolvedValue(props) },
    },
  };
  return { provider: new DisciplinarySuspensionAbsenceProvider(prisma as never), prisma };
}

describe('daysWithin', () => {
  it('intersecta intervalos', () => {
    expect(daysWithin('2027-03-01', '2027-03-10', '2027-03-08', '2027-03-20')).toEqual([
      '2027-03-08',
      '2027-03-09',
      '2027-03-10',
    ]);
  });
  it('sem sobreposição devolve vazio', () => {
    expect(daysWithin('2027-03-01', '2027-03-02', '2027-03-05', '2027-03-06')).toEqual([]);
  });
});

describe('DisciplinarySuspensionAbsenceProvider', () => {
  it('sem utilizadores nem sequer consulta a base', async () => {
    const { provider, prisma } = build([], []);
    expect(await provider.absencesFor([], '2027-03-01', '2027-03-31')).toEqual([]);
    expect(prisma.read.lrDisciplinarySuspension.findMany).not.toHaveBeenCalled();
  });

  it('a ausência é genérica, não paga e sensível (não revela a natureza disciplinar)', async () => {
    const { provider } = build(
      [
        {
          startDate: d('2027-03-02'),
          endDate: d('2027-03-03'),
          endedAt: null,
          case: { employeeId: 5, archivedAt: null },
        },
      ],
      [],
    );
    const out = await provider.absencesFor([5], '2027-03-01', '2027-03-31');
    expect(out.map(a => a.date)).toEqual(['2027-03-02', '2027-03-03']);
    for (const a of out) {
      expect(a).toMatchObject({
        userId: 5,
        kind: 'VALIDATED_ABSENCE',
        code: SUSPENSION_CODE,
        paid: false,
        sensitive: true,
      });
      expect(a.label).not.toMatch(/disciplin|suspens|sanç/i);
    }
  });

  it('suspensão preventiva terminada mais cedo, ou com processo arquivado, acaba nessa data', async () => {
    const { provider } = build(
      [
        {
          startDate: d('2027-03-01'),
          endDate: d('2027-03-20'),
          endedAt: d('2027-03-03'),
          case: { employeeId: 5, archivedAt: null },
        },
        {
          startDate: d('2027-03-01'),
          endDate: null,
          endedAt: null,
          case: { employeeId: 6, archivedAt: d('2027-03-02') },
        },
      ],
      [],
    );
    const out = await provider.absencesFor([5, 6], '2027-03-01', '2027-03-31');
    expect(out.filter(a => a.userId === 5)).toHaveLength(3);
    expect(out.filter(a => a.userId === 6)).toHaveLength(2);
  });

  it('suspensão sem fim previsto segue até ao fim da janela consultada', async () => {
    const { provider } = build(
      [
        {
          startDate: d('2027-03-29'),
          endDate: null,
          endedAt: null,
          case: { employeeId: 5, archivedAt: null },
        },
      ],
      [],
    );
    const out = await provider.absencesFor([5], '2027-03-01', '2027-03-31');
    expect(out.map(a => a.date)).toEqual(['2027-03-29', '2027-03-30', '2027-03-31']);
  });

  it('propostas confirmadas contam pela vigência e sem duplicar dias já cobertos', async () => {
    const { provider } = build(
      [
        {
          startDate: d('2027-03-02'),
          endDate: d('2027-03-03'),
          endedAt: null,
          case: { employeeId: 5, archivedAt: null },
        },
      ],
      [{ effectiveFrom: d('2027-03-03'), effectiveTo: d('2027-03-05'), case: { employeeId: 5 } }],
    );
    const out = await provider.absencesFor([5], '2027-03-01', '2027-03-31');
    expect(out.map(a => a.date)).toEqual(['2027-03-02', '2027-03-03', '2027-03-04', '2027-03-05']);
  });

  it('só pede à base propostas de Assiduidade já confirmadas e processos não anulados', async () => {
    const { provider, prisma } = build([], []);
    await provider.absencesFor([5], '2027-03-01', '2027-03-31');
    const where = prisma.read.lrDisciplinaryProposal.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ target: 'ATTENDANCE', status: 'CONFIRMED' });
    expect(where.case.status).toEqual({ not: 'VOIDED' });
    expect(where.case.appeal).toEqual({ isNot: { status: 'REVERSED' } });
  });
});

describe('CompositeAbsenceProvider', () => {
  it('soma licenças e suspensões', async () => {
    const leave = {
      absencesFor: jest.fn().mockResolvedValue([{ userId: 1, date: '2027-03-01', kind: 'LEAVE' }]),
    };
    const susp = {
      absencesFor: jest
        .fn()
        .mockResolvedValue([{ userId: 1, date: '2027-03-02', kind: 'VALIDATED_ABSENCE' }]),
    };
    const out = await new CompositeAbsenceProvider(leave as never, susp as never).absencesFor(
      [1],
      '2027-03-01',
      '2027-03-02',
    );
    expect(out.map(a => a.date)).toEqual(['2027-03-01', '2027-03-02']);
    expect(leave.absencesFor).toHaveBeenCalledWith([1], '2027-03-01', '2027-03-02');
  });
});
