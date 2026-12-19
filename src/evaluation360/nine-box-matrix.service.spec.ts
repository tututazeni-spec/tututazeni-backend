import { NineBoxMatrixService } from './nine-box-matrix.service';
import { DEFAULT_NINE_BOX_CONFIG } from './nine-box-engine';

const cycle = (id: number, endDate: string) => ({
  id,
  name: `Ciclo ${id}`,
  startDate: new Date('2026-01-01'),
  endDate: new Date(endDate),
  scoreScale: 5,
});

function build(opts: {
  users: { id: number; fullName: string }[];
  reviews: Record<string, unknown>[];
  earlier?: Record<string, unknown>[];
  objectives?: Record<string, unknown>[];
  compEvals?: Record<string, unknown>[];
  snapshots?: Record<string, unknown>[];
  cycles?: ReturnType<typeof cycle>[];
}) {
  const cycles = opts.cycles ?? [cycle(2, '2026-12-31')];
  const prisma = {
    performanceCycle: {
      findFirst: jest.fn().mockImplementation(({ where }) => {
        if (where.id) return cycles.find(c => c.id === where.id) ?? null;
        if (where.endDate?.lt) return null; // sem período anterior
        return cycles[0] ?? null;
      }),
      findMany: jest.fn().mockResolvedValue(cycles),
    },
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          opts.users.map(u => ({ ...u, department: { name: 'TI' }, position: { name: 'Dev' } })),
        ),
    },
    performanceReview: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }) => (where.id?.notIn ? (opts.earlier ?? []) : opts.reviews)),
      aggregate: jest.fn().mockResolvedValue({ _max: { updatedAt: new Date('2026-12-01') } }),
    },
    competencyEvaluation: {
      findMany: jest
        .fn()
        .mockImplementation(({ where }) =>
          (opts.compEvals ?? []).filter(e =>
            (where.reviewId.in as number[]).includes(e.reviewId as number),
          ),
        ),
    },
    objective: { findMany: jest.fn().mockResolvedValue(opts.objectives ?? []) },
    nineBoxClassification: {
      findMany: jest.fn().mockResolvedValue(opts.snapshots ?? []),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    competency: { findMany: jest.fn().mockResolvedValue([]) },
    performanceGoal: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const configs = {
    getActive: jest.fn().mockResolvedValue({
      version: 0,
      config: DEFAULT_NINE_BOX_CONFIG,
      percent: { performance: {}, potential: {} },
    }),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  return {
    audit,
    configs,
    svc: new NineBoxMatrixService(prisma as never, audit as never, configs as never),
    prisma,
  };
}

const review = (over: Record<string, unknown>) => ({
  id: 1,
  userId: 1,
  cycleId: 2,
  status: 'FINALIZED',
  score: 4.5,
  potentialScore: 5,
  learningAgilityScore: 5,
  adaptabilityScore: 5,
  responsibilityReadinessScore: 5,
  futureRoleReadinessScore: 5,
  ...over,
});

describe('NineBoxMatrixService', () => {
  it('classifica avaliações aprovadas e põe o resto fora das 9 categorias com a razão', async () => {
    const { svc } = build({
      users: [
        { id: 1, fullName: 'Ana' },
        { id: 2, fullName: 'Bruno' },
        { id: 3, fullName: 'Carla' },
        { id: 4, fullName: 'Duarte' },
      ],
      reviews: [
        review({ id: 1, userId: 1 }), // aprovada, completa → classificada
        review({ id: 2, userId: 2, status: 'PENDING_MANAGER' }), // não aprovada
        review({
          id: 3,
          userId: 3,
          potentialScore: null,
          learningAgilityScore: null,
          adaptabilityScore: null,
          responsibilityReadinessScore: null,
          futureRoleReadinessScore: null,
        }), // sem potencial
        // utilizador 4: sem avaliação
      ],
    });

    const m = await svc.getMatrix({});
    expect(m.totals).toEqual({ eligible: 4, classified: 1, insufficient: 3 });
    expect(m.cards.reduce((s, c) => s + c.count, 0)).toBe(m.totals.classified);
    expect(m.cards.find(c => c.box === 'HIGH_HIGH')).toMatchObject({ count: 1, percentage: 100 });
    expect(m.insufficientByReason.map(r => r.reason).sort()).toEqual([
      'NO_POTENTIAL_DATA',
      'NO_REVIEW',
      'REVIEW_NOT_APPROVED',
    ]);
  });

  it('lista (drill-down) coincide com a contagem do cartão e das excluídas', async () => {
    const { svc } = build({
      users: [
        { id: 1, fullName: 'Ana' },
        { id: 2, fullName: 'Bruno' },
      ],
      reviews: [review({ id: 1, userId: 1 })],
    });
    const m = await svc.getMatrix({});
    const high = await svc.getEmployees({}, 'HIGH_HIGH', 9);
    const out = await svc.getEmployees({}, 'INSUFFICIENT', 9);
    expect(high).toHaveLength(m.cards.find(c => c.box === 'HIGH_HIGH')!.count);
    expect(out).toHaveLength(m.totals.insufficient);
    expect(out[0].insufficientLabel).toBe('Sem avaliação de desempenho no período');
  });

  it('não duplica: usa uma só avaliação por colaborador, a do ciclo mais recente', async () => {
    const { svc } = build({
      cycles: [cycle(2, '2026-12-31'), cycle(1, '2026-06-30')],
      users: [{ id: 1, fullName: 'Ana' }],
      reviews: [
        review({
          id: 10,
          userId: 1,
          cycleId: 1,
          score: 1,
          potentialScore: 1,
          learningAgilityScore: 1,
          adaptabilityScore: 1,
          responsibilityReadinessScore: 1,
          futureRoleReadinessScore: 1,
        }),
        review({ id: 11, userId: 1, cycleId: 2 }),
      ],
    });
    const m = await svc.getMatrix({ year: 2026 });
    expect(m.totals.classified).toBe(1);
    const [e] = await svc.getEmployees({ year: 2026 }, 'HIGH_HIGH', 9);
    expect(e.cycleId).toBe(2);
  });

  it('ignora o filtro de departamento no where quando não é pedido e aplica-o quando é', async () => {
    const { svc, prisma } = build({ users: [{ id: 1, fullName: 'Ana' }], reviews: [] });
    await svc.getMatrix({});
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ active: true });
    await svc.getMatrix({ departmentId: 7 });
    expect(prisma.user.findMany.mock.calls[1][0].where).toEqual({ active: true, departmentId: 7 });
  });

  it('produtividade vem dos OKRs individuais que se sobrepõem ao período da avaliação', async () => {
    const { svc } = build({
      users: [{ id: 1, fullName: 'Ana' }],
      reviews: [review({ id: 1, userId: 1, score: 0 })],
      objectives: [
        // sobrepõe-se ao ciclo (2026): conta
        {
          ownerId: 1,
          progress: 100,
          weight: 1,
          cycle: { startDate: new Date('2026-03-01'), endDate: new Date('2026-06-30') },
        },
        // outro ano: ignorado
        {
          ownerId: 1,
          progress: 0,
          weight: 1,
          cycle: { startDate: new Date('2024-01-01'), endDate: new Date('2024-03-31') },
        },
      ],
    });
    const [e] = await svc.getEmployees({}, 'LOW_HIGH', 9);
    // formal 0 (peso .4) + produtividade 100 (peso .15) → média ponderada = 100*.15/.55
    expect(e.classification!.performanceSources).toContain('productivity');
    expect(e.classification!.performance).toBeCloseTo(27.3, 1);
  });

  it('evolução de competências compara com a avaliação aprovada anterior; sem anterior não conta', async () => {
    const base = {
      users: [{ id: 1, fullName: 'Ana' }],
      reviews: [review({ id: 11, userId: 1 })],
      cycles: [cycle(2, '2026-12-31')],
    };
    const withPrev = build({
      ...base,
      earlier: [{ id: 10, userId: 1, cycle: { endDate: new Date('2025-12-31') } }],
      compEvals: [
        { reviewId: 11, competencyId: 1, evaluatedLevel: 5 },
        { reviewId: 10, competencyId: 1, evaluatedLevel: 3 },
      ],
    });
    const [a] = await withPrev.svc.getEmployees({}, 'HIGH_HIGH', 9);
    expect(a.classification!.potentialSources).toContain('competencyEvolution');

    const noPrev = build({
      ...base,
      compEvals: [{ reviewId: 11, competencyId: 1, evaluatedLevel: 5 }],
    });
    const [b] = await noPrev.svc.getEmployees({}, 'HIGH_HIGH', 9);
    expect(b.classification!.potentialSources).not.toContain('competencyEvolution');
  });

  it('regista em auditoria quem consultou a lista de colaboradores', async () => {
    const { svc, audit } = build({ users: [{ id: 1, fullName: 'Ana' }], reviews: [review({})] });
    await svc.getEmployees({ departmentId: 3 }, 'HIGH_HIGH', 42);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'NINE_BOX_EMPLOYEES_VIEWED',
        userId: 42,
        entity: 'NineBox',
      }),
    );
  });

  it('guarda snapshot só do que mudou e regista em auditoria', async () => {
    const first = build({ users: [{ id: 1, fullName: 'Ana' }], reviews: [review({})] });
    const r1 = await first.svc.saveSnapshot({}, 9);
    expect(r1).toMatchObject({ saved: 1, unchanged: 0, configVersion: 0 });
    const row = first.prisma.nineBoxClassification.createMany.mock.calls[0][0].data[0];
    expect(row).toMatchObject({ userId: 1, cycleId: 2, box: 'HIGH_HIGH' });

    // segunda execução com o snapshot igual já guardado: nada a gravar
    const second = build({
      users: [{ id: 1, fullName: 'Ana' }],
      reviews: [review({})],
      snapshots: [{ ...row, calculatedAt: new Date() }],
    });
    const r2 = await second.svc.saveSnapshot({}, 9);
    expect(r2).toMatchObject({ saved: 0, unchanged: 1 });
    expect(second.prisma.nineBoxClassification.createMany).not.toHaveBeenCalled();
    expect(second.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'NINE_BOX_SNAPSHOT_SAVED' }),
    );
  });

  it('nova versão dos pesos volta a gravar mesmo com a mesma posição', async () => {
    const base = build({ users: [{ id: 1, fullName: 'Ana' }], reviews: [review({})] });
    await base.svc.saveSnapshot({}, 9);
    const row = base.prisma.nineBoxClassification.createMany.mock.calls[0][0].data[0];
    const next = build({
      users: [{ id: 1, fullName: 'Ana' }],
      reviews: [review({})],
      snapshots: [{ ...row, configVersion: 0, calculatedAt: new Date() }],
    });
    next.configs.getActive.mockResolvedValue({
      version: 1,
      config: DEFAULT_NINE_BOX_CONFIG,
      percent: { performance: {}, potential: {} },
    });
    expect(await next.svc.saveSnapshot({}, 9)).toMatchObject({ saved: 1, configVersion: 1 });
  });

  it('a matriz usa a configuração activa (limiares)', async () => {
    const { svc, configs } = build({ users: [{ id: 1, fullName: 'Ana' }], reviews: [review({})] });
    configs.getActive.mockResolvedValue({
      version: 3,
      config: { ...DEFAULT_NINE_BOX_CONFIG, thresholds: { mid: 99, high: 100 } },
      percent: { performance: {}, potential: {} },
    });
    const m = await svc.getMatrix({});
    expect(m.config.version).toBe(3);
    // com limiar alto = 100 e scores < 100, a Ana já não é HIGH_HIGH
    expect(m.cards.find(c => c.box === 'HIGH_HIGH')!.count).toBe(0);
  });

  it('histórico devolve a evolução ordenada e regista o acesso', async () => {
    const { svc, prisma, audit } = build({ users: [], reviews: [] });
    prisma.nineBoxClassification.findMany.mockResolvedValue([
      {
        id: 1,
        userId: 1,
        cycleId: 1,
        box: 'LOW_LOW',
        performanceScore: 40,
        potentialScore: 40,
        configVersion: 0,
        calculatedAt: new Date('2025-12-01'),
      },
      {
        id: 2,
        userId: 1,
        cycleId: 2,
        box: 'HIGH_HIGH',
        performanceScore: 90,
        potentialScore: 90,
        configVersion: 0,
        calculatedAt: new Date('2026-12-01'),
      },
    ]);
    (prisma.performanceCycle.findMany as jest.Mock).mockResolvedValue([
      { id: 1, name: 'C1' },
      { id: 2, name: 'C2' },
    ]);
    const h = await svc.getHistory(1, 9);
    expect(h.map(r => r.label)).toEqual(['Acção Imediata', 'Alto Potencial']);
    expect(h[1].cycleName).toBe('C2');
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'NINE_BOX_HISTORY_VIEWED' }),
    );
  });
});
