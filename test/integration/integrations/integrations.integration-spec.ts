// Módulo 19 — Integrações e Gestão de API contra Postgres real (regra 11: confirma que os modelos e
// campos Prisma existem de facto, o que os mocks de teste unitário não garantem). Cobre: conectores
// (segredos mascarados, teste antes de ativar, um ativo por categoria), sincronização (mapeamentos),
// lote bancário (dupla aprovação, imutabilidade, IBAN mascarado), biometria (token, duplicados,
// marcações sem correspondência), calendário ICS (privacidade e revogação), BI (agregados) e e-mail.
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppModule } from '../../../src/app.module';
import { ibanFromNib } from '../../../src/integrations/lib/iban';
import { getToken, INT_CREDENTIALS } from '../helpers/auth.helper';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INTMOD19';
const PERIOD_A = '2099-01';
const PERIOD_B = '2099-02';
const NIB = '004000008217140410151';
const IBAN = ibanFromNib(NIB) as string;

describe('Integrações e Gestão de API (módulo 19) Integration', () => {
  let app: INestApplication;
  let adminToken: string;
  let rhToken: string;
  let employeeToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let employeeId = 0;
  let adminId = 0;
  let originalIban: string | null = null;
  let tenantId = '';
  let runA = 0;
  let runB = 0;

  const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token: string) =>
    request(app.getHttpServer())
      [method](`/integrations${path}`)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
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
    rhToken = await getToken(app.getHttpServer(), 'rh');
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');
    const employee = await prisma.user.findFirstOrThrow({
      where: { email: INT_CREDENTIALS.employee.email },
    });
    employeeId = employee.id;
    originalIban = employee.iban;
    adminId = (
      await prisma.user.findFirstOrThrow({ where: { email: INT_CREDENTIALS.admin.email } })
    ).id;
    tenantId = (await prisma.tenantConfig.findFirstOrThrow({ select: { id: true } })).id;

    // Folhas aprovadas com um recibo do colaborador (IBAN válido) para o lote bancário.
    await prisma.user.update({ where: { id: employeeId }, data: { iban: IBAN } });
    for (const [period, n] of [
      [PERIOD_A, 1],
      [PERIOD_B, 2],
    ] as const) {
      const run = await prisma.payrollRun.create({
        data: {
          period,
          status: 'APPROVED',
          createdById: adminId,
          employeeCount: 1,
          totalNet: 850 + n,
        },
      });
      if (period === PERIOD_A) runA = run.id;
      else runB = run.id;
      await prisma.payslip.create({
        data: {
          userId: employeeId,
          period,
          runId: run.id,
          grossSalary: 1000,
          totalEarnings: 1000,
          netSalary: 850 + n,
          incomeTax: 100,
          socialSecurity: 30,
          employerInss: 80,
        },
      });
    }
  });

  afterAll(async () => {
    const swallow = (): undefined => undefined;
    // Filhos antes de pais (FK): linhas → lotes; marcações em bruto/mapas → dispositivos.
    await prisma.intPaymentBatch
      .deleteMany({ where: { reference: { startsWith: 'SALARIOS-2099' } } })
      .catch(swallow);
    await prisma.intRawAttendanceEvent
      .deleteMany({ where: { device: { name: { startsWith: TAG } } } })
      .catch(swallow);
    await prisma.intBiometricUserMap
      .deleteMany({ where: { device: { name: { startsWith: TAG } } } })
      .catch(swallow);
    await prisma.intBiometricDevice
      .deleteMany({ where: { name: { startsWith: TAG } } })
      .catch(swallow);
    await prisma.intCalendarFeed.deleteMany({ where: { userId: employeeId } }).catch(swallow);
    await prisma.intEmailSuppression
      .deleteMany({ where: { email: { startsWith: 'int19.' } } })
      .catch(swallow);
    await prisma.intSyncJob
      .deleteMany({ where: { connectorId: { in: await connectorIds() } } })
      .catch(swallow);
    await prisma.intSyncMapping
      .deleteMany({ where: { entity: { startsWith: TAG } } })
      .catch(swallow);
    await prisma.intConnectorInstance
      .deleteMany({ where: { name: { startsWith: TAG } } })
      .catch(swallow);
    await prisma.payslip
      .deleteMany({ where: { period: { in: [PERIOD_A, PERIOD_B] } } })
      .catch(swallow);
    await prisma.payrollRun
      .deleteMany({ where: { period: { in: [PERIOD_A, PERIOD_B] } } })
      .catch(swallow);
    await prisma.user
      .update({ where: { id: employeeId }, data: { iban: originalIban } })
      .catch(swallow);
    await app.close();
    await prisma.$disconnect();
    await pool.end();
  });

  async function connectorIds(): Promise<string[]> {
    const rows = await prisma.intConnectorInstance.findMany({
      where: { name: { startsWith: TAG } },
      select: { id: true },
    });
    return rows.map(r => r.id);
  }

  // ─── Acesso por perfil ───────────────────────────────────────────────────
  describe('RBAC', () => {
    it('o colaborador não vê conectores nem lotes', async () => {
      await api('get', '/connectors/catalog', employeeToken).expect(403);
      await api('get', '/bank/batches', employeeToken).expect(403);
      await api('get', '/dashboard', employeeToken).expect(403);
    });
    it('o auditor lê mas não gere; só ADMIN cria conectores', async () => {
      await api('get', '/connectors/instances', auditorToken).expect(200);
      await api('post', '/connectors/instances', auditorToken)
        .send({ code: 'erp.file', name: `${TAG} x` })
        .expect(403);
      await api('post', '/connectors/instances', rhToken)
        .send({ code: 'erp.file', name: `${TAG} x` })
        .expect(403);
    });
  });

  // ─── 19.4 Conectores ─────────────────────────────────────────────────────
  describe('Conectores', () => {
    let emailId = '';
    let erpId = '';
    let erp2Id = '';

    it('lista o catálogo com conectores futuros marcados como indisponíveis', async () => {
      const res = await api('get', '/connectors/catalog', adminToken).expect(200);
      expect(res.body.find((c: { code: string }) => c.code === 'erp.file').available).toBe(true);
      expect(res.body.find((c: { code: string }) => c.code === 'calendar.google').available).toBe(
        false,
      );
    });

    it('recusa conectores desconhecidos ou indisponíveis', async () => {
      await api('post', '/connectors/instances', adminToken)
        .send({ code: 'nao.existe', name: `${TAG} a` })
        .expect(400);
      await api('post', '/connectors/instances', adminToken)
        .send({ code: 'calendar.google', name: `${TAG} b` })
        .expect(400);
    });

    it('guarda o segredo cifrado e devolve só a máscara', async () => {
      const res = await api('post', '/connectors/instances', adminToken)
        .send({
          code: 'email.resend',
          name: `${TAG} email`,
          config: {
            apiKey: 're_segredo_super_secreto',
            from: 'INNOVA <no-reply@exemplo.ao>',
            dailyLimit: 100,
          },
        })
        .expect(201);
      emailId = res.body.id;
      expect(res.body.secrets).toEqual({ apiKey: '••••••' });
      expect(JSON.stringify(res.body)).not.toContain('re_segredo_super_secreto');
      const row = await prisma.intConnectorInstance.findUniqueOrThrow({ where: { id: emailId } });
      expect(row.secrets).toMatch(/^pii:v1:/);
      expect(JSON.stringify(row.config)).not.toContain('re_segredo');
      const list = await api('get', '/connectors/instances', adminToken).expect(200);
      expect(JSON.stringify(list.body)).not.toContain('re_segredo_super_secreto');
    });

    it('não ativa sem teste e um segredo vazio mantém o valor guardado', async () => {
      await api('post', `/connectors/instances/${emailId}/activate`, adminToken).expect(400);
      const upd = await api('patch', `/connectors/instances/${emailId}`, adminToken)
        .send({
          name: `${TAG} email 2`,
          config: { apiKey: '', from: 'INNOVA <no-reply@exemplo.ao>' },
        })
        .expect(200);
      expect(upd.body.secrets).toEqual({ apiKey: '••••••' });
      const row = await prisma.intConnectorInstance.findUniqueOrThrow({ where: { id: emailId } });
      expect(row.secrets).toMatch(/^pii:v1:/);
    });

    it('conector de ficheiro testa, ativa e só permite um ativo por categoria', async () => {
      const a = await api('post', '/connectors/instances', adminToken)
        .send({ code: 'erp.file', name: `${TAG} erp`, config: { delimiter: ';' } })
        .expect(201);
      erpId = a.body.id;
      const t = await api('post', `/connectors/instances/${erpId}/test`, adminToken).expect(200);
      expect(t.body.ok).toBe(true);
      await api('post', `/connectors/instances/${erpId}/activate`, adminToken).expect(200);

      const b = await api('post', '/connectors/instances', adminToken)
        .send({ code: 'erp.file', name: `${TAG} erp2` })
        .expect(201);
      erp2Id = b.body.id;
      await api('post', `/connectors/instances/${erp2Id}/test`, adminToken).expect(200);
      await api('post', `/connectors/instances/${erp2Id}/activate`, adminToken).expect(409);
    });

    it('conector de rede recusa destinos internos (SSRF) no teste', async () => {
      const c = await api('post', '/connectors/instances', adminToken)
        .send({
          code: 'erp.api',
          name: `${TAG} api`,
          config: { baseUrl: 'https://127.0.0.1/x', token: 'tok' },
        })
        .expect(201);
      const t = await api('post', `/connectors/instances/${c.body.id}/test`, adminToken).expect(
        200,
      );
      expect(t.body.ok).toBe(false);
      expect(t.body.message).toMatch(/recusado|interno/i);
    });

    it('não elimina um conector ativo', async () => {
      await api('delete', `/connectors/instances/${erpId}`, adminToken).expect(409);
      await api('post', `/connectors/instances/${erpId}/deactivate`, adminToken).expect(200);
      await api('delete', `/connectors/instances/${erp2Id}`, adminToken).expect(200);
    });
  });

  // ─── 19.12 Sincronização ─────────────────────────────────────────────────
  describe('Sincronização', () => {
    it('guarda, atualiza (sem duplicar) e remove um mapeamento', async () => {
      const connector = await prisma.intConnectorInstance.findFirstOrThrow({
        where: { name: `${TAG} erp` },
      });
      const body = {
        connectorId: connector.id,
        entity: `${TAG}_ENT`,
        internalId: '7',
        externalId: 'EXT-1',
      };
      const a = await api('put', '/sync/mappings', rhToken).send(body).expect(200);
      const b = await api('put', '/sync/mappings', rhToken)
        .send({ ...body, externalId: 'EXT-2' })
        .expect(200);
      expect(b.body.id).toBe(a.body.id);
      expect(b.body.externalId).toBe('EXT-2');
      const list = await api(
        'get',
        `/sync/mappings?connectorId=${connector.id}&entity=${TAG}_ENT`,
        adminToken,
      ).expect(200);
      expect(list.body.data).toHaveLength(1);
      await api('delete', `/sync/mappings/${a.body.id}`, rhToken).expect(200);
    });

    it('lista execuções no formato paginado e recusa criar para conector inativo', async () => {
      const res = await api('get', '/sync/jobs', adminToken).expect(200);
      expect(res.body.meta).toEqual(expect.objectContaining({ page: 1 }));
      const connector = await prisma.intConnectorInstance.findFirstOrThrow({
        where: { name: `${TAG} erp` },
      });
      await api('post', '/sync/jobs', adminToken)
        .send({ connectorId: connector.id, direction: 'PUSH', entity: 'POSTINGS' })
        .expect(400);
    });
  });

  // ─── 19.6 Bancária ───────────────────────────────────────────────────────
  describe('Pagamentos (lote bancário)', () => {
    let bankId = '';
    let batchId = '';
    let batch2Id = '';

    it('exige conector bancário ativo antes de criar lotes', async () => {
      await api('post', '/bank/batches', rhToken).send({ payrollRunId: runA }).expect(400);
    });

    it('valida o IBAN da conta ordenante e ativa o conector bancário', async () => {
      const bad = await api('post', '/connectors/instances', adminToken)
        .send({
          code: 'bank.file',
          name: `${TAG} banco mau`,
          config: { bankName: 'BAI', debitIban: 'AO00123' },
        })
        .expect(201);
      const t = await api('post', `/connectors/instances/${bad.body.id}/test`, adminToken).expect(
        200,
      );
      expect(t.body.ok).toBe(false);
      const ok = await api('post', '/connectors/instances', adminToken)
        .send({
          code: 'bank.file',
          name: `${TAG} banco`,
          config: { bankName: 'BAI', debitIban: IBAN, delimiter: ';' },
        })
        .expect(201);
      bankId = ok.body.id;
      await api('post', `/connectors/instances/${bankId}/test`, adminToken).expect(200);
      await api('post', `/connectors/instances/${bankId}/activate`, adminToken).expect(200);
    });

    it('RH prepara o lote; o IBAN nunca sai completo e o total bate certo', async () => {
      const res = await api('post', '/bank/batches', rhToken)
        .send({ payrollRunId: runA })
        .expect(201);
      batchId = res.body.id;
      expect(res.body.status).toBe('DRAFT');
      expect(res.body.totalAmount).toBe('851.00');
      const detail = await api('get', `/bank/batches/${batchId}`, rhToken).expect(200);
      expect(detail.body.lines).toHaveLength(1);
      expect(detail.body.lines[0].iban).not.toContain(IBAN.slice(4, 14));
      expect(JSON.stringify(detail.body)).not.toContain(IBAN);
      const row = await prisma.intPaymentBatchLine.findFirstOrThrow({ where: { batchId } });
      expect(row.ibanEnc).toMatch(/^pii:v1:/);
    });

    it('não permite um segundo lote ativo para a mesma folha', async () => {
      await api('post', '/bank/batches', rhToken).send({ payrollRunId: runA }).expect(409);
    });

    it('só ADMIN aprova; o ficheiro só existe depois de aprovado e é imutável', async () => {
      await api('post', `/bank/batches/${batchId}/approve`, rhToken).expect(403);
      await api('post', `/bank/batches/${batchId}/generate-file`, adminToken).expect(409);
      await api('post', `/bank/batches/${batchId}/approve`, adminToken).expect(200);
      await api('post', `/bank/batches/${batchId}/approve`, adminToken).expect(409);
      await api('delete', `/bank/batches/${batchId}`, rhToken).expect(409);
      const f1 = await api('post', `/bank/batches/${batchId}/generate-file`, adminToken).expect(
        200,
      );
      const f2 = await api('post', `/bank/batches/${batchId}/generate-file`, adminToken).expect(
        200,
      );
      expect(f1.body.content).toContain(IBAN);
      expect(f2.body.hash).toBe(f1.body.hash);
      const stored = await prisma.intPaymentBatch.findUniqueOrThrow({ where: { id: batchId } });
      expect(stored.fileContentEnc).toMatch(/^pii:v1:/);
    });

    it('o envio é idempotente e o retorno do banco fecha o lote', async () => {
      await api('post', `/bank/batches/${batchId}/send`, adminToken).expect(200);
      const again = await api('post', `/bank/batches/${batchId}/send`, adminToken).expect(200);
      expect(again.body.status).toBe('SENT');
      const lineId = (await prisma.intPaymentBatchLine.findFirstOrThrow({ where: { batchId } })).id;
      const ret = await api('post', `/bank/batches/${batchId}/import-return`, adminToken)
        .send({ content: `referencia;estado;motivo\n${lineId};PAGO;\nINEXISTENTE;PAGO;` })
        .expect(200);
      expect(ret.body.status).toBe('CONFIRMED');
      expect(ret.body.paid).toBe(1);
      expect(ret.body.errors).toHaveLength(1);
    });

    it('dupla aprovação: quem preparou não aprova, mesmo sendo ADMIN', async () => {
      const res = await api('post', '/bank/batches', adminToken)
        .send({ payrollRunId: runB })
        .expect(201);
      batch2Id = res.body.id;
      const r = await api('post', `/bank/batches/${batch2Id}/approve`, adminToken).expect(403);
      expect(JSON.stringify(r.body)).toMatch(/Dupla aprovação/);
      await api('delete', `/bank/batches/${batch2Id}`, adminToken).expect(200);
    });

    it('registo de auditoria das ações sensíveis, sem o IBAN', async () => {
      const all = await prisma.auditLog.findMany({
        where: { entity: 'IntPaymentBatch' },
        select: { action: true, metadata: true },
      });
      const logs = all.filter(l => String(l.metadata).includes(batchId));
      const actions = logs.map(l => l.action);
      expect(actions).toEqual(
        expect.arrayContaining([
          'PAYMENT_BATCH_CREATED',
          'PAYMENT_BATCH_APPROVED',
          'PAYMENT_BATCH_SENT',
        ]),
      );
      expect(JSON.stringify(logs)).not.toContain(IBAN);
    });
  });

  // ─── 19.5 Financeira ─────────────────────────────────────────────────────
  describe('Lançamentos contabilísticos', () => {
    it('não está pronto sem mapeamento e fica equilibrado quando mapeado', async () => {
      const connector = await prisma.intConnectorInstance.findFirstOrThrow({
        where: { name: `${TAG} erp` },
      });
      await api('post', `/connectors/instances/${connector.id}/activate`, adminToken).expect(200);
      const before = await api(
        'get',
        `/finance/postings?payrollRunId=${runA}&connectorId=${connector.id}`,
        rhToken,
      ).expect(200);
      expect(before.body.balanced).toBe(true);
      expect(before.body.ready).toBe(false);
      expect(before.body.missingMappings.length).toBeGreaterThan(0);
      await api(
        'get',
        `/finance/postings/export?payrollRunId=${runA}&connectorId=${connector.id}`,
        rhToken,
      ).expect(400);

      const keys = [
        'SALARY_EXPENSE',
        'EMPLOYER_INSS_EXPENSE',
        'NET_PAYABLE',
        'IRT_PAYABLE',
        'INSS_PAYABLE',
        'OTHER_DEDUCTIONS',
      ];
      for (const k of keys) {
        await prisma.intSyncMapping.upsert({
          where: {
            connectorId_entity_internalId: {
              connectorId: connector.id,
              entity: 'PAYSLIP_ACCOUNT',
              internalId: k,
            },
          },
          create: {
            tenantId,
            connectorId: connector.id,
            entity: 'PAYSLIP_ACCOUNT',
            internalId: k,
            externalId: `62${k.length}`,
          },
          update: {},
        });
      }
      const dept = await prisma.user.findUniqueOrThrow({
        where: { id: employeeId },
        select: { departmentId: true },
      });
      if (dept.departmentId) {
        await prisma.intSyncMapping.upsert({
          where: {
            connectorId_entity_internalId: {
              connectorId: connector.id,
              entity: 'DEPARTMENT_COST_CENTER',
              internalId: String(dept.departmentId),
            },
          },
          create: {
            tenantId,
            connectorId: connector.id,
            entity: 'DEPARTMENT_COST_CENTER',
            internalId: String(dept.departmentId),
            externalId: 'CC-1',
          },
          update: {},
        });
      }
      const after = await api(
        'get',
        `/finance/postings?payrollRunId=${runA}&connectorId=${connector.id}`,
        rhToken,
      ).expect(200);
      expect(after.body.totalDebit).toBe(after.body.totalCredit);
      if (after.body.missingMappings.length === 0) {
        const file = await api(
          'get',
          `/finance/postings/export?payrollRunId=${runA}&connectorId=${connector.id}`,
          rhToken,
        ).expect(200);
        expect(file.body.content).toContain('periodo');
        const sent = await api('post', '/finance/postings/send', rhToken)
          .send({ payrollRunId: runA, connectorId: connector.id })
          .expect(200);
        expect(sent.body.status).toBe('COMPLETED');
        // Reenviar a mesma folha não duplica o lançamento.
        await api('post', '/finance/postings/send', rhToken)
          .send({ payrollRunId: runA, connectorId: connector.id })
          .expect(409);
      }
      await prisma.intSyncMapping.deleteMany({ where: { connectorId: connector.id } });
    });
  });

  // ─── 19.11 Biometria ─────────────────────────────────────────────────────
  describe('Relógios de ponto', () => {
    let deviceId = '';
    let token = '';
    const ingest = (t: string | undefined, events: unknown[]) => {
      const r = request(app.getHttpServer()).post('/integrations/biometric/ingest');
      if (t) r.set('X-Device-Token', t);
      return r.send({ events });
    };

    it('regista o relógio e mostra o token uma única vez', async () => {
      const res = await api('post', '/biometric/devices', rhToken)
        .send({ name: `${TAG} relógio`, brand: 'ZKTECO', serialNumber: `${TAG}-SN-1` })
        .expect(201);
      deviceId = res.body.id;
      token = res.body.token;
      expect(token).toMatch(/^ibt_/);
      const list = await api('get', '/biometric/devices', rhToken).expect(200);
      expect(JSON.stringify(list.body)).not.toContain(token);
      await api('post', '/biometric/devices', rhToken)
        .send({ name: `${TAG} outro`, brand: 'ZKTECO', serialNumber: `${TAG}-SN-1` })
        .expect(409);
    });

    it('recusa pedidos sem token, com token errado ou com datas absurdas', async () => {
      await ingest(undefined, [{ userId: '1', timestamp: new Date().toISOString() }]).expect(401);
      await ingest('ibt_errado', [{ userId: '1', timestamp: new Date().toISOString() }]).expect(
        401,
      );
      const r = await ingest(token, [{ userId: '1', timestamp: '2001-01-01T00:00:00Z' }]).expect(
        200,
      );
      expect(r.body.rejected).toBe(1);
      expect(r.body.stored).toBe(0);
    });

    it('guarda a marcação em bruto, deduplica reenvios e fica sem correspondência', async () => {
      const ts = new Date(Date.now() - 3600_000).toISOString();
      const a = await ingest(token, [{ userId: '9001', timestamp: ts, type: 'IN' }]).expect(200);
      expect(a.body.stored).toBe(1);
      const b = await ingest(token, [{ userId: '9001', timestamp: ts, type: 'IN' }]).expect(200);
      expect(b.body.stored).toBe(0);
      expect(b.body.duplicates).toBe(1);
      const un = await api('get', `/biometric/unmatched?deviceId=${deviceId}`, rhToken).expect(200);
      expect(un.body).toEqual([expect.objectContaining({ deviceUserId: '9001', events: 1 })]);
    });

    it('depois de mapear, a marcação sai da lista de pendentes e o relógio fica online', async () => {
      await api('put', '/biometric/user-map', rhToken)
        .send({ deviceId, deviceUserId: '9001', userId: employeeId })
        .expect(200);
      // Outro colaborador não pode ficar com o mesmo ID do relógio.
      await api('put', '/biometric/user-map', rhToken)
        .send({ deviceId, deviceUserId: '9001', userId: adminId })
        .expect(409);
      const un = await api('get', `/biometric/unmatched?deviceId=${deviceId}`, rhToken).expect(200);
      expect(un.body).toEqual([]);
      const devs = await api('get', '/biometric/devices', rhToken).expect(200);
      expect(devs.body.find((d: { id: string }) => d.id === deviceId).status).toBe('ONLINE');
    });

    it('o token novo invalida o antigo e o relógio com marcações não se elimina', async () => {
      const rot = await api('post', `/biometric/devices/${deviceId}/rotate-token`, rhToken).expect(
        200,
      );
      await ingest(token, [{ userId: '9001', timestamp: new Date().toISOString() }]).expect(401);
      await ingest(rot.body.token, [
        { userId: '9001', timestamp: new Date().toISOString() },
      ]).expect(200);
      await api('delete', `/biometric/devices/${deviceId}`, rhToken).expect(409);
    });
  });

  // ─── 19.8 Calendário ─────────────────────────────────────────────────────
  describe('Calendário (ICS)', () => {
    it('o colaborador cria o seu feed; o URL só mostra o token uma vez e é revogável', async () => {
      const res = await request(app.getHttpServer())
        .post('/integrations/calendar/feeds')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ scope: 'MINE' })
        .expect(201);
      expect(res.body.path).toMatch(/^\/integrations\/calendar\/ics\/ics_/);
      const ics = await request(app.getHttpServer()).get(res.body.path).expect(200);
      expect(ics.headers['content-type']).toMatch(/text\/calendar/);
      expect(ics.text).toContain('BEGIN:VCALENDAR');
      const list = await request(app.getHttpServer())
        .get('/integrations/calendar/feeds')
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(200);
      expect(JSON.stringify(list.body)).not.toContain('ics_');
      await request(app.getHttpServer())
        .delete(`/integrations/calendar/feeds/${res.body.id}`)
        .set('Authorization', `Bearer ${employeeToken}`)
        .expect(200);
      await request(app.getHttpServer()).get(res.body.path).expect(404);
    });

    it('o calendário da empresa não está disponível ao colaborador', async () => {
      await request(app.getHttpServer())
        .post('/integrations/calendar/feeds')
        .set('Authorization', `Bearer ${employeeToken}`)
        .send({ scope: 'COMPANY' })
        .expect(403);
    });

    it('token desconhecido devolve 404', async () => {
      await request(app.getHttpServer())
        .get('/integrations/calendar/ics/ics_inexistente')
        .expect(404);
    });
  });

  // ─── 19.10 BI ────────────────────────────────────────────────────────────
  describe('BI', () => {
    it('só expõe datasets agregados e esconde os financeiros a quem não é de gestão', async () => {
      const admin = await api('get', '/bi/datasets', adminToken).expect(200);
      expect(admin.body.map((d: { code: string }) => d.code)).toEqual(
        expect.arrayContaining([
          'headcount',
          'training_completion',
          'attendance_monthly',
          'payroll_cost_monthly',
        ]),
      );
      const auditor = await api('get', '/bi/datasets', auditorToken).expect(200);
      expect(auditor.body.map((d: { code: string }) => d.code)).not.toContain(
        'payroll_cost_monthly',
      );
      await api('get', '/bi/datasets/payroll_cost_monthly', auditorToken).expect(404);
    });

    it('lê cada dataset em JSON e CSV, sem linhas por pessoa', async () => {
      for (const code of ['headcount', 'training_completion', 'attendance_monthly']) {
        const res = await api('get', `/bi/datasets/${code}`, adminToken).expect(200);
        expect(Array.isArray(res.body.rows)).toBe(true);
        for (const row of res.body.rows) {
          expect(Object.keys(row)).not.toEqual(expect.arrayContaining(['email']));
          expect(Object.keys(row)).not.toEqual(expect.arrayContaining(['fullName']));
        }
      }
      const pay = await api(
        'get',
        `/bi/datasets/payroll_cost_monthly?from=2099-01&to=2099-12`,
        adminToken,
      ).expect(200);
      expect(pay.body.rows.map((r: { period: string }) => r.period)).toEqual([PERIOD_A, PERIOD_B]);
      const csv = await api('get', '/bi/datasets/headcount?format=csv', adminToken).expect(200);
      expect(csv.body.kind).toBe('csv');
      expect(csv.body.content).toContain('Departamento');
      await api(
        'get',
        '/bi/datasets/payroll_cost_monthly?from=2099-12&to=2099-01',
        adminToken,
      ).expect(400);
    });
  });

  // ─── 19.7 E-mail e 19.1 API ──────────────────────────────────────────────
  describe('E-mail, API e painel', () => {
    it('gere a lista de supressão', async () => {
      const a = await api('post', '/email/suppressions', adminToken)
        .send({ email: 'int19.spam@exemplo.ao' })
        .expect(201);
      const b = await api('post', '/email/suppressions', adminToken)
        .send({ email: 'INT19.SPAM@exemplo.ao' })
        .expect(201);
      expect(b.body.id).toBe(a.body.id); // normalizado em minúsculas, sem duplicar
      await api('delete', `/email/suppressions/${a.body.id}`, adminToken).expect(200);
    });

    it('o resumo de e-mail funciona sem conector (mantém o envio atual)', async () => {
      const res = await api('get', '/email/summary', rhToken).expect(200);
      expect(res.body).toEqual(
        expect.objectContaining({ sentToday: expect.any(Number), suppressed: expect.any(Number) }),
      );
    });

    it('API Management: resumo, uso e documentação', async () => {
      const ov = await api('get', '/api/overview', rhToken).expect(200);
      expect(ov.body).toEqual(
        expect.objectContaining({ activeKeys: expect.any(Number), callsToday: expect.any(Number) }),
      );
      const usage = await api('get', '/api/usage?days=7', adminToken).expect(200);
      expect(Array.isArray(usage.body.perDay)).toBe(true);
      const docs = await api('get', '/api/docs', adminToken).expect(200);
      expect(docs.body.signatureHeader).toBe('X-Innova-Signature');
      await api('post', '/api/deliveries/nao-existe/resend', adminToken).expect(404);
    });

    it('o painel só mostra pagamentos a quem os pode ver', async () => {
      const rh = await api('get', '/dashboard', rhToken).expect(200);
      expect(rh.body.paymentsPendingSend).not.toBeNull();
      const aud = await api('get', '/dashboard', auditorToken).expect(200);
      expect(aud.body.paymentsPendingSend).toBeNull();
    });
  });
});
