// Smoke das abas 16.7 (Workforce Analytics) e 16.12 (Risk Detection) contra a BD de DESENVOLVIMENTO,
// com a app Nest inteira em processo e login real. Cria só dados marcados SMOKE1712 (utilizadores,
// departamento e registos de ponto) e limpa-os no fim. O fornecedor de IA é um stub. Fora da CI;
//   NODE_OPTIONS=--max-old-space-size=8192 npx jest --config test/smoke-dev/jest-smoke-dev.json --runInBand workforce-risk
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

const TAG = 'SMOKE1712';
const PASSWORD = 'Smoke@1712-x';
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as never);
const stubChat = jest.fn();
// Nunca envia email/SMS aos RH/Admin reais da BD de desenvolvimento: só regista a chamada.
const stubNotify = jest.fn().mockResolvedValue({});
type Who = 'admin' | 'rh' | 'auditor' | 'colab';
const email = (w: string) => `${TAG.toLowerCase()}.${w}@innova-smoke.local`;

describe('16.7 + 16.12 — smoke na BD de desenvolvimento', () => {
  let app: INestApplication;
  const tokens = {} as Record<Who, string>;
  const userIds: number[] = [];
  const deptIds: number[] = [];
  const was: Record<string, boolean> = {};
  let signalId = '';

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
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } }),
    );
    await app.init();

    const roles = await prisma.role.findMany({ select: { id: true, name: true } });
    const roleId = (n: string) => roles.find(r => r.name === n)?.id as number;
    const password = await bcrypt.hash(PASSWORD, 10);
    const dept = await prisma.department.create({ data: { code: `${TAG}-A`, name: `${TAG} Equipa` } });
    deptIds.push(dept.id);
    const mk = async (key: string, role: string, departmentId?: number) => {
      const u = await prisma.user.create({
        data: { email: email(key), fullName: `${TAG} ${key}`, password, roleId: roleId(role), active: true, hireDate: new Date('2022-01-01'), departmentId },
      });
      userIds.push(u.id);
      return u;
    };
    await mk('admin', 'ADMIN');
    await mk('rh', 'RH');
    await mk('auditor', 'AUDITOR');
    await mk('colab', 'COLABORADOR');
    // 6 pessoas na equipa com muito absentismo e horas extra nos últimos 30 dias.
    const team: number[] = [];
    for (let i = 1; i <= 6; i++) team.push((await mk(`t${i}`, 'COLABORADOR', dept.id)).id);
    const today = new Date();
    for (const uid of team) {
      for (let d = 1; d <= 12; d++) {
        const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - d));
        await prisma.attendanceRecord.create({
          data: {
            userId: uid,
            date,
            status: d <= 8 ? 'ABSENT' : 'PRESENT',
            overtimeMinutes: d > 8 ? 60 * 8 : 0,
            workMinutes: d > 8 ? 800 : 480,
          },
        });
      }
    }

    for (const who of ['admin', 'rh', 'auditor', 'colab'] as Who[]) {
      const res = await request(app.getHttpServer()).post('/auth/login').send({ email: email(who), password: PASSWORD });
      expect([200, 201]).toContain(res.status);
      tokens[who] = res.body.accessToken;
    }
    const feats = await api('get', '/ai-hr/features', 'admin').expect(200);
    for (const f of ['WORKFORCE', 'RISK']) {
      was[f] = Boolean((feats.body.items ?? feats.body).find?.((x: { feature: string }) => x.feature === f)?.enabled);
      await api('patch', `/ai-hr/features/${f}`, 'admin').send({ enabled: true }).expect(200);
    }
  });

  afterAll(async () => {
    const quiet = (p: Promise<unknown>) => p.catch((e: Error) => console.warn('limpeza:', e.message.slice(0, 120)));
    const sug = (await prisma.aiSuggestion.findMany({ where: { createdById: { in: userIds } }, select: { id: true } })).map(s => s.id);
    await quiet(prisma.aiSuggestionFeedback.deleteMany({ where: { suggestionId: { in: sug } } }));
    await quiet(prisma.aiRequestLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { suggestionId: { in: sug } }] } }));
    await quiet(prisma.aiSuggestion.deleteMany({ where: { id: { in: sug } } }));
    await quiet(prisma.aiForecast.deleteMany({ where: { createdById: { in: userIds } } }));
    await quiet(prisma.aiRiskSignal.deleteMany({ where: { title: { contains: TAG } } }));
    await quiet(prisma.aiQuotaUsage.deleteMany({ where: { userId: { in: userIds } } }));
    await quiet(prisma.attendanceRecord.deleteMany({ where: { userId: { in: userIds } } }));
    for (const f of ['WORKFORCE', 'RISK']) {
      if (!was[f]) await quiet(Promise.resolve(api('patch', `/ai-hr/features/${f}`, 'admin').send({ enabled: false })));
    }
    for (const id of userIds) {
      await prisma.user
        .delete({ where: { id } })
        .catch(() => prisma.user.update({ where: { id }, data: { active: false, email: `old.${TAG.toLowerCase()}.${id}@innova-smoke.local` } }));
    }
    await quiet(prisma.department.deleteMany({ where: { id: { in: deptIds } } }));
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  beforeEach(() => {
    stubNotify.mockClear();
    stubChat.mockReset();
    stubChat.mockResolvedValue(
      JSON.stringify({ summary: 'A equipa mantém a tendência.', drivers: ['Sazonalidade'], assumptionsToReview: ['Contratações planeadas'], confidence: 0.7 }),
    );
  });

  it('16.7: colaborador e chefias não vêem; RH gera previsões com SQL real', async () => {
    await api('get', '/ai-hr/workforce-analytics/latest', 'colab').expect(403);
    await api('post', '/ai-hr/workforce-analytics/analyze', 'auditor').send({}).expect(403);
    const res = await api('post', '/ai-hr/workforce-analytics/analyze', 'rh').send({ horizon: 4, refresh: true }).expect(201);
    expect(res.body.ok).toBe(true);
    const metrics = res.body.payload.metrics as { key: string; available: boolean; forecast: { baseline: unknown[]; insufficient: boolean } | null }[];
    expect(metrics.map(m => m.key)).toEqual(expect.arrayContaining(['HEADCOUNT', 'TURNOVER', 'ABSENTEEISM', 'OVERTIME']));
    const hc = metrics.find(m => m.key === 'HEADCOUNT');
    expect(hc?.available).toBe(true);
    expect(res.body.payload.explanation.summary.length).toBeGreaterThan(0);
    expect(res.body.payload).toHaveProperty('planning');
    const planning = res.body.payload.planning as { plannedHeadcount: number; months: unknown[] } | null;
    if (planning) expect(planning.months).toHaveLength(4);
    expect(res.body.disclaimer).toBeTruthy();
    // Nenhum dado individual na resposta.
    expect(JSON.stringify(res.body)).not.toMatch(/fullName|@innova-smoke/);
  });

  it('16.7: equipa pequena é suprimida e o auditor lê a última análise e as métricas BI', async () => {
    const small = await prisma.department.create({ data: { code: `${TAG}-S`, name: `${TAG} Pequena` } });
    deptIds.push(small.id);
    const res = await api('post', '/ai-hr/workforce-analytics/analyze', 'rh').send({ departmentId: small.id, refresh: true }).expect(201);
    expect(res.body.payload.suppressed).toBe(true);
    const latest = await api('get', '/ai-hr/workforce-analytics/latest', 'auditor').expect(200);
    expect(latest.body.suggestion).toBeTruthy();
    const bi = await api('get', '/ai-hr/workforce-analytics/metrics', 'auditor').expect(200);
    expect(bi.body.items.length).toBeGreaterThan(0);
    const ov = await api('get', '/ai-hr/workforce-analytics/overview', 'rh').expect(200);
    expect(ov.body.kpis).toHaveProperty('planGap');
    const depts = await api('get', '/ai-hr/workforce-analytics/departments', 'rh').expect(200);
    const names = (depts.body.items as { name: string }[]).map(d => d.name);
    expect(names).toContain(`${TAG} Equipa`);
    expect(names).not.toContain(`${TAG} Pequena`);
    await api('get', '/ai-hr/workforce-analytics/departments', 'auditor').expect(403);
    const one = await api('post', '/ai-hr/workforce-analytics/analyze', 'rh')
      .send({ departmentId: (depts.body.items as { id: number; name: string }[]).find(d => d.name === `${TAG} Equipa`)?.id, horizon: 3, refresh: true })
      .expect(201);
    expect(one.body.payload.scopeLabel).toBe(`${TAG} Equipa`);
  });

  it('16.12: scan detecta absentismo e horas extra da equipa de 6 pessoas', async () => {
    await api('post', '/ai-hr/risk-detection/scan', 'auditor').expect(403);
    const scan = await api('post', '/ai-hr/risk-detection/scan', 'rh').expect(201);
    expect(scan.body.ok).toBe(true);
    const list = await api('get', '/ai-hr/risk-detection/signals?pageSize=100', 'auditor').expect(200);
    const mine = (list.body.items as { id: string; type: string; title: string; status: string }[]).filter(s => s.title.includes(TAG));
    const types = mine.map(s => s.type);
    expect(types).toContain('ABSENTEEISM_SPIKE');
    expect(types).toContain('OVERTIME_EXCESS');
    // Os detectores de SLA, folha e acessos correm com SQL real sem rebentar; notifica RH/Admin só se houver sinais altos.
    expect(typeof scan.body.notified).toBe('boolean');
    if (scan.body.notified) expect(stubNotify).toHaveBeenCalledWith(expect.objectContaining({ type: 'AI_RISK_SIGNAL', actionUrl: '/ai-hr' }));
    const all = (list.body.items as { type: string }[]).map(i => i.type);
    expect(all.every(t => ['DOC_EXPIRY','ABSENTEEISM_SPIKE','OVERTIME_EXCESS','REST_VIOLATION','ABNORMAL_EXITS','CRITICAL_WITHOUT_SUCCESSOR','DATA_INCONSISTENCY','SLA_AT_RISK','PAYROLL_ANOMALY','UNUSUAL_ACCESS'].includes(t))).toBe(true);
    signalId = mine.find(s => s.type === 'ABSENTEEISM_SPIKE')?.id as string;
    // Sem dados individuais nos sinais.
    expect(JSON.stringify(mine)).not.toMatch(/@innova-smoke/);
    await api('get', '/ai-hr/risk-detection/signals', 'colab').expect(403);
  });

  it('16.12: fluxo de revisão humana, falso positivo respeitado no scan seguinte e precisão', async () => {
    await api('post', `/ai-hr/risk-detection/signals/${signalId}/review`, 'rh').send({ toStatus: 'CONFIRMED', comment: 'x' }).expect(400);
    await api('post', `/ai-hr/risk-detection/signals/${signalId}/review`, 'rh').send({ toStatus: 'IN_REVIEW' }).expect(201);
    await api('post', `/ai-hr/risk-detection/signals/${signalId}/review`, 'rh').send({ toStatus: 'FALSE_POSITIVE' }).expect(400);
    await api('post', `/ai-hr/risk-detection/signals/${signalId}/review`, 'rh')
      .send({ toStatus: 'FALSE_POSITIVE', comment: 'Evento conhecido na equipa' })
      .expect(201);
    const detail = await api('get', `/ai-hr/risk-detection/signals/${signalId}`, 'auditor').expect(200);
    expect(detail.body.signal.status).toBe('FALSE_POSITIVE');
    expect(detail.body.signal.reviews).toHaveLength(2);
    const again = await api('post', '/ai-hr/risk-detection/scan', 'rh').expect(201);
    expect(again.body.skipped).toBeGreaterThanOrEqual(1);
    const after = await api('get', `/ai-hr/risk-detection/signals/${signalId}`, 'rh').expect(200);
    expect(after.body.signal.status).toBe('FALSE_POSITIVE');
    const prec = await api('get', '/ai-hr/risk-detection/precision', 'auditor').expect(200);
    expect(prec.body.items.find((i: { type: string }) => i.type === 'ABSENTEEISM_SPIKE').falsePositive).toBeGreaterThanOrEqual(1);
    const ov = await api('get', '/ai-hr/risk-detection/overview', 'rh').expect(200);
    expect(ov.body.kpis.falsePositive).toBeGreaterThanOrEqual(1);
  });

  it('16.12: configuração por tipo e matéria clínica recusada', async () => {
    const cfg = await api('get', '/ai-hr/risk-detection/config', 'rh').expect(200);
    expect(cfg.body.types.length).toBeGreaterThan(0);
    await api('patch', '/ai-hr/risk-detection/config', 'auditor').send({ sensitivity: {} }).expect(403);
    expect(cfg.body.types.map((t: { type: string }) => t.type)).toEqual(expect.arrayContaining(['SLA_AT_RISK', 'PAYROLL_ANOMALY', 'UNUSUAL_ACCESS']));
    await api('patch', '/ai-hr/risk-detection/config', 'rh').send({ sensitivity: { DOC_EXPIRY: 'HIGH' } }).expect(200);
    await api('patch', '/ai-hr/risk-detection/config', 'rh').send({ sensitivity: {} }).expect(200);
    const list = await api('get', '/ai-hr/risk-detection/signals?status=NEW&pageSize=100', 'rh').expect(200);
    const other = (list.body.items as { id: string; title: string }[]).find(s => s.title.includes(TAG));
    if (other) {
      await api('post', `/ai-hr/risk-detection/signals/${other.id}/review`, 'rh').send({ toStatus: 'IN_REVIEW' }).expect(201);
      await api('post', `/ai-hr/risk-detection/signals/${other.id}/review`, 'rh')
        .send({ toStatus: 'CONFIRMED', comment: 'Há um processo disciplinar associado' })
        .expect(400);
    }
  });
});
