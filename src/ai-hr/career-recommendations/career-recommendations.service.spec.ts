// Testes da 16.11 com gateway e Prisma simulados — nunca chama o fornecedor real.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { ActionType } from '@prisma/client';
import { CurrentUserData } from '../../common/types/current-user';
import {
  CareerRecommendationsService,
  fallbackActions,
  sanitizeActions,
} from './career-recommendations.service';
import { SkillGap } from './career-logic';

const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const chefe = { id: 4, role: { id: 3, name: 'GESTOR' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 4, name: 'AUDITOR' } } as CurrentUserData;

const gap = (over: Partial<SkillGap> = {}): SkillGap => ({
  skillId: 1,
  name: 'Liderança',
  required: 4,
  current: 2,
  gap: 2,
  mandatory: true,
  ...over,
});

describe('sanitizeActions / fallbackActions', () => {
  const catalog = [{ id: 70, title: 'Curso de Liderança', category: null }];

  it('descarta tipos inválidos, ids inventados e limita meses', () => {
    const out = sanitizeActions(
      [
        { type: 'HACK', title: 'x', why: '' },
        { type: 'COURSE', title: 'Curso', why: 'porque', skillId: 999, courseRef: 1, months: 99 },
        { type: 'COURSE', title: 'Outro', why: '', courseRef: 5 },
        { type: 'MENTORING', title: 'Mentoria', why: '', skillId: 1, courseRef: 1 },
      ],
      [gap()],
      catalog,
    );
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ courseId: 70, skillId: undefined, months: 36 });
    expect(out[1].courseId).toBeUndefined();
    // courseRef só vale em acções COURSE
    expect(out[2]).toMatchObject({ type: ActionType.MENTORING, skillId: 1, courseId: undefined });
  });

  it('modo degradado usa curso do catálogo ou mentoria', () => {
    const out = fallbackActions([gap(), gap({ skillId: 2, name: 'Excel' })], catalog);
    expect(out[0]).toMatchObject({ type: ActionType.COURSE, courseId: 70 });
    expect(out[1].type).toBe(ActionType.MENTORING);
  });
});

function build(
  opts: {
    pref?: { optedIn: boolean; shareWithManager: boolean } | null;
    plan?: unknown;
    gateway?: unknown;
    recent?: unknown;
    suggestion?: Record<string, unknown> | null;
    openPlan?: unknown;
    manager?: number | null;
  } = {},
) {
  const created: Record<string, unknown>[] = [];
  const actions: Record<string, unknown>[] = [];
  const gateway = { run: jest.fn(async () => opts.gateway) };
  const suggestions = {
    create: jest.fn(async (i: Record<string, unknown>) => {
      created.push(i);
      return { id: 's1' };
    }),
    accept: jest.fn(async () => ({})),
    feedback: jest.fn(async () => ({})),
  };
  const prisma = {
    aiCareerPreference: {
      findUnique: jest.fn(async () => opts.pref ?? null),
      upsert: jest.fn(async () => ({})),
      findMany: jest.fn(async () => []),
    },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) => ({
        id: where.id,
        fullName: 'Ana Silva',
        hireDate: new Date('2022-01-01'),
        managerId: opts.manager === undefined ? 4 : opts.manager,
      })),
      findMany: jest.fn(async () => []),
    },
    userCareerPlan: { findFirst: jest.fn(async () => opts.plan ?? null) },
    legacyEmployeeSkill: {
      findMany: jest.fn(async () => [
        { skillId: 1, currentLevel: 2, skill: { name: 'Liderança' } },
      ]),
    },
    promotionRequest: { findFirst: jest.fn(async () => null), count: jest.fn(async () => 0) },
    progressionRule: {
      findMany: jest.fn(async () => [
        {
          toRoleId: 20,
          toRole: { name: 'Chefe de Equipa' },
          minMonthsInRole: 12,
          requiresManagerApproval: true,
          requiresHrApproval: true,
          requiresCommitteeApproval: false,
        },
      ]),
      findFirst: jest.fn(async () => null),
    },
    roleSkillRequirement: {
      findMany: jest.fn(async () => [
        {
          skillId: 1,
          careerRoleId: 20,
          requiredLevel: 4,
          mandatory: true,
          weight: 1,
          skill: { name: 'Liderança' },
        },
      ]),
    },
    course: {
      findMany: jest.fn(async () => [{ id: 70, title: 'Curso de Liderança', category: null }]),
    },
    aiSuggestion: {
      findFirst: jest.fn(async (a: { where: { id?: string } }) =>
        a.where.id ? (opts.suggestion ?? null) : (opts.recent ?? null),
      ),
      update: jest.fn(async () => ({})),
      count: jest.fn(async () => 0),
      groupBy: jest.fn(async () => []),
    },
    aiCareerPrefCount: undefined,
    developmentPlan: { findFirst: jest.fn(async () => opts.openPlan ?? null) },
    developmentPlanAction: {
      findMany: jest.fn(async () => [{ title: 'Já existe', seq: 3 }]),
      createMany: jest.fn(async ({ data }: { data: Record<string, unknown>[] }) => {
        actions.push(...data);
        return { count: data.length };
      }),
    },
    aiSuggestionFeedback: { count: jest.fn(async () => 0) },
  };
  const settings = {
    resolveTenantId: async () => 't1',
    get: async () => ({ killSwitch: false, minGroupSize: 5 }),
    getFeature: async () => ({ enabled: true }),
  };
  const prompts = { ensureDefault: jest.fn(async () => undefined) };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new CareerRecommendationsService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    audit as never,
  );
  return { svc, prisma, gateway, suggestions, audit, created, actions };
}

