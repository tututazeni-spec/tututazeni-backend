import { BenchmarkService } from './benchmark.service';

describe('BenchmarkService — filtros das comparações', () => {
  const findMany = jest.fn().mockResolvedValue([]);
  const prisma = {
    read: {
      roiAnalysis: { findMany },
      benchmark: { findMany: jest.fn().mockResolvedValue([]) },
    },
  };
  const service = new BenchmarkService(prisma as never);
  const filter = { department: 'Vendas', unit: 'Luanda', year: 2026 };
  const expected = {
    roiPercent: { not: null },
    department: { name: 'Vendas' },
    unit: 'Luanda',
    createdAt: { gte: new Date(2026, 0, 1), lt: new Date(2027, 0, 1) },
  };

  beforeEach(() => findMany.mockClear());

  it('filtra as comparações internas por departamento, unidade e ano', async () => {
    await service.getInternalComparisons(filter);
    expect(findMany.mock.calls[0][0].where).toEqual(expected);
  });

  it('aplica os mesmos filtros ao ROI médio da Academia', async () => {
    await service.getSectorRoiComparison(filter);
    expect(findMany.mock.calls[0][0].where).toEqual(expected);
  });

  it('lista todos os departamentos, unidades e anos da plataforma', async () => {
    const names = (...n: string[]) => ({ findMany: jest.fn().mockResolvedValue(n.map((name) => ({ name }))) });
    const cycle = (from: string, to: string) => ({
      findMany: jest
        .fn()
        .mockResolvedValue([{ startDate: new Date(from), endDate: new Date(to) }]),
    });
    const options = await new BenchmarkService({
      read: {
        department: names('RH', 'Vendas', 'Vendas'),
        unit: names('Luanda'),
        performanceCycle: cycle('2023-06-01', '2024-06-01'),
        evaluationCycle: cycle('2021-03-01', '2021-04-01'),
        roiAnalysis: {
          findMany: jest.fn().mockResolvedValue([{ createdAt: new Date('2025-06-01') }]),
        },
      },
    } as never).getFilterOptions();

    expect(options.departments).toEqual(['RH', 'Vendas']);
    expect(options.units).toEqual(['Luanda']);
    const current = new Date().getFullYear();
    expect(options.years).toEqual(
      [...new Set([current, 2025, 2024, 2023, 2021])].sort((a, b) => b - a),
    );
  });

  it('sem filtros considera todas as análises medidas', async () => {
    await service.getSectorRoiComparison();
    expect(findMany.mock.calls[0][0].where).toEqual({
      roiPercent: { not: null },
    });
  });
});
