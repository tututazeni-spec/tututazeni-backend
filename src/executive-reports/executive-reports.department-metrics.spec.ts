import { loadDepartmentExtras } from './executive-reports.department-metrics';

const range = { start: new Date('2026-01-01'), end: new Date('2026-12-31') };

// Departamento 1: 5 pessoas (ids 1-5). Departamento 2: 1 pessoa (id 6).
const users = [1, 2, 3, 4, 5, 6].map(id => ({
  id,
  departmentId: id === 6 ? 2 : 1,
  hireDate: id === 1 ? new Date('2026-03-01') : new Date('2021-12-31'),
  exitDate: null,
  active: true,
}));

function prismaMock() {
  const many = (rows: unknown[] = []) => jest.fn().mockResolvedValue(rows);
  const read = {
    user: { findMany: many(users) },
    enrollment: { findMany: many() },
    certificate: { findMany: many([{ userId: 1 }, { userId: 2 }, { userId: 6 }]) },
    userCompetency: {
      findMany: many([
        { userId: 1, currentLevel: 1, targetLevel: 3 },
        { userId: 2, currentLevel: 3, targetLevel: 3 },
      ]),
    },
    performanceReview: {
      findMany: many([
        ...[1, 2, 3, 4, 5].map(userId => ({ userId, status: 'PUBLISHED', score: 4 })),
        { userId: 6, status: 'PUBLISHED', score: 2 },
      ]),
    },
    developmentPlan: { findMany: many([{ userId: 1 }, { userId: 1 }]) },
    onboardingPlan: { findMany: many([{ userId: 1 }]) },
    leaveRequest: {
      findMany: many([
        { userId: 1, status: 'PENDING', workDays: 3 },
        { userId: 2, status: 'APPROVED', workDays: 10 },
      ]),
    },
    attDay: {
      groupBy: many([{ userId: 1, _sum: { lateMinutes: 300, overtimeMinutes: 600 } }]),
    },
    hsIncident: { findMany: many([{ departmentId: 2 }]) },
    payslip: {
      findMany: many(
        [1, 2, 3, 4, 5, 6].map(userId => ({ userId, totalEmployerCost: 1000 * userId })),
      ),
    },
  };
  return { read };
}

describe('loadDepartmentExtras', () => {
  const load = (restricted: boolean) => {
    const prisma = prismaMock();
    return loadDepartmentExtras(prisma as never, {}, [1, 2], range, restricted).then(m => ({
      m,
      prisma,
    }));
  };

  it('calcula as comparações por departamento, normalizadas por colaborador', async () => {
    const { m } = await load(false);
    expect(m.get(1)).toMatchObject({
      hires: 1,
      exits: 0,
      certificates: 2,
      competencyCoverage: 40,
      competencyGaps: 50,
      reviewCompletion: 100,
      reviewScore: 4,
      pdiCoverage: 20,
      onboardingInProgress: 1,
      pendingLeave: 1,
      leaveDays: 2,
      lateHours: 1,
      overtimeHours: 2,
      incidents: 0,
    });
    expect(m.get(2)?.incidents).toBe(1);
  });

  it('oculta médias de grupos com menos de 5 pessoas', async () => {
    const { m } = await load(true);
    expect(m.get(2)?.reviewScore).toBeNull();
    expect(m.get(2)?.avgCost).toBeNull();
    expect(m.get(1)?.avgCost).toBe(3000);
  });

  it('não consulta recibos sem acesso a dados salariais', async () => {
    const { m, prisma } = await load(false);
    expect(prisma.read.payslip.findMany).not.toHaveBeenCalled();
    expect(m.get(1)).not.toHaveProperty('avgCost');
  });
});
