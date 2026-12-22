// Smoke test da 16.4 contra a BD de DESENVOLVIMENTO, com a app Nest inteira em processo (sem
// porta) e login real. Cria só dados marcados SMOKE164 e apaga-os no fim. O fornecedor de IA é um
// stub (nunca chama a API real). NÃO faz parte da CI; correr com:
//   npx jest --config test/smoke-dev/jest-smoke-dev.json --runInBand
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppModule } from '../../src/app.module';
import { AiProvidersService } from '../../src/ai-tutor/ai-providers.service';

const TAG = 'SMOKE164';
const PASSWORD = 'Smoke@164-x';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as never);
const stubChat = jest.fn();

type Who = 'admin' | 'rh' | 'auditor' | 'g1' | 'g2' | 'colab';
const email = (w: string) => `${TAG.toLowerCase()}.${w}@innova-smoke.local`;

describe('16.4 AI Performance Insights — smoke na BD de desenvolvimento', () => {
  let app: INestApplication;
  const tokens = {} as Record<Who, string>;
  const ids = {} as Record<string, number>;
  const userIds: number[] = [];
  const deptIds: number[] = [];
  const cycleIds: number[] = [];
  let competencyId: number;
  let g1Employees: number[] = [];
  let g2Employees: number[] = [];
  let featureWasEnabled = false;
  let summaryId = '';

  const api = (method: 'get' | 'post' | 'patch', path: string, who: Who) =>
    request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${tokens[who]}`);
  const pi = (path: string) => `/ai-hr/performance-insights${path}`;

  beforeAll(async () => {
    expect(process.env.DATABASE_URL).toMatch(/innova_dev/);
    const mod: TestingModule = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiProvidersService)
      .useValue({
        chat: stubChat,
        getProviderInfo: () => ({ provider: 'Stub', model: 'stub-model', free: true, docs: '' }),
      })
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
    const roleId = (n: string) => roles.find(r => r.name === n)?.id as number;
    const password = await bcrypt.hash(PASSWORD, 10);
    const deptA = await prisma.department.create({
      data: { code: `${TAG}-A`, name: `${TAG} Equipa A` },
    });
    const deptB = await prisma.department.create({
      data: { code: `${TAG}-B`, name: `${TAG} Equipa B` },
    });
    deptIds.push(deptA.id, deptB.id);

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
          roleId: roleId(role),
          active: true,
          hireDate: new Date('2020-03-01'),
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
    const g1 = await mk('g1', 'GESTOR', { departmentId: deptA.id });
    const g2 = await mk('g2', 'GESTOR', { departmentId: deptB.id });
    for (let i = 1; i <= 6; i++) {
      g1Employees.push((await mk(`a${i}`, 'COLABORADOR', { managerId: g1.id, departmentId: deptA.id })).id);
      g2Employees.push((await mk(`b${i}`, 'COLABORADOR', { managerId: g2.id, departmentId: deptB.id })).id);
    }

    const old = await prisma.performanceCycle.create({
      data: {
        name: `${TAG} Anual 2025`,
        type: 'ANNUAL',
        status: 'CLOSED',
        startDate: new Date('2025-01-01'),
        endDate: new Date('2025-12-31'),
      },
    });
    const cur = await prisma.performanceCycle.create({
      data: {
        name: `${TAG} Anual 2026`,
        type: 'ANNUAL',
        status: 'ACTIVE',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
      },
    });
    cycleIds.push(old.id, cur.id);
    ids.cur = cur.id;
    const comp = await prisma.competency.create({ data: { name: `${TAG} Comunicação` } });
    competencyId = comp.id;

    const makeReviews = async (team: number[], reviewerId: number, score: number) => {
      for (const userId of team) {
        for (const cycleId of [old.id, cur.id]) {
          const r = await prisma.performanceReview.create({
            data: {
              userId,
              cycleId,
              reviewerId,
              type: 'MANAGER',
              status: 'PUBLISHED',
              score: score + (userId % 3) * 0.2,
              feedback: userId === team[0] ? `Excelente comunicação com a equipa ${TAG}` : null,
            },
          });
          if (cycleId === cur.id) {
            await prisma.competencyEvaluation.create({
              data: { reviewId: r.id, competencyId, evaluatedLevel: 3 + (userId % 3) },
            });
          }
          if (cycleId === cur.id && team.indexOf(userId) < 3) {
            await prisma.calibrationLog.create({
              data: {
                reviewId: r.id,
                calibratorId: ids.rh,
                previousScore: score - 0.4,
                calibratedScore: score,
                reason: TAG,
              },
            });
          }
          // Equipa A: objectivos cumpridos no ciclo antigo, a cair no actual.
          await prisma.performanceGoal.create({
            data: {
              userId,
              cycleId,
              title: `${TAG} objectivo ${userId}`,
              targetValue: 100,
              status:
                team === g1Employees && cycleId === cur.id
                  ? 'OFF_TRACK'
                  : cycleId === old.id
                    ? 'COMPLETED'
                    : 'ON_TRACK',
            },
          });
        }
      }
    };
    await makeReviews(g1Employees, g1.id, 4.5);
    await makeReviews(g2Employees, g2.id, 2.8);
    await prisma.continuousFeedback.createMany({
      data: [
        { giverId: g1.id, userId: g1Employees[0], type: 'PRAISE', message: `Falou com Maria Santos e resolveu o problema ${TAG}`, cycleId: null },
        { giverId: g1.id, userId: g1Employees[0], type: 'GENERAL', message: `Sofro assédio no trabalho todos os dias ${TAG}`, cycleId: null },
      ],
    });
    await prisma.continuousFeedback.updateMany({
      where: { message: { contains: TAG } },
      data: { createdAt: new Date('2026-06-15') },
    });

    for (const who of ['admin', 'rh', 'auditor', 'g1', 'g2', 'colab'] as Who[]) {
      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: email(who), password: PASSWORD });
      expect([200, 201]).toContain(res.status);
      tokens[who] = res.body.accessToken;
      expect(tokens[who]).toBeTruthy();
    }
    const feats = await api('get', '/ai-hr/features', 'admin').expect(200);
    const perf = (feats.body.items ?? feats.body).find?.(
      (f: { feature: string }) => f.feature === 'PERFORMANCE',
    );
    featureWasEnabled = Boolean(perf?.enabled);
    await api('patch', '/ai-hr/features/PERFORMANCE', 'admin').send({ enabled: true }).expect(200);
  });

  afterAll(async () => {
    const quiet = (p: Promise<unknown>) => p.catch((e: Error) => console.warn('limpeza:', e.message.slice(0, 120)));
    const sug = await prisma.aiSuggestion.findMany({
      where: { createdById: { in: userIds } },
      select: { id: true },
    });
    const sugIds = sug.map(s => s.id);
    await quiet(prisma.aiSuggestionFeedback.deleteMany({ where: { suggestionId: { in: sugIds } } }));
    await quiet(prisma.aiRequestLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { suggestionId: { in: sugIds } }] } }));
    await quiet(prisma.aiSuggestion.deleteMany({ where: { id: { in: sugIds } } }));
    await quiet(prisma.aiBiasReport.deleteMany({ where: { createdById: { in: userIds } } }));
    await quiet(prisma.aiQuotaUsage.deleteMany({ where: { userId: { in: userIds } } }));
    const reviews = await prisma.performanceReview.findMany({
      where: { cycleId: { in: cycleIds } },
      select: { id: true },
    });
    const rIds = reviews.map(r => r.id);
    await quiet(prisma.calibrationLog.deleteMany({ where: { reviewId: { in: rIds } } }));
    await quiet(prisma.competencyEvaluation.deleteMany({ where: { reviewId: { in: rIds } } }));
    await quiet(prisma.performanceReview.deleteMany({ where: { id: { in: rIds } } }));
    await quiet(prisma.performanceGoal.deleteMany({ where: { cycleId: { in: cycleIds } } }));
    await quiet(prisma.continuousFeedback.deleteMany({ where: { message: { contains: TAG } } }));
    await quiet(prisma.performanceCycle.deleteMany({ where: { id: { in: cycleIds } } }));
    await quiet(prisma.competency.deleteMany({ where: { id: competencyId } }));
    if (!featureWasEnabled) {
      await quiet(
        Promise.resolve(api('patch', '/ai-hr/features/PERFORMANCE', 'admin').send({ enabled: false })),
      );
    }
    const del = await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(async (e: Error) => {
      console.warn('utilizadores SMOKE164 não apagados (FK/auditoria); ficam inactivos:', e.message.slice(0, 100));
      for (const id of userIds) await prisma.user.update({ where: { id }, data: { active: false, email: `old.smoke164.${id}@innova-smoke.local` } });
      return { count: 0 };
    });
    console.log(`limpeza: ${del.count} utilizadores SMOKE164 apagados`);
    await quiet(prisma.department.deleteMany({ where: { id: { in: deptIds } } }));
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  beforeEach(() => {
    stubChat.mockReset();
    stubChat.mockImplementation(async (messages: { content: string }[] | string) => {
      const text = JSON.stringify(messages);
      const guide = /factos|Factos/.test(text);
      return {
        text: JSON.stringify(
          guide
            ? {
                opening: 'Agradeça o trabalho feito.',
                discussionPoints: ['Rever objectivos em risco'],
                questions: ['O que correu melhor?'],
                language: [{ avoid: 'Nunca faz nada', prefer: 'Notei atrasos; como ajudo?' }],
                followUp: ['Marcar revisão'],
                confidence: 0.8,
              }
            : {
                themes: [{ label: 'Comunicação', summary: 'Referida como ponto forte.', examples: ['boa comunicação'] }],
                strengths: ['Comunicação'],
                improvements: [],
                draft: 'Rascunho: a comunicação é um ponto forte.',
                confidence: 0.8,
              },
        ),
        tokensUsed: 10,
        provider: 'stub',
        model: 'stub-model',
      };
    });
  });

  it('overview: RH vê calibração; gestor não; colaborador não vê dados', async () => {
    const rh = await api('get', pi('/overview'), 'rh').expect(200);
    expect(rh.body).toMatchObject({ enabled: true, canView: true, canSeeBias: true, orgWide: true });
    const g1 = await api('get', pi('/overview'), 'g1').expect(200);
    expect(g1.body).toMatchObject({ canGenerate: true, canSeeBias: false, orgWide: false });
    const c = await api('get', pi('/overview'), 'colab').expect(200);
    expect(c.body).toMatchObject({ canView: false, canGenerate: false });
    await api('get', pi('/latest'), 'colab').expect(403);
    await api('post', pi('/analyze'), 'colab').send({}).expect(403);
  });

  it('analyze (RH): padrões, alerta de equipa e sinais de enviesamento com dados reais da BD', async () => {
    const res = await api('post', pi('/analyze'), 'rh').send({ refresh: true }).expect(201);
    expect(res.body.ok).toBe(true);
    const p = res.body.payload;
    expect(p.cycle.name).toBe(`${TAG} Anual 2026`);
    expect(p.suppressed).toBe(false);
    expect(p.cycles.length).toBeGreaterThanOrEqual(2);
    expect(p.dimensions.strongest.length + p.dimensions.weakest.length).toBeGreaterThan(0);
    const teamA = p.alerts.filter((a: { label: string }) => a.label.includes('Equipa A'));
    expect(teamA.map((a: { code: string }) => a.code)).toContain('GOALS_DROP');
    expect(p.bias).toBeTruthy();
    const byName = (n: string) => p.bias.findings.find((f: { reviewerName: string }) => f.reviewerName.includes(n));
    expect(byName('g1').signals.map((s: { code: string }) => s.code)).toContain('LENIENT');
    expect(byName('g2').signals.map((s: { code: string }) => s.code)).toContain('HARSH');
    expect(byName('g1').calibrationShift).not.toBeNull();
    const latest = await api('get', pi('/latest'), 'rh').expect(200);
    expect(latest.body.suggestion.payload.bias).toBeTruthy();
  });

  it('analyze (gestor): só a sua equipa, sem enviesamento; validação rejeita lixo', async () => {
    const res = await api('post', pi('/analyze'), 'g1').send({ refresh: true }).expect(201);
    expect(res.body.payload.scopeKey).toMatch(new RegExp(`^team:${ids.g1}\\|`));
    expect(res.body.payload.people).toBe(6);
    expect(res.body.payload.bias).toBeNull();
    await api('post', pi('/analyze'), 'rh').send({ cycleId: 'abc' }).expect(400);
    await api('post', pi('/analyze'), 'rh').send({ cycleId: 999999999 }).expect(404);
    // O gestor não vê a análise organizacional do RH.
    const latest = await api('get', pi('/latest'), 'g1').expect(200);
    expect(latest.body.suggestion.payload.scopeKey).toMatch(/^team:/);
  });

  it('auditor lê a calibração e exporta Excel e PDF; gestor não exporta', async () => {
    const lat = await api('get', pi('/latest'), 'auditor').expect(200);
    expect(lat.body.suggestion.payload.bias).toBeTruthy();
    const xlsx = await api('get', pi('/bias-reports/export/xlsx'), 'auditor')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
    const pdf = await api('get', pi('/bias-reports/export/pdf'), 'rh')
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(pdf.headers['content-type']).toMatch(/pdf/);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
    await api('get', pi('/bias-reports/export/xlsx'), 'g1').expect(403);
    await api('get', pi('/bias-reports'), 'g1').expect(403);
  });

  it('resumo de feedback: hierarquia respeitada, texto mascarado, sensível só contado', async () => {
    const res = await api('post', pi('/feedback-summary'), 'g1')
      .send({ userId: g1Employees[0] })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.payload.commentsConsidered).toBeGreaterThan(0);
    expect(res.body.payload.sensitiveCount).toBe(1);
    expect(res.body.payload.draft).toMatch(/Rascunho/);
    summaryId = res.body.suggestionId;
    const sent = JSON.stringify(stubChat.mock.calls);
    expect(sent).not.toContain('Maria Santos');
    expect(sent).not.toContain('assédio');
    // fora da hierarquia / sobre si próprio / sem perfil
    await api('post', pi('/feedback-summary'), 'g1').send({ userId: g2Employees[0] }).expect(403);
    await api('post', pi('/feedback-summary'), 'g1').send({ userId: ids.g1 }).expect(403);
    await api('post', pi('/feedback-summary'), 'colab').send({ userId: g1Employees[0] }).expect(403);
    await api('post', pi('/feedback-summary'), 'auditor').send({ userId: g1Employees[0] }).expect(403);
  });

  it('guia de conversa (RH) usa os factos reais do ciclo', async () => {
    const res = await api('post', pi('/conversation-guide'), 'rh')
      .send({ userId: g1Employees[0] })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.payload.facts.goals.length).toBe(1);
    expect(res.body.payload.questions.length).toBeGreaterThan(0);
    expect(res.body.payload.aiAvailable).toBe(true);
  });

  it('pesquisa de pessoas: gestor vê só a equipa; RH precisa de termo', async () => {
    const g = await api('get', pi('/people?q='), 'g1').expect(200);
    expect(g.body.items).toHaveLength(6);
    const rhEmpty = await api('get', pi('/people'), 'rh').expect(200);
    expect(rhEmpty.body.items).toEqual([]);
    const rh = await api('get', pi(`/people?q=${TAG}%20a1`), 'rh').expect(200);
    expect(rh.body.items.length).toBeGreaterThanOrEqual(1);
  });

  it('o auditor não vê rascunhos individuais na listagem nem por id (ponto 3)', async () => {
    expect(summaryId).toBeTruthy();
    await api('get', `/ai-hr/suggestions/${summaryId}`, 'auditor').expect(404);
    const list = await api('get', '/ai-hr/suggestions?limit=100', 'auditor').expect(200);
    const kinds = (list.body.items as { kind: string }[]).map(i => i.kind);
    expect(kinds).not.toContain('performance_feedback_summary');
    expect(kinds).not.toContain('performance_conversation_guide');
    // o autor e o RH continuam a vê-lo
    await api('get', `/ai-hr/suggestions/${summaryId}`, 'g1').expect(200);
    await api('get', `/ai-hr/suggestions/${summaryId}`, 'rh').expect(200);
  });

  it('IA em baixo: o resumo sai por regras, sem erro', async () => {
    stubChat.mockReset();
    stubChat.mockRejectedValue(new Error('fornecedor indisponível'));
    const res = await api('post', pi('/feedback-summary'), 'rh')
      .send({ userId: g1Employees[0] })
      .expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.payload.aiAvailable).toBe(false);
    expect(res.body.payload.draft).toMatch(/regras/);
  });
});
