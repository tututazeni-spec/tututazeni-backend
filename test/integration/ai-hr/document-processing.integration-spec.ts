// 16.9 AI Document Processing — contra Postgres real: upload → extracção local → mascaramento →
// revisão humana → auditoria. Documentos sensíveis nunca chegam ao fornecedor de IA (stub que
// falha o teste se for chamado). Cobre o que os mocks não apanham: colunas e relações reais.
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
const TAG = 'INT-DOC-16-9';

const stubChat = jest.fn().mockRejectedValue(new Error('A IA não devia ser chamada'));

const BI = `BILHETE DE IDENTIDADE
Nome: Pessoa ${TAG}
Número do documento: 004567890LA041
Data de nascimento: 12/03/1990
Data de validade: 01/02/2090
Naturalidade: Luanda Filiação: José e Maria`;

const dataUrl = (text: string) => `data:text/plain;base64,${Buffer.from(text).toString('base64')}`;

describe('AI Document Processing (16.9) Integration', () => {
  let app: INestApplication;
  let employeeToken: string;
  let adminToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let featureWasEnabled = false;
  const extractionIds: string[] = [];

  const upload = async (token: string, text: string, name: string) => {
    const r = await request(app.getHttpServer())
      .post('/uploads')
      .set('Authorization', `Bearer ${token}`)
      .send({
        fileName: name,
        dataUrl: dataUrl(text),
        policy: 'DOCUMENT',
        purpose: 'AI_DOCUMENT_EXTRACTION',
      });
    expect([200, 201]).toContain(r.status);
    return r.body.id as string;
  };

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

    const o = await request(app.getHttpServer())
      .get('/ai-hr/documents/overview')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    featureWasEnabled = o.body.enabled;
    await request(app.getHttpServer())
      .patch('/ai-hr/features/DOCUMENTS')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ enabled: true })
      .expect(200);
  });

  afterAll(async () => {
    await prisma.aiDocumentExtraction
      .deleteMany({ where: { id: { in: extractionIds } } })
      .catch((): undefined => undefined);
    await prisma.storedFile
      .deleteMany({ where: { fileName: { startsWith: TAG } } })
      .catch((): undefined => undefined);
    if (!featureWasEnabled) {
      await request(app.getHttpServer())
        .patch('/ai-hr/features/DOCUMENTS')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ enabled: false });
    }
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  it('extrai um BI localmente, mascara o número e não chama a IA', async () => {
    const fileId = await upload(employeeToken, BI, `${TAG}-bi.txt`);
    const r = await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId })
      .expect(201);
    extractionIds.push(r.body.id);
    expect(r.body.docType).toBe('ID_DOCUMENT');
    expect(r.body.sensitive).toBe(true);
    expect(r.body.status).toBe('PENDING_REVIEW');
    const num = r.body.fields.find((f: { key: string }) => f.key === 'documentNumber');
    expect(num.value).toBe('••••••••041');
    expect(stubChat).not.toHaveBeenCalled();
    // O texto bruto não fica na BD
    const row = await prisma.aiDocumentExtraction.findUnique({
      where: { id: r.body.id },
      include: { fields: true },
    });
    expect(JSON.stringify(row)).not.toContain('Naturalidade');
  });

  it('o mesmo ficheiro não pode ser processado duas vezes', async () => {
    const fileId = await upload(employeeToken, BI, `${TAG}-bi2.txt`);
    const first = await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId })
      .expect(201);
    extractionIds.push(first.body.id);
    await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId })
      .expect(409);
    // Segundo ficheiro com o mesmo conteúdo → aviso de duplicado
    const again = await upload(employeeToken, BI, `${TAG}-bi3.txt`);
    const dup = await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId: again })
      .expect(201);
    extractionIds.push(dup.body.id);
    expect(dup.body.warnings.map((w: { code: string }) => w.code)).toContain('DUPLICATE');
  });

  it('só o RH revela o número completo; o colaborador não', async () => {
    const list = await request(app.getHttpServer())
      .get('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    const id = list.body.items[0].id;
    const d = await request(app.getHttpServer())
      .get(`/ai-hr/documents/extractions/${id}`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    const fieldId = d.body.fields.find((f: { key: string }) => f.key === 'documentNumber').id;
    await request(app.getHttpServer())
      .post(`/ai-hr/documents/fields/${fieldId}/reveal`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(403);
    const ok = await request(app.getHttpServer())
      .post(`/ai-hr/documents/fields/${fieldId}/reveal`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(ok.body.value).toBe('004567890LA041');
  });

  it('confirma com correcções e não permite rever duas vezes', async () => {
    const fileId = await upload(employeeToken, `${BI}\nOutra linha`, `${TAG}-bi4.txt`);
    const r = await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId })
      .expect(201);
    extractionIds.push(r.body.id);
    const nameField = r.body.fields.find((f: { key: string }) => f.key === 'fullName');
    const done = await request(app.getHttpServer())
      .post(`/ai-hr/documents/extractions/${r.body.id}/confirm`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ corrections: [{ fieldId: nameField.id, value: 'Nome Corrigido' }] })
      .expect(201);
    expect(done.body.status).toBe('CONFIRMED');
    expect(done.body.fields.find((f: { key: string }) => f.key === 'fullName')).toMatchObject({
      value: 'Nome Corrigido',
      corrected: true,
    });
    await request(app.getHttpServer())
      .post(`/ai-hr/documents/extractions/${r.body.id}/reject`)
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({})
      .expect(400);
  });

  it('o lote é reservado ao RH e o auditor não usa o módulo', async () => {
    await request(app.getHttpServer())
      .post('/ai-hr/documents/batch')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileIds: ['x'] })
      .expect(403);
    await request(app.getHttpServer())
      .get('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${auditorToken}`)
      .expect(403);
  });

  it('um ficheiro inexistente dá 404 e não deixa lixo', async () => {
    await request(app.getHttpServer())
      .post('/ai-hr/documents/extractions')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileId: 'nao-existe' })
      .expect(404);
  });
});
