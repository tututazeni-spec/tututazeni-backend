// Testes da 16.7 com Prisma e gateway simulados.
import { ForbiddenException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { WorkforceAnalyticsService } from './workforce.service';

const user = (id: number, role: string) => ({ id, role: { id: 1, name: role } }) as CurrentUserData;
const rh = user(7, 'RH');
const director = user(3, 'DIRECTOR');
const chefe = user(4, 'GESTOR');

function build(opts: { aiFails?: boolean; users?: unknown[] } = {}) {
  const users =
    opts.users ??
    Array.from({ length: 40 }, (_, i) => ({
      hireDate: new Date(Date.UTC(2023, i % 12, 1)),
      createdAt: new Date(Date.UTC(2023, 0, 1)),
      exitDate: i % 8 === 0 ? new Date(Date.UTC(2025, i % 12, 15)) : null,
      departmentId: 1 + (i % 2),
    }));
  const prisma = {
    user: { findMany: jest.fn().mockResolvedValue(users) },
    department: {
      findMany: jest.fn().mockResolvedValue([
        { id: 1, name: 'A' },
        { id: 2, name: 'B' },
      ]),
      findUnique: jest.fn().mockResolvedValue({ name: 'A' }),
    },
    payrollRun: { findMany: jest.fn().mockResolvedValue([]) },
    position: { aggregate: jest.fn().mockResolvedValue({ _sum: { headcountPlanned: 60 } }) },
    aiSuggestion: {
      findFirst: jest.fn().mockResolvedValue(null),
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    aiForecast: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const gateway = {
    run: jest.fn().mockResolvedValue(
      opts.aiFails
        ? { ok: false, status: 'ERROR', message: 'x', requestLogId: 'r' }
        : {
            ok: true,
            requestLogId: 'r',
            data: {
              summary: 'Resumo da IA',
              drivers: ['d'],
              assumptionsToReview: ['p'],
              confidence: 0.7,
            },
          },
    ),
  };
  const settings = {
    resolveTenantId: jest.fn().mockResolvedValue('t1'),
    get: jest.fn().mockResolvedValue({ killSwitch: false, minGroupSize: 5 }),
    getFeature: jest.fn().mockResolvedValue({ enabled: true }),
  };
  const prompts = { ensureDefault: jest.fn().mockResolvedValue(undefined) };
  const suggestions = { create: jest.fn().mockResolvedValue({ id: 's1' }) };
  const audit = { logEntity: jest.fn().mockResolvedValue(undefined) };
  const svc = new WorkforceAnalyticsService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    audit as never,
  );
  return { svc, prisma, gateway, suggestions, audit };
}

describe('16.7 WorkforceAnalyticsService', () => {
  it('só RH/Admin geram; chefias não vêem', async () => {
    const { svc } = build();
    await expect(svc.analyze(director, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.latest(chefe)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.latest(director)).resolves.toBeDefined();
  });

  it('gera previsões de efectivo e saídas, guarda previsões e audita', async () => {
    const { svc, prisma, audit, suggestions } = build();
    const r = await svc.analyze(rh, { horizon: 3 });
    expect(r).toMatchObject({ ok: true, reused: false });
    const p = (
      r as {
        payload: {
          metrics: { key: string; available: boolean; forecast: { baseline: unknown[] } | null }[];
        };
      }
    ).payload;
    const hc = p.metrics.find(m => m.key === 'HEADCOUNT');
    expect(hc?.available).toBe(true);
    expect(hc?.forecast?.baseline).toHaveLength(3);
    expect(p.metrics.find(m => m.key === 'PAYROLL_COST')?.available).toBe(false);
    expect(prisma.aiForecast.create).toHaveBeenCalled();
    expect(suggestions.create).toHaveBeenCalledTimes(1);
    expect(audit.logEntity).toHaveBeenCalledWith(
      7,
      'ANALYZE',
      'AiWorkforceAnalytics',
      's1',
      expect.any(Object),
    );
  });

  it('a explicação usa a IA e só envia agregados; sem IA cai para regras', async () => {
    const ok = build();
    const a = (await ok.svc.analyze(rh, {})) as { payload: { explanation: { source: string } } };
    expect(a.payload.explanation.source).toBe('AI');
    const sent = JSON.stringify(ok.gateway.run.mock.calls[0][0].vars);
    expect(sent).not.toMatch(/fullName|email/);
    expect(ok.gateway.run.mock.calls[0][0].dataClass).toBe('AGGREGATED');
    const bad = build({ aiFails: true });
    const b = (await bad.svc.analyze(rh, {})) as {
      payload: { explanation: { source: string; summary: string } };
    };
    expect(b.payload.explanation.source).toBe('RULES');
    expect(b.payload.explanation.summary.length).toBeGreaterThan(0);
  });

  it('departamento abaixo do mínimo não mostra números', async () => {
    const { svc, gateway } = build({
      users: Array.from({ length: 3 }, () => ({
        hireDate: new Date('2024-01-01'),
        createdAt: new Date('2024-01-01'),
        exitDate: null,
        departmentId: 1,
      })),
    });
    const r = (await svc.analyze(rh, { departmentId: 1 })) as {
      payload: { suppressed: boolean; metrics: unknown[] };
    };
    expect(r.payload.suppressed).toBe(true);
    expect(r.payload.metrics).toEqual([]);
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('reutiliza análise recente do mesmo âmbito', async () => {
    const { svc, prisma, gateway } = build();
    prisma.aiSuggestion.findFirst.mockResolvedValue({ id: 'old', payload: { scopeKey: 'org|h6' } });
    const r = await svc.analyze(rh, {});
    expect(r).toMatchObject({ reused: true, suggestionId: 'old' });
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('compara o efectivo previsto com os lugares planeados', async () => {
    const { svc } = build();
    const r = (await svc.analyze(rh, { horizon: 3 })) as {
      payload: { planning: { plannedHeadcount: number; gap: number; months: unknown[] } | null };
    };
    expect(r.payload.planning?.plannedHeadcount).toBe(60);
    expect(r.payload.planning?.months).toHaveLength(3);
    expect(typeof r.payload.planning?.gap).toBe('number');
  });

  it('sem lugares planeados não há comparação', async () => {
    const { svc, prisma } = build();
    prisma.position.aggregate.mockResolvedValue({ _sum: { headcountPlanned: null } });
    const r = (await svc.analyze(rh, {})) as { payload: { planning: unknown } };
    expect(r.payload.planning).toBeNull();
  });

  it('lista só departamentos com pessoas suficientes, e só para quem gera', async () => {
    const { svc, prisma } = build();
    prisma.user.groupBy = jest.fn().mockResolvedValue([
      { departmentId: 1, _count: { _all: 12 } },
      { departmentId: 2, _count: { _all: 3 } },
    ]);
    prisma.department.findMany.mockResolvedValue([{ id: 1, name: 'A' }]);
    const r = await svc.departments(rh);
    expect(prisma.department.findMany.mock.calls.at(-1)?.[0].where.id.in).toEqual([1]);
    expect(r.items).toEqual([{ id: 1, name: 'A' }]);
    await expect(svc.departments(director)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
