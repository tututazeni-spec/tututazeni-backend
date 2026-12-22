// 16.11 AI Career Recommendations — contra Postgres real: opt-in, lacunas calculadas a partir do
// módulo Carreira, privacidade (RH/Admin/chefia sem partilha não vêem), partilha com a chefia
// directa e passagem ao PDI. Só o fornecedor de IA (fronteira externa paga) é um stub.
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';
import { AiProvidersService } from '../../../src/ai-tutor/ai-providers.service';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INT-CAREER-16-11';

const stubChat = jest.fn();

describe('AI Career Recommendations (16.11) Integration', () => {
  let app: INestApplication;
  let employeeToken: string;
  let managerToken: string;
  let rhToken: string;
  let adminToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let employeeId: number;
  let managerId: number;
  let originalManagerId: number | null = null;
  let fromRoleId: number;
  let toRoleId: number;
  let skillId: number;
  let matrixId: number;
  let careerPlanId: number;
  let devPlanId: number;
  let featureWasEnabled = false;
  let suggestionId: string;

  const api = (method: 'get' | 'post' | 'put', path: string, token: string) =>
    request(app.getHttpServer())
      [method](`/ai-hr/career${path}`)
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

    const emp = await prisma.user.findFirstOrThrow({
      where: { email: 'int.employee@innova-test.com' },
    });
    const mgr = await prisma.user.findFirstOrThrow({
      where: { email: 'int.manager@innova-test.com' },
    });
    employeeId = emp.id;
    managerId = mgr.id;
    originalManagerId = emp.managerId;
    await prisma.user.update({ where: { id: employeeId }, data: { managerId } });

    const from = await prisma.careerRole.create({
      data: { name: `Analista ${TAG}`, department: TAG, level: 1 },
    });
    const to = await prisma.careerRole.create({
      data: { name: `Chefe de Equipa ${TAG}`, department: TAG, level: 2, parentRoleId: from.id },
    });
    fromRoleId = from.id;
    toRoleId = to.id;
    const skill = await prisma.skill.create({
      data: { name: `Liderança ${TAG}`, type: 'LEADERSHIP' },
    });
    skillId = skill.id;
    const matrix = await prisma.roleSkillMatrix.create({ data: { roleCode: TAG } });
    matrixId = matrix.id;
    await prisma.roleSkillRequirement.create({
      data: { matrixId, skillId, careerRoleId: toRoleId, requiredLevel: 4, mandatory: true },
    });
    await prisma.progressionRule.create({
      data: { fromRoleId, toRoleId, minMonthsInRole: 12 },
    });
    await prisma.legacyEmployeeSkill.create({
      data: { userId: employeeId, skillId, currentLevel: 2 },
    });
    const cp = await prisma.userCareerPlan.create({
      data: { userId: employeeId, title: TAG, status: 'ACTIVE', currentRoleId: fromRoleId },
    });
    careerPlanId = cp.id;
    const dp = await prisma.developmentPlan.create({
      data: { name: `PDI ${TAG}`, goal: TAG, userId: employeeId, status: 'ACTIVE' },
    });
    devPlanId = dp.id;

    const f = await request(app.getHttpServer())
      .get('/ai-hr/career/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    featureWasEnabled = f.body.enabled;
    await request(app.getHttpServer())
      .patch('/ai-hr/features/CAREER')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
  });

  afterAll(async () => {
    // filhos antes de pais (regra 13)
    await prisma.aiSuggestion
      .deleteMany({ where: { feature: 'CAREER', createdById: employeeId } })
      .catch((): undefined => undefined);
    await prisma.aiCareerPreference
      .deleteMany({ where: { userId: employeeId } })
      .catch((): undefined => undefined);
    await prisma.developmentPlanAction
      .deleteMany({ where: { planId: devPlanId } })
      .catch((): undefined => undefined);
    await prisma.developmentPlan
      .deleteMany({ where: { id: devPlanId } })
      .catch((): undefined => undefined);
    await prisma.userCareerPlan
      .deleteMany({ where: { id: careerPlanId } })
      .catch((): undefined => undefined);
    await prisma.legacyEmployeeSkill
      .deleteMany({ where: { userId: employeeId, skillId } })
      .catch((): undefined => undefined);
    await prisma.progressionRule
      .deleteMany({ where: { fromRoleId } })
      .catch((): undefined => undefined);
    await prisma.roleSkillRequirement
      .deleteMany({ where: { matrixId } })
      .catch((): undefined => undefined);
    await prisma.roleSkillMatrix
      .deleteMany({ where: { id: matrixId } })
      .catch((): undefined => undefined);
    await prisma.skill.deleteMany({ where: { id: skillId } }).catch((): undefined => undefined);
    await prisma.careerRole
      .deleteMany({ where: { id: toRoleId } })
      .catch((): undefined => undefined);
    await prisma.careerRole
      .deleteMany({ where: { id: fromRoleId } })
      .catch((): undefined => undefined);
    await prisma.user
      .update({ where: { id: employeeId }, data: { managerId: originalManagerId } })
      .catch((): undefined => undefined);
    if (!featureWasEnabled) {
      await request(app.getHttpServer())
        .patch('/ai-hr/features/CAREER')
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
        confidence: 0.8,
        paths: [
          {
            roleId: toRoleId,
            summary: 'Reforce a liderança.',
            actions: [
              {
                type: 'MENTORING',
                title: `Mentoria ${TAG}`,
                why: 'Sobe a liderança',
                skillId,
                months: 6,
              },
              { type: 'HACK', title: 'inventado', why: '' },
            ],
          },
        ],
      }),
      tokensUsed: 10,
      provider: 'stub',
      model: 'stub-model',
    });
  });

  it('sem opt-in não gera recomendações (403) e nem chama a IA', async () => {
    await api('post', '/recommendations', employeeToken).send({}).expect(403);
    expect(stubChat).not.toHaveBeenCalled();
  });

  it('o perfil de auditoria não usa o módulo', async () => {
    await api('put', '/preferences', auditorToken).send({ optedIn: true }).expect(403);
  });

  it('gera percursos com lacunas calculadas e valida a saída da IA', async () => {
    await api('put', '/preferences', employeeToken).send({ optedIn: true }).expect(200);
    const res = await api('post', '/recommendations', employeeToken)
      .send({ refresh: true })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.aiAvailable).toBe(true);
    expect(res.body.disclaimer).toMatch(/não garantem progressão/i);
    const path = res.body.payload.paths[0];
    expect(path.roleId).toBe(toRoleId);
    expect(path.readiness).toBe(50); // nível 2 de 4
    expect(path.gaps[0]).toMatchObject({ skillId, current: 2, required: 4 });
    // a acção com tipo inventado foi descartada
    expect(path.actions.map((a: { title: string }) => a.title)).toEqual([`Mentoria ${TAG}`]);
    suggestionId = res.body.suggestionId;
  });

  it('reutiliza a recomendação recente sem nova chamada à IA', async () => {
    stubChat.mockClear();
    const res = await api('post', '/recommendations', employeeToken).send({}).expect(201);
    expect(res.body.reused).toBe(true);
    expect(stubChat).not.toHaveBeenCalled();
  });

  it('modo degradado quando a IA falha', async () => {
    stubChat.mockRejectedValue(new Error('down'));
    const res = await api('post', '/recommendations', employeeToken)
      .send({ refresh: true })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.aiAvailable).toBe(false);
    expect(res.body.payload.paths[0].actions.length).toBeGreaterThan(0);
    suggestionId = res.body.suggestionId;
  });

  it('simulação «e se…» é determinística e não usa a IA', async () => {
    stubChat.mockClear();
    const res = await api('post', '/simulate', employeeToken)
      .send({ targetRoleId: toRoleId })
      .expect(201);
    expect(res.body.directProgression).toBe(true);
    expect(res.body.readiness).toBe(50);
    expect(res.body.estimatedMonths).toBeGreaterThanOrEqual(3);
    expect(stubChat).not.toHaveBeenCalled();
  });

  it('RH, Admin e chefia (sem partilha) não vêem a recomendação', async () => {
    for (const token of [rhToken, adminToken]) {
      const list = await request(app.getHttpServer())
        .get('/ai-hr/suggestions?feature=CAREER')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(list.body.items.some((s: { id: string }) => s.id === suggestionId)).toBe(false);
      await request(app.getHttpServer())
        .get(`/ai-hr/suggestions/${suggestionId}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(404);
    }
    await api('get', `/team/${employeeId}`, managerToken).expect(404);
    const team = await api('get', '/team', managerToken).expect(200);
    expect(team.body.items).toHaveLength(0);
  });

  it('colaborador sem perfil de chefia não acede às rotas da chefia', async () => {
    await api('get', '/team', employeeToken).expect(403);
  });

  it('chefia directa vê só depois de o colaborador partilhar; sair retira a partilha', async () => {
    await api('put', '/preferences', employeeToken).send({ shareWithManager: true }).expect(200);
    const seen = await api('get', `/team/${employeeId}`, managerToken).expect(200);
    expect(seen.body.suggestion.id).toBe(suggestionId);
    const team = await api('get', '/team', managerToken).expect(200);
    expect(team.body.items.map((i: { userId: number }) => i.userId)).toContain(employeeId);
    // RH não é a chefia directa: continua sem acesso mesmo com partilha
    await api('get', `/team/${employeeId}`, rhToken).expect(404);

    const off = await api('put', '/preferences', employeeToken)
      .send({ optedIn: false })
      .expect(200);
    expect(off.body).toMatchObject({ optedIn: false, shareWithManager: false });
    await api('get', `/team/${employeeId}`, managerToken).expect(404);
    await api('put', '/preferences', employeeToken).send({ optedIn: true }).expect(200);
  });

  it('passa acções ao PDI por decisão do colaborador, sem duplicar', async () => {
    const first = await api('post', `/suggestions/${suggestionId}/pdi`, employeeToken)
      .send({ roleIds: [toRoleId] })
      .expect(201);
    expect(first.body.planId).toBe(devPlanId);
    expect(first.body.added).toBeGreaterThan(0);
    const again = await api('post', `/suggestions/${suggestionId}/pdi`, employeeToken)
      .send({ roleIds: [toRoleId] })
      .expect(201);
    expect(again.body.added).toBe(0);
    const count = await prisma.developmentPlanAction.count({ where: { planId: devPlanId } });
    expect(count).toBe(first.body.added);
    const row = await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: suggestionId } });
    expect(row).toMatchObject({ status: 'ACCEPTED', targetType: 'DEVELOPMENT_PLAN' });
  });

  it('outra pessoa não passa acções ao PDI do colaborador', async () => {
    await api('post', `/suggestions/${suggestionId}/pdi`, rhToken)
      .send({ roleIds: [toRoleId] })
      .expect(404);
  });

  it('a visão geral mostra o aviso e a gestão de KPIs só a Admin/RH', async () => {
    const own = await api('get', '/overview', employeeToken).expect(200);
    expect(own.body.disclaimer).toMatch(/não garantem progressão/i);
    expect(own.body.kpis.employeesWithPath).toBeUndefined();
  });
});
