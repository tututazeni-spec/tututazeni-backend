// 16.6 AI Talent Intelligence — contra Postgres real: opt-in obrigatório, âmbito por perfil (chefia só
// vê a equipa directa), aderência calculada a partir de competências/exigências reais, decisão
// humana com bloqueio, comparação, grupos, pesquisa, talento oculto e relatório de enviesamento.
// Só o fornecedor de IA (fronteira externa paga) é um stub.
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';
import { AiProvidersService } from '../../../src/ai-tutor/ai-providers.service';
import { resolveDefaultTenantId } from '../../../src/common/helpers/tenant.helper';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INT-TALENT-16-6';
const stubChat = jest.fn();

describe('AI Talent Intelligence (16.6) Integration', () => {
  let app: INestApplication;
  let employeeToken: string;
  let managerToken: string;
  let rhToken: string;
  let adminToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let tenantId = '';
  let managerId = 0;
  const extraUserIds: number[] = [];
  const ids = {} as Record<string, number>;
  const skillIds: number[] = [];
  let roleId = 0;
  let matrixId = 0;
  let featureWasEnabled = false;
  let suggestionId = '';
  let topCandidate = 0;

  const api = (method: 'get' | 'post', path: string, token: string) =>
    request(app.getHttpServer())
      [method](`/ai-hr/talent${path}`)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiProvidersService)
      .useValue({
        chat: stubChat,
        getProviderInfo: () => ({ provider: 'Stub', model: 'stub-model', free: true, docs: '' }),
      })
      .compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    managerToken = await getToken(app.getHttpServer(), 'manager');
    rhToken = await getToken(app.getHttpServer(), 'rh');
    adminToken = await getToken(app.getHttpServer(), 'admin');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');

    tenantId = await resolveDefaultTenantId(prisma as never);
    managerId = (
      await prisma.user.findFirstOrThrow({ where: { email: 'int.manager@innova-test.com' } })
    ).id;
    const colabRole = await prisma.role.findFirstOrThrow({ where: { name: 'COLABORADOR' } });
    const password = await bcrypt.hash('Test@1234', 10);
    const mk = async (key: string, mgr: number | null) => {
      const u = await prisma.user.create({
        data: {
          email: `${TAG.toLowerCase()}.${key}@innova-test.com`,
          fullName: `${TAG} ${key}`,
          password,
          roleId: colabRole.id,
          active: true,
          managerId: mgr,
          hireDate: new Date('2021-01-01'),
        },
      });
      extraUserIds.push(u.id);
      ids[key] = u.id;
    };
    await mk('ta', managerId);
    await mk('tb', managerId);
    await mk('tc', managerId);
    await mk('nooptin', managerId);
    await mk('outside', null);

    for (const n of ['Excel', 'Liderança']) {
      const s = await prisma.skill.create({ data: { name: `${n} ${TAG}`, type: 'TECHNICAL' } });
      skillIds.push(s.id);
    }
    roleId = (
      await prisma.careerRole.create({ data: { name: `Chefe ${TAG}`, department: TAG, level: 2 } })
    ).id;
    matrixId = (await prisma.roleSkillMatrix.create({ data: { roleCode: TAG } })).id;
    await prisma.roleSkillRequirement.createMany({
      data: [
        {
          matrixId,
          skillId: skillIds[0],
          careerRoleId: roleId,
          requiredLevel: 4,
          weight: 2,
          mandatory: true,
        },
        {
          matrixId,
          skillId: skillIds[1],
          careerRoleId: roleId,
          requiredLevel: 3,
          weight: 1,
          mandatory: false,
        },
      ],
    });
    const levels: Record<string, [number, number]> = {
      ta: [5, 4],
      tb: [4, 1],
      tc: [2, 0],
      nooptin: [5, 5],
      outside: [5, 5],
    };
    for (const [k, [a, b]] of Object.entries(levels)) {
      await prisma.legacyEmployeeSkill.create({
        data: { userId: ids[k], skillId: skillIds[0], currentLevel: a },
      });
      if (b > 0) {
        await prisma.legacyEmployeeSkill.create({
          data: { userId: ids[k], skillId: skillIds[1], currentLevel: b },
        });
      }
    }
    for (const k of ['ta', 'tb', 'tc', 'outside']) {
      await prisma.aiCareerPreference.create({
        data: { tenantId, userId: ids[k], optedIn: true, optedInAt: new Date() },
      });
    }

    const f = await request(app.getHttpServer())
      .get('/ai-hr/talent/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    featureWasEnabled = f.body.enabled;
    await request(app.getHttpServer())
      .patch('/ai-hr/features/TALENT')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
  });

  afterAll(async () => {
    // filhos antes de pais (regra 13); cada passo engole o erro (convenção do teardown)
    const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch((): undefined => undefined);
    const actors = [...extraUserIds, managerId];
    const sug = (
      await prisma.aiSuggestion
        .findMany({ where: { feature: 'TALENT' }, select: { id: true } })
        .catch((): { id: string }[] => [])
    ).map(s => s.id);
    await quiet(prisma.aiSuggestionFeedback.deleteMany({ where: { suggestionId: { in: sug } } }));
    await quiet(prisma.aiRequestLog.deleteMany({ where: { suggestionId: { in: sug } } }));
    await quiet(prisma.aiSuggestion.deleteMany({ where: { id: { in: sug } } }));
    await quiet(prisma.aiBiasReport.deleteMany({ where: { feature: 'TALENT' } }));
    await quiet(prisma.aiCareerPreference.deleteMany({ where: { userId: { in: extraUserIds } } }));
    await quiet(prisma.legacyEmployeeSkill.deleteMany({ where: { userId: { in: extraUserIds } } }));
    await quiet(prisma.roleSkillRequirement.deleteMany({ where: { matrixId } }));
    await quiet(prisma.roleSkillMatrix.deleteMany({ where: { id: matrixId } }));
    await quiet(prisma.careerRole.deleteMany({ where: { id: roleId } }));
    await quiet(prisma.skill.deleteMany({ where: { id: { in: skillIds } } }));
    await quiet(prisma.aiQuotaUsage.deleteMany({ where: { userId: { in: actors } } }));
    for (const id of extraUserIds) {
      await prisma.user.delete({ where: { id } }).catch(() =>
        prisma.user
          .update({
            where: { id },
            data: { active: false, email: `old.${TAG.toLowerCase()}.${id}@innova-test.com` },
          })
          .catch((): undefined => undefined),
      );
    }
    if (!featureWasEnabled) {
      await request(app.getHttpServer())
        .patch('/ai-hr/features/TALENT')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ enabled: false })
        .catch((): undefined => undefined);
    }
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  beforeEach(() => {
    stubChat.mockReset();
    stubChat.mockResolvedValue({
      text: JSON.stringify({
        summary: 'Candidatos relevantes.',
        items: [{ ref: 1, why: 'Cobre as competências pedidas.' }],
        confidence: 0.8,
      }),
      tokensUsed: 10,
      provider: 'stub',
      model: 'stub-model',
    });
  });

  it('colaborador e auditor não consultam; chefia e RH vêem a visão geral', async () => {
    await api('get', '/targets', employeeToken).expect(403);
    await api('post', '/candidates', auditorToken)
      .send({ target: { type: 'ROLE', roleId } })
      .expect(403);
    const ov = await api('get', '/overview', rhToken).expect(200);
    expect(ov.body.canUse).toBe(true);
    expect(ov.body.scope).toBe('ORGANIZATION');
    expect(ov.body.optedInPopulation).toBeGreaterThanOrEqual(4);
    const mg = await api('get', '/overview', managerToken).expect(200);
    expect(mg.body.scope).toBe('TEAM');
  });

  it('valida o alvo: campos desconhecidos e função inexistente são recusados', async () => {
    await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId, hack: 1 } })
      .expect(400);
    await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId: 99999999 } })
      .expect(404);
    await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE' } })
      .expect(400);
  });

  it('RH: candidatos ordenados pela aderência real, sem quem não optou e sem nomes na IA', async () => {
    const res = await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    expect(res.body.insufficientData).toBe(false);
    suggestionId = res.body.suggestionId;
    const items = res.body.payload.items as {
      userId: number;
      fit: number;
      band: string;
      coverage: number;
      why: string;
    }[];
    const got = items.map(i => i.userId);
    expect(got[0]).toBe(ids.ta);
    expect(got).toContain(ids.tb);
    expect(got).not.toContain(ids.nooptin);
    expect(items[0].coverage).toBe(100);
    expect(items[0].fit).toBeGreaterThanOrEqual(items[1].fit);
    expect(items[0].why).toBe('Cobre as competências pedidas.');
    expect(res.body.payload).not.toHaveProperty('audit');
    topCandidate = got[0];
    // Nenhum nome de pessoa seguiu para o fornecedor.
    expect(JSON.stringify(stubChat.mock.calls)).not.toMatch(
      new RegExp(`${TAG} (ta|tb|tc|outside)`),
    );
  });

  it('sem IA o resultado mantém-se, com justificação por regras', async () => {
    stubChat.mockRejectedValue(new Error('down'));
    const res = await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    expect(res.body.payload.aiAvailable).toBe(false);
    expect(res.body.payload.items[0].why).toMatch(/Cobre \d+% das competências/);
  });

  it('chefia só vê a equipa directa', async () => {
    const res = await api('post', '/candidates', managerToken)
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    const got = (res.body.payload.items as { userId: number }[]).map(i => i.userId);
    expect(got).toContain(ids.ta);
    expect(got).not.toContain(ids.outside);
  });

  it('consulta é privada do autor; decisão humana é única e actualiza o estado', async () => {
    await api('get', `/suggestions/${suggestionId}`, managerToken).expect(404);
    await api('get', `/suggestions/${suggestionId}`, rhToken).expect(200);
    const d = await api(
      'post',
      `/suggestions/${suggestionId}/items/${topCandidate}/decision`,
      rhToken,
    )
      .send({ action: 'SHORTLIST', reason: 'avaliar' })
      .expect(201);
    expect(d.body.item.decision).toBe('SHORTLISTED');
    await api('post', `/suggestions/${suggestionId}/items/${topCandidate}/decision`, rhToken)
      .send({ action: 'DISMISS' })
      .expect(400);
    await api('post', `/suggestions/${suggestionId}/items/99999999/decision`, rhToken)
      .send({ action: 'DISMISS' })
      .expect(404);
    await api('post', `/suggestions/${suggestionId}/items/${topCandidate}/decision`, managerToken)
      .send({ action: 'DISMISS' })
      .expect(404);
    const row = await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: suggestionId } });
    expect(row.feature).toBe('TALENT');
    expect(row.subjectUserId).toBeNull();
  });

  it('comparação lado a lado e recusa de quem não optou', async () => {
    const cmp = await api('post', '/compare', rhToken)
      .send({ target: { type: 'ROLE', roleId }, userIds: [ids.ta, ids.tb] })
      .expect(201);
    expect(cmp.body.people).toHaveLength(2);
    expect(cmp.body.criteria).toHaveLength(2);
    await api('post', '/compare', rhToken)
      .send({ target: { type: 'ROLE', roleId }, userIds: [ids.ta, ids.nooptin] })
      .expect(404);
    await api('post', '/compare', rhToken)
      .send({ target: { type: 'ROLE', roleId }, userIds: [ids.ta] })
      .expect(400);
  });

  it('projecto por competências, grupo de mentoria, pesquisa e talento oculto', async () => {
    const proj = await api('post', '/candidates', rhToken)
      .send({ target: { type: 'SKILLS', skillIds: [skillIds[0]], minLevel: 4 }, refresh: true })
      .expect(201);
    expect((proj.body.payload.items as unknown[]).length).toBeGreaterThan(0);

    const pool2 = await api('post', '/pools', rhToken)
      .send({ purpose: 'MENTORING', skillIds: [skillIds[0]], minLevel: 4 })
      .expect(201);
    expect(pool2.body.insufficientData).toBe(false);
    const mentors = (pool2.body.payload.items as { userId: number }[]).map(i => i.userId);
    expect(mentors).toContain(ids.ta);
    expect(mentors).not.toContain(ids.nooptin);

    const search = await api(
      'get',
      `/search?skill=${encodeURIComponent(`Excel ${TAG}`)}&minLevel=4`,
      rhToken,
    ).expect(200);
    const found = (search.body.people as { userId: number }[]).map(p => p.userId);
    expect(found).toContain(ids.ta);
    expect(found).not.toContain(ids.nooptin);
    expect(found).not.toContain(ids.tc);

    await api('get', '/hidden', rhToken).expect(200);
    const recent = await api('get', '/suggestions/recent', rhToken).expect(200);
    expect(recent.body.items.length).toBeGreaterThan(0);
  });

  it('retira da lista quem deixa de aceitar ser considerado', async () => {
    await prisma.aiCareerPreference.update({
      where: { tenantId_userId: { tenantId, userId: ids.tb } },
      data: { optedIn: false },
    });
    const res = await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    expect((res.body.payload.items as { userId: number }[]).map(i => i.userId)).not.toContain(
      ids.tb,
    );
  });

  it('enviesamento: RH gera, auditor lê, chefia não; KPIs reflectem as consultas', async () => {
    await api('post', '/bias-reports', managerToken).send({}).expect(403);
    const rep = await api('post', '/bias-reports', rhToken).send({}).expect(201);
    expect(rep.body.id).toBeTruthy();
    const list = await api('get', '/bias-reports', auditorToken).expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    await api('get', '/bias-reports', managerToken).expect(403);
    const ov = await api('get', '/overview', rhToken).expect(200);
    expect(ov.body.kpis.consultations).toBeGreaterThan(0);
    expect(ov.body.kpis.shortlisted).toBeGreaterThanOrEqual(1);
  });

  it('interruptor de emergência bloqueia as consultas', async () => {
    await request(app.getHttpServer())
      .patch('/ai-hr/features/TALENT')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: false })
      .expect(200);
    const res = await api('post', '/candidates', rhToken)
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    expect(res.body.ok).toBe(false);
    expect(res.body.status).toBe('BLOCKED');
    await request(app.getHttpServer())
      .patch('/ai-hr/features/TALENT')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
  });
});
