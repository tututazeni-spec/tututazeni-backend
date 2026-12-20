// Testes da 16.3 com gateway e Prisma simulados — nunca chama o fornecedor real.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import {
  LearningItem,
  LearningPayload,
  LearningRecommendationsService,
  applyAiPlan,
  computeAdherence,
  fallbackWhy,
  finalOrder,
} from './learning-recommendations.service';

const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const chefe = { id: 4, role: { id: 3, name: 'GESTOR' } } as CurrentUserData;
const rh = { id: 7, role: { id: 1, name: 'RH' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 4, name: 'AUDITOR' } } as CurrentUserData;

const item = (over: Partial<LearningItem> = {}): LearningItem => ({
  key: 'COURSE:1',
  kind: 'COURSE',
  refId: '1',
  title: 'Curso',
  category: null,
  priority: 'ROLE',
  reason: 'ROLE_GAP',
  skills: ['Excel'],
  hours: 6,
  deadline: null,
  startAt: null,
  enrolled: false,
  why: '',
  score: 50,
  ...over,
});

describe('applyAiPlan / finalOrder / fallbackWhy', () => {
  const items = [
    item({ key: 'COURSE:1', priority: 'DEVELOPMENT' }),
    item({ key: 'COURSE:2', priority: 'MANDATORY', reason: 'MANDATORY_PENDING' }),
    item({ key: 'COURSE:3', priority: 'ROLE' }),
  ];

  it('ignora refs inventadas e nunca deixa a IA subir a prioridade', () => {
    const applied = applyAiPlan(items, {
      items: [
        { ref: 1, why: '  Porque sim  ' },
        { ref: 99, why: 'inventada' },
      ],
      order: [1, 3, 99, 1, 2],
    });
    expect(applied.items[0].why).toBe('Porque sim');
    expect(applied.order.size).toBe(3);
    // A IA pôs o de desenvolvimento primeiro; a prioridade repõe obrigatória > cargo > desenvolvimento.
    expect(finalOrder(applied.items, applied.order).map(i => i.key)).toEqual([
      'COURSE:2',
      'COURSE:3',
      'COURSE:1',
    ]);
  });

  it('justificação de reserva menciona lacunas e função', () => {
    expect(fallbackWhy('ROLE_GAP', ['Excel'], 'Analista')).toContain('Excel');
    expect(fallbackWhy('ROLE_GAP', ['Excel'], 'Analista')).toContain('Analista');
    expect(fallbackWhy('MANDATORY_PENDING', [], null)).toContain('obrigatória');
  });
});

describe('computeAdherence', () => {
  it('conta só inscrições posteriores à sugestão e lacunas já fechadas', () => {
    const at = new Date('2027-01-10');
    const payload = {
      items: [item({ refId: '1' }), item({ key: 'COURSE:2', refId: '2' })],
      gaps: [{ skillId: 5, name: 'Excel', required: 3, current: 1, gap: 2, mandatory: true }],
    } as unknown as LearningPayload;
    const r = computeAdherence(
      new Map([[9, { at, payload }]]),
      [
        { userId: 9, courseId: 1, enrolledAt: new Date('2027-01-11') },
        { userId: 9, courseId: 2, enrolledAt: new Date('2027-01-01') },
      ],
      [{ userId: 9, skillId: 5, currentLevel: 3 }],
    );
    expect(r).toEqual({ recommended: 2, adopted: 1, gapsClosed: 1 });
  });
});

function build(
  opts: {
    plan?: unknown;
    mandatory?: boolean;
    gateway?: unknown;
    recent?: unknown;
    row?: Record<string, unknown> | null;
    emp?: { id: number; managerId: number | null; fullName: string } | null;
    team?: number;
  } = {},
) {
  const created: Record<string, unknown>[] = [];
  const gateway = { run: jest.fn(async () => opts.gateway) };
  const suggestions = {
    create: jest.fn(async (i: Record<string, unknown>) => {
      created.push(i);
      return { id: 's1' };
    }),
    feedback: jest.fn(async () => ({})),
  };
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) =>
        opts.emp === undefined ? { id: where.id, fullName: 'Ana Silva', managerId: 4 } : opts.emp,
      ),
      findMany: jest.fn(async () =>
        Array.from({ length: opts.team ?? 0 }, (_, i) => ({ id: 100 + i, fullName: `P${i}` })),
      ),
    },
    userCareerPlan: {
      findFirst: jest.fn(async () => opts.plan ?? null),
      findMany: jest.fn(async () => []),
    },
    legacyEmployeeSkill: {
      findMany: jest.fn(async () => [{ skillId: 1, currentLevel: 1, skill: { name: 'Excel' } }]),
    },
    enrollment: {
      findMany: jest.fn(async () =>
        opts.mandatory
          ? [
              {
                courseId: 50,
                mandatory: true,
                status: 'NOT_STARTED',
                deadline: new Date('2027-02-01'),
                course: {
                  title: 'Segurança no Trabalho',
                  category: 'SST',
                  workloadHours: 2,
                  deletedAt: null,
                },
              },
            ]
          : [],
      ),
    },
    roleSkillRequirement: {
      findMany: jest.fn(async () => [
        {
          skillId: 1,
          careerRoleId: 10,
          requiredLevel: 4,
          mandatory: true,
          weight: 1,
          skill: { name: 'Excel' },
        },
      ]),
    },
    course: {
      findMany: jest.fn(async () => [
        {
          id: 70,
          title: 'Excel Avançado',
          category: null,
          knowledgeArea: null,
          tags: [],
          workloadHours: 8,
        },
      ]),
    },
    event: { findMany: jest.fn(async () => []) },
    libraryItem: { findMany: jest.fn(async () => []) },
    aiSuggestion: {
      findFirst: jest.fn(async (a: { where: { id?: string } }) =>
        a.where.id || a.where.createdById !== undefined ? (opts.row ?? opts.recent ?? null) : null,
      ),
      update: jest.fn(async () => ({})),
      count: jest.fn(async () => 0),
      findMany: jest.fn(async () => []),
      groupBy: jest.fn(async () => []),
    },
    aiSuggestionFeedback: { count: jest.fn(async () => 0) },
  };
  const settings = {
    resolveTenantId: async () => 't1',
    get: async () => ({ killSwitch: false, minGroupSize: 5 }),
    getFeature: async () => ({ enabled: true }),
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new LearningRecommendationsService(
    prisma as never,
    gateway as never,
    settings as never,
    { ensureDefault: jest.fn(async () => undefined) } as never,
    suggestions as never,
    audit as never,
  );
  return { svc, prisma, gateway, suggestions, audit, created };
}

