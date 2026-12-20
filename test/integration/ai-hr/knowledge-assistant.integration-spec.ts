// 16.10 AI Knowledge Assistant — contra Postgres real: indexação incremental, pesquisa de texto
// integral com filtro de permissões, remoção imediata ao arquivar e lacunas. Só o fornecedor de
// IA (fronteira externa paga) é substituído por um stub.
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
const TAG = 'INT-KB-16-10';

const stubChat = jest.fn().mockResolvedValue({
  text: JSON.stringify({
    answered: true,
    answer: 'Tem 22 dias úteis.',
    used: [1],
    confidence: 0.9,
  }),
  tokensUsed: 10,
  provider: 'stub',
  model: 'stub-model',
});

describe('AI Knowledge Assistant (16.10) Integration', () => {
  let app: INestApplication;
  let employeeToken: string;
  let adminToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let authorId: number;
  let publicId: number;
  let restrictedId: number;
  let confidentialId: number;
  let deptId: number;
  let featureWasEnabled = false;

  const ask = (token: string, question: string) =>
    request(app.getHttpServer())
      .post('/ai-hr/knowledge/ask')
      .set('Authorization', `Bearer ${token}`)
      .send({ question });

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
    adminToken = await getToken(app.getHttpServer(), 'admin');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');

    const admin = await prisma.user.findFirst({ where: { email: 'int.admin@innova-test.com' } });
    authorId = admin!.id;
    const dept = await prisma.department.create({
      data: { code: `${TAG}-D`, name: `Departamento ${TAG}` } as never,
    });
    deptId = dept.id;
    const base = {
      authorId,
      status: 'PUBLISHED' as const,
      readingMinutes: 1,
      content: '',
      title: '',
    };
    const pub = await prisma.knowledgeArticle.create({
      data: {
        ...base,
        title: `Política de férias ${TAG}`,
        content: '# Direito a férias\nTodos os colaboradores têm 22 dias úteis de férias por ano.',
        accessLevel: 'PUBLIC',
      },
    });
    const restricted = await prisma.knowledgeArticle.create({
      data: {
        ...base,
        title: `Prémios do departamento ${TAG}`,
        content: 'O prémio de produtividade do departamento é pago em dezembro.',
        accessLevel: 'DEPARTMENT',
        restrictedDepartmentId: deptId,
      },
    });
    const conf = await prisma.knowledgeArticle.create({
      data: {
        ...base,
        title: `Segredo ${TAG}`,
        content: 'Informação confidencial sobre reestruturação orçamental.',
        accessLevel: 'CONFIDENTIAL',
      },
    });
    publicId = pub.id;
    restrictedId = restricted.id;
    confidentialId = conf.id;

    const f = await request(app.getHttpServer())
      .get('/ai-hr/knowledge/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    featureWasEnabled = f.body.enabled;
    await request(app.getHttpServer())
      .patch('/ai-hr/features/KNOWLEDGE')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
    await request(app.getHttpServer())
      .post('/ai-hr/knowledge/reindex')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
  });

  afterAll(async () => {
    const ids = [publicId, restrictedId, confidentialId].filter(Boolean);
    await prisma.aiKnowledgeChunk
      .deleteMany({ where: { sourceType: 'KNOWLEDGE_ARTICLE', sourceId: { in: ids.map(String) } } })
      .catch((): undefined => undefined);
    await prisma.knowledgeArticle
      .deleteMany({ where: { id: { in: ids } } })
      .catch((): undefined => undefined);
    await prisma.knowledgeSearchLog
      .deleteMany({
        where: {
          OR: [
            { query: { contains: 'zzzxqwvk' } },
            { query: { contains: 'produtividade' } },
            { query: { contains: 'férias anuais' } },
          ],
        },
      })
      .catch((): undefined => undefined);
    await prisma.department.deleteMany({ where: { id: deptId } }).catch((): undefined => undefined);
    if (!featureWasEnabled) {
      await request(app.getHttpServer())
        .patch('/ai-hr/features/KNOWLEDGE')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ enabled: false })
        .catch((): undefined => undefined);
    }
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  it('indexa o artigo público e o restrito, nunca o confidencial', async () => {
    const rows = await prisma.aiKnowledgeChunk.findMany({
      where: {
        sourceType: 'KNOWLEDGE_ARTICLE',
        sourceId: { in: [String(publicId), String(restrictedId), String(confidentialId)] },
      },
    });
    const bySource = (id: number) => rows.filter(r => r.sourceId === String(id));
    expect(bySource(publicId).length).toBeGreaterThan(0);
    expect(bySource(restrictedId)[0]?.departmentId).toBe(deptId);
    expect(bySource(confidentialId)).toHaveLength(0);
  });

  it('colaborador recebe resposta com citação do artigo público', async () => {
    const res = await ask(employeeToken, `Quantos dias de férias anuais tenho?`).expect(201);
    expect(res.body.ok).toBe(true);
    expect(res.body.message.answered).toBe(true);
    expect(res.body.message.citations[0].link).toBe(`/knowledge?article=${publicId}`);
  });

  it('colaborador de outro departamento não vê o artigo restrito', async () => {
    stubChat.mockClear();
    const res = await ask(employeeToken, `prémio produtividade pago dezembro`).expect(201);
    expect(res.body.message.answered).toBe(false);
    expect(stubChat).not.toHaveBeenCalled();
  });

  it('Admin vê o artigo restrito (gere os conteúdos)', async () => {
    const res = await ask(adminToken, `prémio produtividade pago dezembro`).expect(201);
    expect(res.body.message.answered).toBe(true);
    expect(res.body.message.citations[0].sourceId).toBe(String(restrictedId));
  });

  it('pergunta sem resposta fica nas lacunas (Admin)', async () => {
    const q = `zzzxqwvk inexistente`;
    await ask(employeeToken, q).expect(201);
    const gaps = await request(app.getHttpServer())
      .get('/ai-hr/knowledge/gaps')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(gaps.body.some((g: { question: string }) => g.question.includes('zzzxqwvk'))).toBe(true);
    await request(app.getHttpServer())
      .get('/ai-hr/knowledge/gaps')
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(403);
  });

  it('arquivar o artigo retira-o das respostas de imediato', async () => {
    await prisma.knowledgeArticle.update({ where: { id: publicId }, data: { status: 'ARCHIVED' } });
    const res = await ask(employeeToken, `Quantos dias de férias anuais tenho?`).expect(201);
    expect(res.body.message.answered).toBe(false);
    const left = await prisma.aiKnowledgeChunk.count({
      where: { sourceType: 'KNOWLEDGE_ARTICLE', sourceId: String(publicId) },
    });
    expect(left).toBe(0);
  });

  it('auditor não usa o assistente', async () => {
    await ask(auditorToken, `Quantos dias de férias anuais tenho?`).expect(403);
  });

  it('colaborador não gere fontes', async () => {
    await request(app.getHttpServer())
      .put('/ai-hr/knowledge/sources')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ sources: { DOCUMENT: true } })
      .expect(403);
  });
});