const plan = {
  currentRole: { id: 10, name: 'Analista' },
  targetRole: null,
  careerPath: null,
};
const aiOk = {
  ok: true,
  requestLogId: 'log1',
  data: {
    confidence: 0.8,
    paths: [
      {
        roleId: 20,
        summary: 'Reforce a liderança.',
        actions: [
          { type: 'COURSE', title: 'Curso de Liderança', why: 'Sobe o nível', courseRef: 1 },
        ],
      },
    ],
  },
};

describe('CareerRecommendationsService', () => {
  it('exige opt-in antes de gerar', async () => {
    const { svc, gateway } = build({ pref: null });
    await expect(svc.generate(colab, {})).rejects.toBeInstanceOf(ForbiddenException);
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('o perfil de auditoria não usa as recomendações', async () => {
    const { svc } = build({ pref: { optedIn: true, shareWithManager: false } });
    await expect(svc.generate(auditor, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('gera, valida contra os dados reais e guarda como sugestão do próprio', async () => {
    const { svc, created } = build({
      pref: { optedIn: true, shareWithManager: false },
      plan,
      gateway: aiOk,
    });
    const r = await svc.generate(colab, {});
    if (!r.ok || r.insufficientData) throw new Error('esperado sucesso');
    expect(r.aiAvailable).toBe(true);
    expect(r.payload.paths[0]).toMatchObject({
      roleId: 20,
      readiness: 50,
      approvals: ['chefia', 'RH'],
    });
    expect(r.payload.paths[0].actions[0]).toMatchObject({ courseId: 70 });
    expect(r.disclaimer).toMatch(/não garantem progressão/i);
    // Privacidade: a sugestão pertence ao colaborador e não tem subjectUserId (não vaza à chefia)
    expect(created[0]).toMatchObject({ createdById: 9, feature: 'CAREER' });
    expect(created[0].subjectUserId).toBeUndefined();
  });

  it('sem IA devolve modo degradado com acções simples', async () => {
    const { svc } = build({
      pref: { optedIn: true, shareWithManager: false },
      plan,
      gateway: { ok: false, status: 'DEGRADED', message: 'x', requestLogId: '' },
    });
    const r = await svc.generate(colab, {});
    if (!r.ok || r.insufficientData) throw new Error('esperado sucesso');
    expect(r.aiAvailable).toBe(false);
    expect(r.payload.paths[0].actions.length).toBeGreaterThan(0);
  });

  it('sem função actual não chama a IA', async () => {
    const { svc, gateway } = build({ pref: { optedIn: true, shareWithManager: false } });
    const r = await svc.generate(colab, {});
    expect(r).toMatchObject({ ok: true, insufficientData: true });
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('reutiliza a recomendação recente sem nova chamada à IA', async () => {
    const { svc, gateway } = build({
      pref: { optedIn: true, shareWithManager: false },
      recent: { id: 'old', payload: { aiAvailable: true, paths: [] } },
    });
    const r = await svc.generate(colab, {});
    expect(r).toMatchObject({ ok: true, reused: true, suggestionId: 'old' });
    expect(gateway.run).not.toHaveBeenCalled();
  });

  it('sair do programa retira também a partilha', async () => {
    const { svc, prisma } = build({ pref: { optedIn: true, shareWithManager: true } });
    await svc.updatePreferences(colab, { optedIn: false });
    const call = (prisma.aiCareerPreference.upsert.mock.calls[0] as unknown[])[0] as {
      update: { shareWithManager: boolean };
    };
    expect(call.update.shareWithManager).toBe(false);
  });

  describe('partilha com a chefia', () => {
    it('chefia directa vê só se o colaborador partilhou', async () => {
      const { svc } = build({ pref: { optedIn: true, shareWithManager: false } });
      await expect(svc.sharedByEmployee(chefe, 9)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('quem não é a chefia directa não vê, mesmo com partilha', async () => {
      const { svc } = build({ pref: { optedIn: true, shareWithManager: true }, manager: 77 });
      await expect(svc.sharedByEmployee(chefe, 9)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('chefia directa vê o que foi partilhado e fica auditado', async () => {
      const { svc, audit } = build({ pref: { optedIn: true, shareWithManager: true } });
      const r = await svc.sharedByEmployee(chefe, 9);
      expect(r.suggestion).toBeNull();
      expect(audit.logEntity).toHaveBeenCalledWith(4, 'VIEW_SHARED', expect.any(String), '9', {});
    });
  });

  describe('passar ao PDI', () => {
    const sug = {
      id: 's1',
      createdById: 9,
      status: 'PROPOSED',
      payload: {
        paths: [
          {
            roleId: 20,
            roleName: 'Chefe',
            actions: [
              { type: 'COURSE', title: 'Curso A', why: 'a', courseId: 70, months: 3 },
              { type: 'MENTORING', title: 'Já existe', why: 'b' },
            ],
          },
        ],
      },
    };

    it('adiciona só o que falta, aceita a sugestão e regista o PDI', async () => {
      const { svc, actions, suggestions, prisma } = build({
        suggestion: sug,
        openPlan: { id: 5 },
      });
      const r = await svc.addToPdi(colab, 's1', { roleIds: [20] });
      expect(r).toEqual({ planId: 5, added: 1, skipped: 1 });
      expect(actions[0]).toMatchObject({ planId: 5, title: 'Curso A', courseId: 70, seq: 4 });
      expect(suggestions.accept).toHaveBeenCalled();
      expect(prisma.aiSuggestion.update).toHaveBeenCalledWith({
        where: { id: 's1' },
        data: { targetType: 'DEVELOPMENT_PLAN', targetId: '5' },
      });
    });

    it('sem PDI em aberto pede para criar um', async () => {
      const { svc } = build({ suggestion: sug, openPlan: null });
      await expect(svc.addToPdi(colab, 's1', { roleIds: [20] })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('outra pessoa sem partilha não passa acções ao PDI de alguém', async () => {
      const { svc, actions } = build({
        suggestion: sug,
        openPlan: { id: 5 },
        pref: { optedIn: true, shareWithManager: false },
      });
      await expect(svc.addToPdi(chefe, 's1', { roleIds: [20] })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(actions).toHaveLength(0);
    });
  });
});