const plan = { currentRole: { id: 10, name: 'Analista' }, targetRole: null };

describe('LearningRecommendationsService', () => {
  it('o perfil de auditoria não usa as recomendações', async () => {
    const { svc } = build();
    await expect(svc.generate(auditor, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sem função nem formações obrigatórias não há dados suficientes (e não chama a IA)', async () => {
    const { svc, gateway } = build();
    const r = await svc.generate(colab, {});
    expect(r).toMatchObject({ ok: true, insufficientData: true });
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('obrigatória vem sempre primeiro, a IA justifica e o resultado é do próprio', async () => {
    const { svc, created, gateway } = build({
      plan,
      mandatory: true,
      gateway: {
        ok: true,
        requestLogId: 'log1',
        data: {
          confidence: 0.8,
          summary: 'Plano equilibrado.',
          // a IA tenta pôr o curso de Excel primeiro e inventa uma ref
          order: [2, 1, 9],
          items: [
            { ref: 2, why: 'Fecha a lacuna em Excel.' },
            { ref: 9, why: 'inventada' },
          ],
        },
      },
    });
    const r = await svc.generate(colab, {});
    expect(r.ok).toBe(true);
    if (!r.ok || r.insufficientData) throw new Error('inesperado');
    expect(r.aiAvailable).toBe(true);
    expect(r.payload.items.map(i => i.key)).toEqual(['COURSE:50', 'COURSE:70']);
    expect(r.payload.items[0]).toMatchObject({
      priority: 'MANDATORY',
      enrolled: true,
      deadline: '2027-02-01T00:00:00.000Z',
    });
    expect(r.payload.items[1].why).toBe('Fecha a lacuna em Excel.');
    expect(r.payload.timeline.steps).toHaveLength(2);
    expect(created[0]).toMatchObject({
      feature: 'LEARNING',
      createdById: 9,
      subjectUserId: 9,
    });
    // O nome é pseudonimizado pelo núcleo; só seguem competências e funções.
    const call = (gateway.run.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(call.knownNames).toEqual(['Ana Silva']);
    expect(JSON.stringify(call.vars)).not.toContain('Ana Silva');
  });

  it('modo degradado: sem IA usa justificações simples e continua a validar', async () => {
    const { svc } = build({
      plan,
      gateway: { ok: false, status: 'DEGRADED', message: 'x', requestLogId: '' },
    });
    const r = await svc.generate(colab, {});
    if (!r.ok || r.insufficientData) throw new Error('inesperado');
    expect(r.aiAvailable).toBe(false);
    expect(r.payload.items[0].why).toContain('Excel');
    expect(r.payload.gaps[0]).toMatchObject({ name: 'Excel', required: 4, current: 1 });
  });

  it('ocultar: só o dono, e só chaves que existem na recomendação', async () => {
    const stored = { payload: { items: [item()], hidden: [] } };
    const none = build({ row: null });
    await expect(none.svc.hide(colab, 's1', { key: 'COURSE:1' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const { svc, prisma } = build({ row: { id: 's1', ...stored } });
    await expect(svc.hide(colab, 's1', { key: 'COURSE:99' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const r = await svc.hide(colab, 's1', { key: 'COURSE:1' });
    expect(r.hidden).toEqual(['COURSE:1']);
    expect(prisma.aiSuggestion.update).toHaveBeenCalled();
  });

  it('modo de apoio: chefia só vê quem lhe reporta e respeita o que foi ocultado', async () => {
    const row = {
      id: 's1',
      status: 'PROPOSED',
      createdAt: new Date(),
      payload: { items: [item(), item({ key: 'COURSE:2' })], hidden: ['COURSE:2'] },
    };
    const other = build({ row, emp: { id: 9, managerId: 99, fullName: 'Ana' } });
    await expect(other.svc.supportedByEmployee(chefe, 9)).rejects.toBeInstanceOf(NotFoundException);

    const mine = build({ row, emp: { id: 9, managerId: 4, fullName: 'Ana' } });
    const r = await mine.svc.supportedByEmployee(chefe, 9);
    expect(r.suggestion?.payload.items.map(i => i.key)).toEqual(['COURSE:1']);
    expect(mine.audit.logEntity).toHaveBeenCalled();

    const hr = build({ row, emp: { id: 9, managerId: 99, fullName: 'Ana' } });
    await expect(hr.svc.supportedByEmployee(rh, 9)).resolves.toBeDefined();
  });

  it('necessidades de equipa: grupo pequeno é suprimido e nunca expõe identidades', async () => {
    const { svc, audit } = build({ team: 3 });
    const r = await svc.teamNeeds(chefe, {});
    expect(r).toMatchObject({ suppressed: true, needs: [], scope: 'direct_reports' });
    expect(JSON.stringify(r)).not.toMatch(/P0|fullName|userId/);
    expect(audit.logEntity).toHaveBeenCalled();
  });
});
