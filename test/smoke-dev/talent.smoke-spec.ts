// Smoke da aba 16.6 (Talent Intelligence) contra a BD de DESENVOLVIMENTO, com a app Nest inteira em
// processo e login real. Cria só dados marcados SMOKE166 e limpa-os no fim. IA = stub. Fora da CI;
//   NODE_OPTIONS=--max-old-space-size=8192 npx jest --config test/smoke-dev/jest-smoke-dev.json --runInBand talent
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppModule } from '../../src/app.module';
import { AiProvidersService } from '../../src/ai-tutor/ai-providers.service';
import { NotificationsService } from '../../src/notifications/notifications.service';

const TAG = 'SMOKE166';
const PASSWORD = 'Smoke@166-x';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as never);
const stubChat = jest.fn();
const stubNotify = jest.fn().mockResolvedValue({});
type Who = 'admin' | 'rh' | 'auditor' | 'colab' | 'gestor';
const email = (w: string) => `${TAG.toLowerCase()}.${w}@innova-smoke.local`;

describe('16.6 — smoke na BD de desenvolvimento', () => {
  let app: INestApplication;
  const tokens = {} as Record<Who, string>;
  const userIds: number[] = [];
  const deptIds: number[] = [];
  const skillIds: number[] = [];
  let roleId = 0;
  let matrixId = 0;
  let wasEnabled = false;
  let suggestionId = '';
  let firstCandidate = 0;
  const ids = {} as Record<string, number>;

  const api = (method: 'get' | 'post' | 'patch', path: string, who: Who) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[who]}`);

  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toMatch(/innova_dev/);
    const mod: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiProvidersService)
      .useValue({
        chat: stubChat,
        getProviderInfo: () => ({ provider: 'Stub', model: 'stub-model', free: true, docs: '' }),
      })
      .overrideProvider(NotificationsService)
      .useValue({ send: stubNotify })
      .compile();
    app = mod.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();

    const roles = await prisma.role.findMany({ select: { id: true, name: true } });
    const rid = (n: string) => roles.find(r => r.name === n)?.id as number;
    const password = await bcrypt.hash(PASSWORD, 10);
    const dept = await prisma.department.create({
      data: { code: `${TAG}-A`, name: `${TAG} Equipa` },
    });
    deptIds.push(dept.id);
    const mk = async (
      key: string,
      role: string,
      extra: { managerId?: number; departmentId?: number } = {},
    ) => {
      const u = await prisma.user.create({
        data: {
          email: email(key),
          fullName: `${TAG} ${key}`,
          password,
          roleId: rid(role),
          active: true,
          hireDate: new Date('2022-01-01'),
          ...extra,
        },
      });
      userIds.push(u.id);
      ids[key] = u.id;
      return u;
    };
    await mk('admin', 'ADMIN');
    await mk('rh', 'RH');
    await mk('auditor', 'AUDITOR');
    await mk('colab', 'COLABORADOR');
    const gestor = await mk('gestor', 'GESTOR');
    // Equipa do gestor (3 optaram, 1 não) e uma pessoa de fora da equipa que também optou.
    for (const k of ['a', 'b', 'c', 'nooptin'])
      await mk(`t${k}`, 'COLABORADOR', { managerId: gestor.id, departmentId: dept.id });
    await mk('outside', 'COLABORADOR', { departmentId: dept.id });

    // Catálogo, função-alvo com exigências e competências das pessoas.
    for (const n of ['Excel', 'Liderança']) {
      const s = await prisma.skill.create({
        data: { name: `${TAG} ${n}`, type: 'TECHNICAL', maxLevel: 5, active: true },
      });
      skillIds.push(s.id);
    }
    const role = await prisma.careerRole.create({
      data: { name: `${TAG} Chefe`, department: 'Smoke', active: true },
    });
    roleId = role.id;
    const matrix = await prisma.roleSkillMatrix.create({ data: { roleCode: `${TAG}-CHEFE` } });
    matrixId = matrix.id;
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
    const lvl: Record<string, [number, number]> = {
      ta: [5, 4],
      tb: [4, 1],
      tc: [2, 0],
      tnooptin: [5, 5],
      outside: [5, 5],
    };
    for (const [k, [a, b]] of Object.entries(lvl)) {
      const uid = ids[k];
      await prisma.legacyEmployeeSkill.create({
        data: { userId: uid, skillId: skillIds[0], currentLevel: a },
      });
      if (b > 0)
        await prisma.legacyEmployeeSkill.create({
          data: { userId: uid, skillId: skillIds[1], currentLevel: b },
        });
    }
    const tenant = await prisma.aiSettings.findFirst({ select: { tenantId: true } });
    const tenantId = tenant?.tenantId ?? 'default';
    for (const k of ['ta', 'tb', 'tc', 'outside']) {
      await prisma.aiCareerPreference.upsert({
        where: { tenantId_userId: { tenantId, userId: ids[k] } },
        update: { optedIn: true },
        create: { tenantId, userId: ids[k], optedIn: true, optedInAt: new Date() },
      });
    }

    for (const who of ['admin', 'rh', 'auditor', 'colab', 'gestor'] as Who[]) {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: email(who), password: PASSWORD });
      expect([200, 201]).toContain(res.status);
      tokens[who] = res.body.accessToken;
    }
    const feats = await api('get', '/ai-hr/features', 'admin').expect(200);
    wasEnabled = Boolean(
      (feats.body.items ?? feats.body).find?.((x: { feature: string }) => x.feature === 'TALENT')
        ?.enabled,
    );
    await api('patch', '/ai-hr/features/TALENT', 'admin').send({ enabled: true }).expect(200);
  });

  afterAll(async () => {
    const quiet = (p: Promise<unknown>) =>
      p.catch((e: Error) => console.warn('limpeza:', e.message.slice(0, 120)));
    const sug = (
      await prisma.aiSuggestion.findMany({
        where: { createdById: { in: userIds } },
        select: { id: true },
      })
    ).map(s => s.id);
    await quiet(prisma.aiSuggestionFeedback.deleteMany({ where: { suggestionId: { in: sug } } }));
    await quiet(
      prisma.aiRequestLog.deleteMany({
        where: { OR: [{ userId: { in: userIds } }, { suggestionId: { in: sug } }] },
      }),
    );
    await quiet(prisma.aiSuggestion.deleteMany({ where: { id: { in: sug } } }));
    await quiet(prisma.aiBiasReport.deleteMany({ where: { createdById: { in: userIds } } }));
    await quiet(prisma.aiQuotaUsage.deleteMany({ where: { userId: { in: userIds } } }));
    await quiet(prisma.aiCareerPreference.deleteMany({ where: { userId: { in: userIds } } }));
    await quiet(prisma.legacyEmployeeSkill.deleteMany({ where: { userId: { in: userIds } } }));
    await quiet(prisma.roleSkillRequirement.deleteMany({ where: { matrixId } }));
    await quiet(prisma.roleSkillMatrix.deleteMany({ where: { id: matrixId } }));
    await quiet(prisma.careerRole.deleteMany({ where: { id: roleId } }));
    await quiet(prisma.skill.deleteMany({ where: { id: { in: skillIds } } }));
    if (!wasEnabled)
      await quiet(
        Promise.resolve(api('patch', '/ai-hr/features/TALENT', 'admin').send({ enabled: false })),
      );
    for (const id of userIds) {
      await prisma.user
        .delete({ where: { id } })
        .catch(() =>
          prisma.user.update({
            where: { id },
            data: { active: false, email: `old.${TAG.toLowerCase()}.${id}@innova-smoke.local` },
          }),
        );
    }
    await quiet(prisma.department.deleteMany({ where: { id: { in: deptIds } } }));
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  beforeEach(() => {
    stubChat.mockReset();
    stubChat.mockResolvedValue({
      text: JSON.stringify({
        summary: 'Dois candidatos relevantes.',
        items: [{ ref: 1, why: 'Cobre as competências pedidas.' }],
        confidence: 0.7,
      }),
      tokensUsed: 50,
      provider: 'Stub',
      model: 'stub-model',
    });
  });

  it('acesso: colaborador e auditor não consultam; gestor e RH sim', async () => {
    await api('get', '/ai-hr/talent/targets', 'colab').expect(403);
    await api('post', '/ai-hr/talent/candidates', 'auditor')
      .send({ target: { type: 'ROLE', roleId } })
      .expect(403);
    const ov = await api('get', '/ai-hr/talent/overview', 'rh').expect(200);
    expect(ov.body.canUse).toBe(true);
    expect(ov.body.optedInPopulation).toBeGreaterThanOrEqual(4);
    const t = await api('get', '/ai-hr/talent/targets', 'gestor').expect(200);
    expect((t.body.roles as { id: number }[]).some(r => r.id === roleId)).toBe(true);
  });

  it('RH: candidatos ordenados, sem quem não optou, sem nomes enviados à IA e sem campo audit', async () => {
    const res = await api('post', '/ai-hr/talent/candidates', 'rh')
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.insufficientData).toBe(false);
    suggestionId = res.body.suggestionId;
    const items = res.body.payload.items as { userId: number; fit: number; why: string }[];
    const got = items.map(i => i.userId);
    expect(got).toContain(ids.ta);
    expect(got).not.toContain(ids.tnooptin);
    expect(got[0]).toBe(ids.ta); // melhor cobertura primeiro
    firstCandidate = got[0];
    expect(res.body.payload).not.toHaveProperty('audit');
    const prompt = JSON.stringify(stubChat.mock.calls);
    expect(prompt).not.toMatch(new RegExp(TAG + ' (t[abc]|outside|gestor|rh)|@innova-smoke'));
    expect(res.body.payload.aiAvailable).toBe(true);
    expect(items[0].why).toBe('Cobre as competências pedidas.');
  });

  it('gestor só vê a equipa directa', async () => {
    const res = await api('post', '/ai-hr/talent/candidates', 'gestor')
      .send({ target: { type: 'ROLE', roleId }, refresh: true })
      .expect(201);
    const got = (res.body.payload.items as { userId: number }[]).map(i => i.userId);
    expect(got).toContain(ids.ta);
    expect(got).not.toContain(ids.outside);
  });

  it('decisão humana, isolamento por dono e comparação', async () => {
    await api('get', `/ai-hr/talent/suggestions/${suggestionId}`, 'gestor').expect(404);
    const d = await api(
      'post',
      `/ai-hr/talent/suggestions/${suggestionId}/items/${firstCandidate}/decision`,
      'rh',
    )
      .send({ action: 'SHORTLIST', reason: 'smoke' })
      .expect(201);
    expect(d.body.item.decision).toBe('SHORTLISTED');
    await api(
      'post',
      `/ai-hr/talent/suggestions/${suggestionId}/items/${firstCandidate}/decision`,
      'rh',
    )
      .send({ action: 'DISMISS' })
      .expect(400);
    const cmp = await api('post', '/ai-hr/talent/compare', 'rh')
      .send({ target: { type: 'ROLE', roleId }, userIds: [ids.ta, ids.tb] })
      .expect(201);
    expect(cmp.body.people).toHaveLength(2);
    expect(cmp.body.criteria).toHaveLength(2);
    await api('post', '/ai-hr/talent/compare', 'rh')
      .send({ target: { type: 'ROLE', roleId }, userIds: [ids.ta, ids.tnooptin] })
      .expect(404);
  });

  it('alvo por competências, grupos, pesquisa e talento oculto', async () => {
    const proj = await api('post', '/ai-hr/talent/candidates', 'rh')
      .send({
        target: { type: 'SKILLS', skillIds: [skillIds[0]], minLevel: 4, title: 'Projecto smoke' },
        refresh: true,
      })
      .expect(201);
    expect(proj.body.payload.items.length).toBeGreaterThan(0);
    const pool = await api('post', '/ai-hr/talent/pools', 'rh')
      .send({ purpose: 'MENTORING', skillIds: [skillIds[0]], minLevel: 4 })
      .expect(201);
    expect(pool.body.ok).toBe(true);
    expect(JSON.stringify(pool.body)).toContain(`${TAG} ta`);
    const search = await api(
      'get',
      `/ai-hr/talent/search?skill=${encodeURIComponent(`${TAG} Excel`)}&minLevel=4`,
      'rh',
    ).expect(200);
    expect((search.body.people as { userId: number }[]).map(p => p.userId)).not.toContain(
      ids.tnooptin,
    );
    await api('get', '/ai-hr/talent/hidden', 'rh').expect(200);
    const recent = await api('get', '/ai-hr/talent/suggestions/recent', 'rh').expect(200);
    expect(recent.body.items.length).toBeGreaterThan(0);
  });

  it('enviesamento: RH gera, auditor lê, gestor não', async () => {
    await api('post', '/ai-hr/talent/bias-reports', 'gestor').send({}).expect(403);
    const r = await api('post', '/ai-hr/talent/bias-reports', 'rh').send({}).expect(201);
    expect(r.body.id).toBeTruthy();
    const list = await api('get', '/ai-hr/talent/bias-reports', 'auditor').expect(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    await api('get', '/ai-hr/talent/bias-reports', 'gestor').expect(403);
    const ov = await api('get', '/ai-hr/talent/overview', 'rh').expect(200);
    expect(ov.body.kpis.consultations).toBeGreaterThan(0);
  });
});
