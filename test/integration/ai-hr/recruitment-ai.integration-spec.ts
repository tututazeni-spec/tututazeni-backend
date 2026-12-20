// 16.2 AI Recruitment — contra Postgres real: governação (KPIs e relatório de enviesamento),
// geração assistida com a IA simulada, organização e aviso ao candidato. Cobre o que os mocks não
// apanham: relações e campos Prisma reais das consultas à triagem, vagas e candidaturas.
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { createHash } from 'crypto';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';
import { AiProvidersService } from '../../../src/ai-tutor/ai-providers.service';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INT-REC-16-2';
const TOKEN = 'ab'.repeat(32);

const stubChat = jest.fn().mockResolvedValue({
  text: JSON.stringify({
    summary: 'Perguntas para a vaga.',
    items: [
      { title: 'Vida pessoal', text: 'Tem filhos pequenos?' },
      { title: 'Excel', text: 'Descreva uma folha complexa que construiu.', hint: 'Fórmulas' },
    ],
    confidence: 0.8,
  }),
  tokensUsed: 10,
  provider: 'stub',
  model: 'stub-model',
});

describe('AI Recruitment (16.2) Integration', () => {
  let app: INestApplication;
  let adminToken: string;
  let employeeToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let tenantId: string;
  let adminId: number;
  let vacancyId: string;
  let applicationId: string;
  const candidateIds: string[] = [];
  let featureWasEnabled = false;

  const get = (token: string, path: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', `Bearer ${token}`);
  const post = (token: string, path: string, body: object = {}) =>
    request(app.getHttpServer()).post(path).set('Authorization', `Bearer ${token}`).send(body);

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
    adminToken = await getToken(app.getHttpServer(), 'admin');
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');

    const admin = await prisma.user.findFirst({ where: { email: 'int.admin@innova-test.com' } });
    adminId = admin!.id;
    tenantId = (await prisma.tenantConfig.findFirstOrThrow()).id;

    const vacancy = await prisma.vacancy.create({
      data: {
        tenantId,
        code: TAG,
        title: `Analista ${TAG}`,
        createdById: adminId,
        technicalSkills: ['Excel', 'SAP'],
        mandatoryRequirements: ['Excel'],
        experience: '2 anos',
      },
    });
    vacancyId = vacancy.id;
    const mk = async (n: number, name: string, phone: string, skills: string[]) => {
      const c = await prisma.candidate.create({
        data: { tenantId, fullName: name, email: `${TAG}-${n}@x.ao`, phone, skills },
      });
      candidateIds.push(c.id);
      return c;
    };
    const c1 = await mk(1, `Joana Duplicada ${TAG}`, '923000111', ['Excel', 'SAP']);
    await mk(2, `Joana Duplicada ${TAG}`, '911999888', ['Excel']);
    const application = await prisma.jobApplication.create({
      data: {
        tenantId,
        vacancyId,
        candidateId: c1.id,
        accessTokenHash: createHash('sha256').update(TOKEN).digest('hex'),
      },
    });
    applicationId = application.id;
    await prisma.cvScreening.create({
      data: { tenantId, applicationId, status: 'COMPLETED', score: 80, summary: 'ok' },
    });

    const o = await get(adminToken, '/ai-hr/recruitment/overview').expect(200);
    featureWasEnabled = o.body.enabled;
    await request(app.getHttpServer())
      .patch('/ai-hr/features/RECRUITMENT')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.cvScreening
      .deleteMany({ where: { applicationId } })
      .catch((): undefined => undefined);
    await prisma.jobApplication
      .deleteMany({ where: { vacancyId } })
      .catch((): undefined => undefined);
    await prisma.candidate
      .deleteMany({ where: { id: { in: candidateIds } } })
      .catch((): undefined => undefined);
    await prisma.vacancy.deleteMany({ where: { id: vacancyId } }).catch((): undefined => undefined);
    await prisma.aiSuggestion
      .deleteMany({ where: { feature: 'RECRUITMENT', createdById: adminId } })
      .catch((): undefined => undefined);
    await prisma.aiBiasReport
      .deleteMany({ where: { feature: 'RECRUITMENT', createdById: adminId } })
      .catch((): undefined => undefined);
    if (!featureWasEnabled) {
      await request(app.getHttpServer())
        .patch('/ai-hr/features/RECRUITMENT')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ enabled: false });
    }
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  it('o RH e o auditor vêem a governação; o colaborador não', async () => {
    const r = await get(adminToken, '/ai-hr/recruitment/overview').expect(200);
    expect(r.body.canUse).toBe(true);
    expect(r.body.kpis.processed).toBeGreaterThanOrEqual(1);
    expect(r.body.candidateNotice).toMatch(/inteligência artificial/);
    const a = await get(auditorToken, '/ai-hr/recruitment/overview').expect(200);
    expect(a.body.readOnly).toBe(true);
    await get(employeeToken, '/ai-hr/recruitment/overview').expect(403);
  });

  it('gera o relatório de enviesamento agregado com as relações reais', async () => {
    const r = await post(adminToken, '/ai-hr/recruitment/bias').expect(201);
    expect(r.body.findings.groups).toBeDefined();
    expect(r.body.findings.total).toBeGreaterThanOrEqual(1);
    const list = await get(auditorToken, '/ai-hr/recruitment/bias').expect(200);
    expect(list.body.items.length).toBeGreaterThanOrEqual(1);
    await post(employeeToken, '/ai-hr/recruitment/bias').expect(403);
  });

  it('gera perguntas, remove as discriminatórias e guarda uma sugestão', async () => {
    const r = await post(adminToken, '/ai-hr/recruitment/generate', {
      kind: 'INTERVIEW_QUESTIONS',
      vacancyId,
    }).expect(201);
    expect(r.body.ok).toBe(true);
    expect(r.body.suggestion.payload.items).toHaveLength(1);
    expect(r.body.suggestion.payload.items[0].title).toBe('Excel');
    expect(r.body.suggestion.status).toBe('PROPOSED');
    await post(employeeToken, '/ai-hr/recruitment/generate', {
      kind: 'SCORECARD',
      vacancyId,
    }).expect(403);
  });

  it('assinala candidatos duplicados e organiza a vaga sem mover ninguém', async () => {
    const d = await get(adminToken, '/ai-hr/recruitment/duplicates').expect(200);
    expect(
      d.body.items.some(
        (i: { reasons: string[]; a: { fullName: string } }) =>
          i.a.fullName.includes(TAG) && i.reasons.includes('NAME'),
      ),
    ).toBe(true);
    const o = await get(
      adminToken,
      `/ai-hr/recruitment/vacancies/${vacancyId}/organization`,
    ).expect(200);
    expect(o.body.items).toHaveLength(1);
    expect(o.body.items[0]).toMatchObject({ hint: 'ADVANCE_REVIEW', score: 80 });
    expect(o.body.items[0].tags).toEqual(expect.arrayContaining(['Excel', 'SAP']));
    const app = await prisma.jobApplication.findUnique({ where: { id: applicationId } });
    expect(app?.stageId).toBeNull();
  });

  it('o candidato vê o aviso de IA e pede revisão humana pelo portal', async () => {
    const t = await request(app.getHttpServer())
      .get(`/public/careers/applications/${TOKEN}`)
      .expect(200);
    expect(t.body.aiNotice?.canRequestReview).toBe(true);
    await request(app.getHttpServer())
      .post(`/public/careers/applications/${TOKEN}/human-review`)
      .expect(200);
    const dsr = await prisma.dataSubjectRequest.findFirst({
      where: { tenantId, type: 'OBJECTION', requesterEmail: `${TAG}-1@x.ao` },
    });
    expect(dsr).not.toBeNull();
    await prisma.dataSubjectRequest.deleteMany({ where: { requesterEmail: `${TAG}-1@x.ao` } });
  });
});
