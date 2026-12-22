// Módulo 20 — Administração da Plataforma contra Postgres real (regra 11: confirma que os modelos e
// campos Prisma existem de facto, o que os mocks de teste unitário não garantem). Cobre, por aba:
// empresas, unidades, localizações, configurações globais/por módulo, formulários, campos
// personalizados, modelos, importação/exportação, versões/flags e monitorização — mais as
// barreiras por perfil (Super Admin vs admin da empresa vs colaborador).
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppModule } from '../../../src/app.module';
import { getToken, INT_CREDENTIALS } from '../helpers/auth.helper';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INTADM20';

describe('Administração da Plataforma (módulo 20) Integration', () => {
  let app: INestApplication;
  let adminToken: string;
  let rhToken: string;
  let employeeToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let employeeId = 0;

  const created = {
    tenants: [] as string[],
    units: [] as string[],
    facilities: [] as string[],
    forms: [] as string[],
    fields: [] as string[],
    templates: [] as string[],
    releases: [] as string[],
    flags: [] as string[],
    departments: [] as string[],
  };
  const createdAssessments: Array<string | number> = [];

  const api = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', path: string, token: string) =>
    request(app.getHttpServer())
      [method](`/administration${path}`)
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
    // O ADMIN de teste assume o papel de Super Admin (índice único parcial: no máximo um).
    await prisma.user.updateMany({
      where: { email: INT_CREDENTIALS.admin.email },
      data: { isSuperAdmin: true },
    });
    adminToken = await getToken(app.getHttpServer(), 'admin');
    rhToken = await getToken(app.getHttpServer(), 'rh');
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    employeeId = (
      await prisma.user.findFirstOrThrow({ where: { email: INT_CREDENTIALS.employee.email } })
    ).id;
  });

  afterAll(async () => {
    const swallow = (): undefined => undefined;
    await prisma.user
      .updateMany({ where: { email: INT_CREDENTIALS.admin.email }, data: { isSuperAdmin: false } })
      .catch(swallow);
    // Filhos antes de pais (FK RESTRICT): valores → definições; submissões → formulários.
    await prisma.admCustomFieldValue
      .deleteMany({ where: { entityId: String(employeeId) } })
      .catch(swallow);
    await prisma.admCustomFieldDefinition
      .deleteMany({ where: { key: { startsWith: 'int_adm' } } })
      .catch(swallow);
    await prisma.admFormSubmission
      .deleteMany({ where: { form: { name: { startsWith: TAG } } } })
      .catch(swallow);
    await prisma.admFormDefinition
      .deleteMany({ where: { name: { startsWith: TAG } } })
      .catch(swallow);
    await prisma.admDocTemplate
      .deleteMany({ where: { code: { startsWith: 'INTADM' } } })
      .catch(swallow);
    await prisma.admFacility.deleteMany({ where: { name: { startsWith: TAG } } }).catch(swallow);
    await prisma.admDataTransferJob
      .deleteMany({
        where: { createdById: { not: null }, entity: { in: ['DEPARTMENTS', 'UNITS'] } },
      })
      .catch(swallow);
    await prisma.department.deleteMany({ where: { code: { startsWith: TAG } } }).catch(swallow);
    await prisma.unit.deleteMany({ where: { code: { startsWith: TAG } } }).catch(swallow);
    await prisma.admFeatureFlag
      .deleteMany({ where: { key: { startsWith: 'int.adm' } } })
      .catch(swallow);
    await prisma.admRelease
      .deleteMany({ where: { version: { in: ['98.0.0', '98.1.0'] } } })
      .catch(swallow);
    await prisma.admModuleSetting
      .deleteMany({
        where: {
          OR: [
            { module: 'LEAVE', key: 'annualDays' },
            { module: 'COURSE', key: 'minPassScore' },
          ],
        },
      })
      .catch(swallow);
    await prisma.assessment.deleteMany({ where: { title: { startsWith: TAG } } }).catch(swallow);
    await prisma.admPlatformSetting
      .deleteMany({ where: { key: 'auth.sessionMinutes' } })
      .catch(swallow);
    await prisma.tenantConfig
      .deleteMany({ where: { tenantCode: { startsWith: TAG } } })
      .catch(swallow);
    await app.close();
    await prisma.$disconnect();
    await pool.end();
  });

  // ── Painel e permissões ────────────────────────────────────────────────
  it('painel: ADMIN e RH veem agregados; colaborador não tem acesso', async () => {
    const r = await api('get', '/dashboard', adminToken).expect(200);
    expect(r.body.superAdmin).toBe(true);
    expect(r.body.stats.departments).toBeGreaterThanOrEqual(0);
    await api('get', '/dashboard', rhToken).expect(200);
    await api('get', '/dashboard', employeeToken).expect(403);
  });

  // ── 20.1 Empresas ──────────────────────────────────────────────────────
  it('empresas: Super Admin cria e suspende; RH só vê a sua e não cria', async () => {
    const own = await api('get', '/companies', rhToken).expect(200);
    expect(own.body.meta.superAdmin).toBe(false);
    expect(own.body.data).toHaveLength(1);
    await api('post', '/companies', rhToken)
      .send({ tenantCode: `${TAG}_X`, tenantName: 'Nope' })
      .expect(403);

    const c = await api('post', '/companies', adminToken)
      .send({ tenantCode: `${TAG}_CO`, tenantName: `${TAG} Empresa`, nif: '5000000099' })
      .expect(201);
    created.tenants.push(c.body.id);
    await api('post', '/companies', adminToken)
      .send({ tenantCode: `${TAG}_CO`, tenantName: 'Duplicada' })
      .expect(409);

    const s = await api('post', `/companies/${c.body.id}/status`, adminToken)
      .send({ status: 'SUSPENDED', reason: 'Teste de integração' })
      .expect(201);
    expect(s.body.accountStatus).toBe('SUSPENDED');
    expect(s.body.isActive).toBe(false);

    // A empresa onde se trabalha nunca se suspende.
    const mine = own.body.data[0];
    await api('post', `/companies/${mine.id}/status`, adminToken)
      .send({ status: 'SUSPENDED', reason: 'x' })
      .expect(400);
    // RH não edita outra empresa.
    await api('patch', `/companies/${c.body.id}`, rhToken).send({ sector: 'x' }).expect(403);
  });

  // ── 20.3 Unidades ──────────────────────────────────────────────────────
  it('unidades: hierarquia sem ciclos, uma só sede, desativar com destino', async () => {
    const parent = await api('post', '/org-units', adminToken)
      .send({ name: `${TAG} Pai`, code: `${TAG}-P`, type: 'BRANCH' })
      .expect(201);
    const child = await api('post', '/org-units', adminToken)
      .send({ name: `${TAG} Filho`, code: `${TAG}-C`, type: 'BRANCH', parentId: parent.body.id })
      .expect(201);
    await api('post', '/org-units', adminToken)
      .send({ name: 'dup', code: `${TAG}-P`, type: 'BRANCH' })
      .expect(409);
    // O pai passar a filho do filho cria um ciclo.
    await api('patch', `/org-units/${parent.body.id}`, adminToken)
      .send({ parentId: child.body.id })
      .expect(400);
    const tree = await api('get', '/org-units/tree', adminToken).expect(200);
    const node = tree.body.data.find((n: { id: number }) => n.id === parent.body.id);
    expect(node.children.map((c: { id: number }) => c.id)).toContain(child.body.id);

    // Só pode haver uma sede: cria uma (se ainda não existir) e a seguinte falha.
    const hqExists = await prisma.unit.count({ where: { type: 'HEADQUARTERS', isActive: true } });
    if (!hqExists) {
      await api('post', '/org-units', adminToken)
        .send({ name: `${TAG} Sede`, code: `${TAG}-HQ`, type: 'HEADQUARTERS' })
        .expect(201);
    }
    await api('post', '/org-units', adminToken)
      .send({ name: `${TAG} Sede 2`, code: `${TAG}-HQ2`, type: 'HEADQUARTERS' })
      .expect(409);

    // Pai com filho ativo não se desativa; o filho sim.
    await api('post', `/org-units/${parent.body.id}/deactivate`, adminToken).send({}).expect(409);
    await api('post', `/org-units/${child.body.id}/deactivate`, adminToken).send({}).expect(201);
    await api('post', '/org-units', employeeToken)
      .send({ name: 'x', code: 'XX', type: 'BRANCH' })
      .expect(403);
  });

  // ── 20.4 Localizações ──────────────────────────────────────────────────
  it('localizações: catálogo semeado (Angola com 21 províncias) e instalações', async () => {
    const countries = await api('get', '/locations/countries', employeeToken).expect(200);
    const ao = countries.body.find((c: { code: string }) => c.code === 'AO');
    expect(ao.bloc).toContain('SADC');
    const provinces = await api(
      'get',
      `/locations/countries/${ao.id}/provinces`,
      employeeToken,
    ).expect(200);
    expect(provinces.body).toHaveLength(21);
    const luanda = provinces.body.find((p: { name: string }) => p.name === 'Luanda');
    const cities = await api(
      'get',
      `/locations/provinces/${luanda.id}/cities`,
      employeeToken,
    ).expect(200);
    expect(cities.body[0].name).toBe('Luanda');

    // Só o Super Admin acrescenta ao catálogo.
    await api('post', '/locations/provinces', rhToken)
      .send({ countryId: ao.id, name: 'X' })
      .expect(403);
    await api('post', '/locations/provinces', adminToken)
      .send({ countryId: ao.id, name: 'Luanda' })
      .expect(409);

    const f = await api('post', '/locations/facilities', rhToken)
      .send({
        name: `${TAG} Escritório`,
        type: 'OFFICE',
        cityId: cities.body[0].id,
        capacity: 50,
        latitude: -8.83,
        longitude: 13.23,
      })
      .expect(201);
    created.facilities.push(f.body.id);
    await api('post', '/locations/facilities', rhToken)
      .send({ name: `${TAG} Escritório`, type: 'OFFICE' })
      .expect(409);
    await api('post', '/locations/facilities', rhToken)
      .send({ name: `${TAG} Mau`, type: 'OFFICE', cityId: 'nao-existe' })
      .expect(404);
    const list = await api('get', '/locations/facilities', rhToken).expect(200);
    const row = list.body.data.find((x: { id: string }) => x.id === f.body.id);
    expect(row.cityName).toBe('Luanda');
    expect(row.provinceName).toBe('Luanda');
  });

  // ── 20.5 / 20.6 Configurações ──────────────────────────────────────────
  it('configurações globais: só Super Admin, valida tipo/intervalo e repõe o defeito', async () => {
    await api('get', '/global-settings', rhToken).expect(403);
    const before = await api('get', '/global-settings', adminToken).expect(200);
    expect(before.body.groups.length).toBeGreaterThan(0);

    await api('put', '/global-settings/auth.sessionMinutes', adminToken)
      .send({ value: 1 })
      .expect(400);
    await api('put', '/global-settings/segredo.smtp', adminToken).send({ value: 'x' }).expect(404);
    await api('put', '/global-settings/auth.sessionMinutes', adminToken)
      .send({ value: 30 })
      .expect(200);
    const after = await api('get', '/global-settings', adminToken).expect(200);
    const item = after.body.groups
      .flatMap((g: { items: { key: string }[] }) => g.items)
      .find((i: { key: string }) => i.key === 'auth.sessionMinutes');
    expect(item.value).toBe(30);
    expect(item.isDefault).toBe(false);
    await api('delete', '/global-settings/auth.sessionMinutes', adminToken).expect(200);
  });

  it('configurações por módulo: valida, grava por empresa e repõe', async () => {
    const list = await api('get', '/module-settings', rhToken).expect(200);
    expect(list.body.data.map((m: { module: string }) => m.module)).toContain('LEAVE');
    await api('put', '/module-settings/LEAVE/annualDays', rhToken).send({ value: 999 }).expect(400);
    await api('put', '/module-settings/LEAVE/annualDays', employeeToken)
      .send({ value: 25 })
      .expect(403);
    const set = await api('put', '/module-settings/LEAVE/annualDays', rhToken)
      .send({ value: 25 })
      .expect(200);
    expect(set.body.items.find((i: { key: string }) => i.key === 'annualDays').value).toBe(25);
    const reset = await api('delete', '/module-settings/LEAVE/annualDays', rhToken).expect(200);
    expect(reset.body.items.find((i: { key: string }) => i.key === 'annualDays').isDefault).toBe(
      true,
    );
    await api('get', '/module-settings/NAO_EXISTE', rhToken).expect(404);
  });

  // ── 20.7 Formulários ───────────────────────────────────────────────────
  it('formulários: rascunho → publicar (imutável) → submeter validado → nova versão', async () => {
    const schema = {
      sections: [
        {
          title: 'Dados',
          fields: [
            { key: 'motivo', type: 'TEXT', label: 'Motivo', required: true },
            { key: 'tipo', type: 'LIST', label: 'Tipo', options: ['A', 'B'] },
            {
              key: 'detalhe',
              type: 'LONG_TEXT',
              label: 'Detalhe',
              required: true,
              showIf: { field: 'tipo', equals: 'B' },
            },
          ],
        },
      ],
    };
    await api('post', '/forms', rhToken)
      .send({ name: `${TAG} Mau`, schema: { sections: [] } })
      .expect(400);
    const f = await api('post', '/forms', rhToken)
      .send({ name: `${TAG} Pedido`, module: 'INTERNAL_REQUESTS', schema })
      .expect(201);
    created.forms.push(f.body.id);
    // Não publicado: ninguém submete.
    await api('post', `/forms/${f.body.id}/submissions`, employeeToken)
      .send({ answers: { motivo: 'x' } })
      .expect(404);
    await api('post', `/forms/${f.body.id}/publish`, rhToken).expect(201);
    // Publicado é imutável.
    await api('patch', `/forms/${f.body.id}`, rhToken).send({ name: 'outro' }).expect(409);

    const pub = await api('get', '/forms/published?module=INTERNAL_REQUESTS', employeeToken).expect(
      200,
    );
    expect(pub.body.data.map((x: { id: string }) => x.id)).toContain(f.body.id);
    const bad = await api('post', `/forms/${f.body.id}/submissions`, employeeToken)
      .send({ answers: { tipo: 'B' } })
      .expect(400);
    expect(bad.body.message).toContain('Motivo');
    expect(bad.body.message).toContain('Detalhe');
    await api('post', `/forms/${f.body.id}/submissions`, employeeToken)
      .send({ answers: { motivo: 'Preciso', tipo: 'A', extra: 'ignorado' } })
      .expect(201);

    const subs = await api('get', `/forms/${f.body.id}/submissions`, rhToken).expect(200);
    expect(subs.body.data[0].answers).toEqual({ motivo: 'Preciso', tipo: 'A' });
    await api('get', `/forms/${f.body.id}/submissions`, employeeToken).expect(403);

    const v2 = await api('post', `/forms/${f.body.id}/versions`, rhToken).expect(201);
    created.forms.push(v2.body.id);
    expect(v2.body.version).toBe(2);
    expect(v2.body.rootId).toBe(f.body.rootId);
    await api('post', `/forms/${f.body.id}/versions`, rhToken).expect(409); // já há rascunho
    await api('post', `/forms/${v2.body.id}/publish`, rhToken).expect(201);
    const old = await api('get', `/forms/${f.body.id}`, rhToken).expect(200);
    expect(old.body.status).toBe('ARCHIVED'); // a anterior arquiva-se
  });

  // ── 20.8 Campos personalizados ─────────────────────────────────────────
  it('campos personalizados: chave única, valores tipados e sensíveis escondidos', async () => {
    const open = await api('post', '/custom-fields', rhToken)
      .send({ entity: 'USER', key: 'int_adm_cartao', label: 'Cartão', type: 'TEXT' })
      .expect(201);
    const secret = await api('post', '/custom-fields', rhToken)
      .send({
        entity: 'USER',
        key: 'int_adm_cofre',
        label: 'Cofre',
        type: 'NUMBER',
        sensitive: true,
      })
      .expect(201);
    created.fields.push(open.body.id, secret.body.id);
    await api('post', '/custom-fields', rhToken)
      .send({ entity: 'USER', key: 'int_adm_cartao', label: 'Repetido', type: 'TEXT' })
      .expect(409);
    await api('post', '/custom-fields', rhToken)
      .send({ entity: 'USER', key: 'Mau-Nome', label: 'x', type: 'TEXT' })
      .expect(400);
    await api('post', '/custom-fields', rhToken)
      .send({ entity: 'USER', key: 'int_adm_lista', label: 'x', type: 'LIST' })
      .expect(400);

    await api('put', `/custom-fields/values/USER/${employeeId}`, rhToken)
      .send({ values: { int_adm_cofre: 'texto' } })
      .expect(400);
    await api('put', `/custom-fields/values/USER/${employeeId}`, rhToken)
      .send({ values: { int_adm_cartao: 'ABC-1', int_adm_cofre: 1234 } })
      .expect(200);

    const asRh = await api('get', `/custom-fields/values/USER/${employeeId}`, rhToken).expect(200);
    expect(asRh.body.fields.map((f: { key: string }) => f.key)).toEqual(
      expect.arrayContaining(['int_adm_cartao', 'int_adm_cofre']),
    );
    // O próprio colaborador vê só os não sensíveis.
    const own = await api('get', `/custom-fields/values/USER/${employeeId}`, employeeToken).expect(
      200,
    );
    const keys = own.body.fields.map((f: { key: string }) => f.key);
    expect(keys).toContain('int_adm_cartao');
    expect(keys).not.toContain('int_adm_cofre');
    // Mudar o tipo com valores guardados é recusado.
    await api('patch', `/custom-fields/${open.body.id}`, rhToken)
      .send({ type: 'NUMBER' })
      .expect(409);
    // Colaborador não escreve.
    await api('put', `/custom-fields/values/USER/${employeeId}`, employeeToken)
      .send({ values: { int_adm_cartao: 'x' } })
      .expect(403);
  });

  // ── 20.9 Modelos ───────────────────────────────────────────────────────
  it('modelos: variáveis permitidas, HTML sanitizado, versões e duplicar global', async () => {
    await api('post', '/templates', rhToken)
      .send({
        kind: 'DOCUMENT',
        code: 'INTADM_BAD',
        name: 'x',
        locale: 'pt',
        body: '<p>{{user.password}}</p>',
      })
      .expect(400);
    await api('post', '/templates', rhToken)
      .send({ kind: 'EMAIL', code: 'INTADM_MAIL', name: 'x', locale: 'pt', body: '<p>oi</p>' })
      .expect(400); // e-mail sem assunto
    const t = await api('post', '/templates', rhToken)
      .send({
        kind: 'DOCUMENT',
        code: 'INTADM_DOC',
        name: 'Doc',
        locale: 'pt',
        body: '<p onclick="x()">Olá {{user.fullName}}</p><script>alert(1)</script>',
      })
      .expect(201);
    created.templates.push(t.body.id);
    expect(t.body.body).not.toMatch(/script|onclick/);
    await api('post', '/templates', rhToken)
      .send({ kind: 'DOCUMENT', code: 'INTADM_DOC', name: 'Doc', locale: 'pt', body: '<p>x</p>' })
      .expect(409);

    const pv = await api('post', '/templates/preview', rhToken)
      .send({ body: 'Olá {{user.fullName}} da {{company.name}}', locale: 'pt' })
      .expect(201);
    expect(pv.body.html).toBe('Olá Maria da Silva da Empresa Exemplo, Lda.');

    const up = await api('patch', `/templates/${t.body.id}`, rhToken)
      .send({ body: '<p>v2 {{company.name}}</p>' })
      .expect(200);
    expect(up.body.version).toBe(2);
    const det = await api('get', `/templates/${t.body.id}`, rhToken).expect(200);
    expect(det.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    const rest = await api('post', `/templates/${t.body.id}/versions/1/restore`, rhToken).expect(
      201,
    );
    expect(rest.body.version).toBe(3);

    // Modelo global: só o Super Admin cria/edita; a empresa duplica.
    const g = await api('post', '/templates', adminToken)
      .send({
        kind: 'CERTIFICATE',
        code: 'INTADM_GLOBAL',
        name: 'Global',
        locale: 'pt',
        body: '<h1>{{course.title}}</h1>',
        global: true,
      })
      .expect(201);
    created.templates.push(g.body.id);
    await api('patch', `/templates/${g.body.id}`, rhToken).send({ name: 'x' }).expect(403);
    const copy = await api('post', `/templates/${g.body.id}/duplicate`, rhToken).expect(201);
    created.templates.push(copy.body.id);
    expect(copy.body.tenantId).not.toBeNull();
    const list = await api('get', '/templates?kind=CERTIFICATE', rhToken).expect(200);
    const mine = list.body.data.filter((x: { code: string }) => x.code === 'INTADM_GLOBAL');
    expect(mine).toHaveLength(1); // a cópia da empresa esconde o global
    expect(mine[0].isGlobal).toBe(false);
  });

  it('modelos: PDF de certificado com QR (exemplo e dados reais), e recusas', async () => {
    const cert = await api('post', '/templates', rhToken)
      .send({
        kind: 'CERTIFICATE',
        code: 'INTADM_PDF',
        name: 'Certificado PDF',
        locale: 'en',
        body: '<h1>{{course.title}}</h1><p>{{user.fullName}} — {{certificate.code}}</p>',
      })
      .expect(201);
    created.templates.push(cert.body.id);
    const bin = (
      res: { on: (e: string, cb: (c?: Buffer) => void) => void },
      cb: (b: Buffer) => void,
    ) => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c as Buffer));
      res.on('end', () => cb(Buffer.concat(chunks)));
    };
    const pdf = (body: object) =>
      api('post', `/templates/${cert.body.id}/pdf`, rhToken)
        .send(body)
        .buffer(true)
        .parse((res, cb) => bin(res as never, b => cb(null, b)));
    const sample = await pdf({}).expect(201);
    expect(sample.headers['content-type']).toContain('application/pdf');
    expect(sample.headers['content-disposition']).toContain('intadm_pdf-en.pdf');
    expect((sample.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((sample.body as Buffer).toString('latin1')).toContain('/Subtype /Image'); // QR
    const viaGet = await api('get', `/templates/${cert.body.id}/pdf`, rhToken)
      .buffer(true)
      .parse((res, cb) => bin(res as never, buf => cb(null, buf)))
      .expect(200);
    expect((viaGet.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    const real = await pdf({
      values: { 'user.fullName': 'Ana Teste', 'certificate.code': 'CERT-INT-1' },
    }).expect(201);
    expect((real.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    await api('post', `/templates/${cert.body.id}/pdf`, rhToken)
      .send({ values: { 'user.password': 'x' } })
      .expect(400); // variável fora da lista
    await api('post', `/templates/${cert.body.id}/pdf`, rhToken)
      .send({ values: { 'certificate.verifyUrl': 'javascript:alert(1)' } })
      .expect(400); // ligação do QR só http(s)
    const mail = await api('post', '/templates', rhToken)
      .send({
        kind: 'EMAIL',
        code: 'INTADM_PDFMAIL',
        name: 'Mail',
        locale: 'pt',
        subject: 'Olá',
        body: '<p>oi</p>',
      })
      .expect(201);
    created.templates.push(mail.body.id);
    await api('post', `/templates/${mail.body.id}/pdf`, rhToken).send({}).expect(400);
  });

  // ── 20.10 Importação / exportação ──────────────────────────────────────
  it('importação: valida sem gravar, recusa fórmulas, confirma e processa em segundo plano', async () => {
    const csv = [
      'code,name,parentcode,active',
      `${TAG}-D1,Dep Um,,sim`,
      `${TAG}-D2,Dep Dois,${TAG}-D1,sim`,
      `${TAG}-D3,=cmd|calc,,sim`,
      `${TAG}-D4,,,sim`,
    ].join('\n');
    const v = await api('post', '/data-transfer/import/validate', rhToken)
      .send({ entity: 'DEPARTMENTS', format: 'CSV', content: csv, mode: 'SKIP' })
      .expect(201);
    expect(v.body.toCreate).toBe(2);
    expect(v.body.errorRows).toBe(2);
    expect(await prisma.department.count({ where: { code: { startsWith: TAG } } })).toBe(0); // não gravou

    await api('post', '/data-transfer/import/validate', rhToken)
      .send({ entity: 'DEPARTMENTS', format: 'CSV', content: 'foo,bar\n1,2', mode: 'SKIP' })
      .expect(400); // faltam colunas obrigatórias
    await api('post', '/data-transfer/import/validate', employeeToken)
      .send({ entity: 'DEPARTMENTS', format: 'CSV', content: csv, mode: 'SKIP' })
      .expect(403);

    await api('post', `/data-transfer/jobs/${v.body.jobId}/confirm`, rhToken).expect(201);
    await api('post', `/data-transfer/jobs/${v.body.jobId}/confirm`, rhToken).expect(409); // já confirmada
    let job: { status: string; okRows: number } = { status: 'RUNNING', okRows: 0 };
    for (let i = 0; i < 40 && job.status !== 'DONE' && job.status !== 'FAILED'; i++) {
      await new Promise(r => setTimeout(r, 250));
      job = (await api('get', `/data-transfer/jobs/${v.body.jobId}`, rhToken).expect(200)).body;
    }
    expect(job.status).toBe('DONE');
    expect(job.okRows).toBe(2);
    const deps = await prisma.department.findMany({
      where: { code: { startsWith: TAG } },
      orderBy: { code: 'asc' },
    });
    expect(deps.map(d => d.code)).toEqual([`${TAG}-D1`, `${TAG}-D2`]);
    expect(deps[1].parentId).toBe(deps[0].id); // o pai foi criado primeiro

    const errs = await api('get', `/data-transfer/jobs/${v.body.jobId}/errors`, rhToken).expect(
      200,
    );
    expect(errs.text).toContain('linha');

    // Segunda importação em modo SKIP não duplica; UPDATE atualiza.
    const again = await api('post', '/data-transfer/import/validate', rhToken)
      .send({
        entity: 'DEPARTMENTS',
        format: 'CSV',
        content: `code,name\n${TAG}-D1,Renomeado`,
        mode: 'UPDATE',
      })
      .expect(201);
    expect(again.body.toUpdate).toBe(1);
  });

  it('exportação: CSV com fórmulas neutralizadas; modelo de ficheiro; histórico', async () => {
    await prisma.department.update({
      where: { code: `${TAG}-D1` },
      data: { name: '=HYPERLINK("x")' },
    });
    const ex = await api(
      'get',
      '/data-transfer/export?entity=DEPARTMENTS&format=CSV',
      rhToken,
    ).expect(200);
    expect(ex.headers['content-disposition']).toContain('departments.csv');
    expect(ex.text).toContain("'=HYPERLINK");
    const tpl = await api('get', '/data-transfer/template/UNITS?format=CSV', rhToken).expect(200);
    expect(tpl.text).toContain('code,name,type');
    await api('get', '/data-transfer/export?entity=SEGREDOS&format=CSV', rhToken).expect(400);
    const jobs = await api('get', '/data-transfer/jobs', rhToken).expect(200);
    expect(jobs.body.meta.total).toBeGreaterThan(0);
  });

  // ── 20.11 Versões e feature flags ──────────────────────────────────────
  it('versões: semver, publicar, reverter sem apagar, version-check público e flags', async () => {
    await api('post', '/releases', rhToken)
      .send({ version: '98.0.0', notes: { pt: 'x' } })
      .expect(403);
    await api('post', '/releases', adminToken)
      .send({ version: '98', notes: { pt: 'x' } })
      .expect(400);
    const r = await api('post', '/releases', adminToken)
      .send({ version: '98.0.0', notes: { pt: 'Primeira', en: 'First' }, minAppVersion: '97.0.0' })
      .expect(201);
    created.releases.push(r.body.id);
    await api('post', '/releases', adminToken)
      .send({ version: '98.0.0', notes: { pt: 'x' } })
      .expect(409);
    await api('post', '/releases', adminToken)
      .send({
        version: '98.1.0',
        notes: { pt: 'x' },
        maintenanceStart: '2099-01-02T00:00:00Z',
        maintenanceEnd: '2099-01-01T00:00:00Z',
      })
      .expect(400);

    await api('post', `/releases/${r.body.id}/revert`, adminToken).expect(409); // ainda não publicada
    await api('post', `/releases/${r.body.id}/publish`, adminToken).expect(201);

    const check = await request(app.getHttpServer())
      .get('/app/version-check?version=96.0.0')
      .expect(200);
    expect(check.body.latestVersion).toBeDefined();
    expect(check.body.forceUpdate).toBe(true);
    const ok = await request(app.getHttpServer())
      .get('/app/version-check?version=99.0.0')
      .expect(200);
    expect(ok.body.forceUpdate).toBe(false);

    await api('post', `/releases/${r.body.id}/revert`, adminToken).expect(201);
    expect(await prisma.admRelease.count({ where: { version: '98.0.0' } })).toBe(1); // não se apaga

    const flag = await api('put', '/releases/flags', adminToken)
      .send({ key: 'int.adm.nova-ui', enabled: true, rollout: 50 })
      .expect(200);
    created.flags.push(flag.body.id);
    await api('put', '/releases/flags', adminToken)
      .send({ key: 'int.adm.nova-ui', enabled: true, rollout: 150 })
      .expect(400);
    await api('put', '/releases/flags', rhToken)
      .send({ key: 'int.adm.x', enabled: true })
      .expect(403);
    const flags = await api('get', '/releases/flags', adminToken).expect(200);
    expect(flags.body.data.find((f: { key: string }) => f.key === 'int.adm.nova-ui').scope).toBe(
      'GLOBAL',
    );
    // Consumidor: a app/frontend leem as flags avaliadas (100 % ligada; a de 50 % depende da empresa).
    await api('put', '/releases/flags', adminToken)
      .send({ key: 'int.adm.sempre', enabled: true })
      .expect(200);
    await api('put', '/releases/flags', adminToken)
      .send({ key: 'int.adm.desligada', enabled: false })
      .expect(200);
    const mine = await request(app.getHttpServer())
      .get('/app/feature-flags')
      .set('Authorization', `Bearer ${employeeToken}`)
      .expect(200);
    expect(mine.body.data['int.adm.sempre']).toBe(true);
    expect(mine.body.data['int.adm.desligada']).toBe(false);
    await request(app.getHttpServer()).get('/app/feature-flags').expect(401);
    await api('delete', `/releases/flags/${flag.body.id}`, adminToken).expect(200);
  });

  // ── Consumidor do AdmConfigService: nota mínima por omissão nas avaliações ──
  it('parâmetro COURSE.minPassScore é a nota por omissão de novas avaliações', async () => {
    const make = async (body: object) => {
      const r = await request(app.getHttpServer())
        .post('/assessments')
        .set('Authorization', `Bearer ${rhToken}`)
        .send({ title: `${TAG} quiz`, type: 'QUIZ', questions: [], ...body })
        .expect(201);
      createdAssessments.push(r.body.id);
      return r.body as { passingScore: number };
    };
    expect((await make({})).passingScore).toBe(70); // defeito do catálogo: como até aqui
    await api('put', '/module-settings/COURSE/minPassScore', rhToken)
      .send({ value: 80 })
      .expect(200);
    expect((await make({})).passingScore).toBe(80); // parâmetro da empresa
    expect((await make({ passingScore: 55 })).passingScore).toBe(55); // valor explícito ganha
    await api('delete', '/module-settings/COURSE/minPassScore', rhToken).expect(200);
    expect((await make({})).passingScore).toBe(70);
  });

  // ── 20.12 Monitorização ────────────────────────────────────────────────
  it('monitorização: só o Super Admin', async () => {
    await api('get', '/monitoring', rhToken).expect(403);
    const m = await api('get', '/monitoring', adminToken).expect(200);
    expect(Array.isArray(m.body.services)).toBe(true);
    expect(Array.isArray(m.body.usage)).toBe(true);
    expect(m.body.overall.statusLabel).toBeDefined();
  });
});
