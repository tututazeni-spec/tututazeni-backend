import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';

interface Template {
  reportKey: string;
  source?: string;
}

describe('Central de Relatórios — catálogo (integração)', () => {
  let app: INestApplication;
  let admin: string;
  let manager: string;
  let employee: string;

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
    admin = await getToken(app.getHttpServer(), 'admin');
    manager = await getToken(app.getHttpServer(), 'manager');
    employee = await getToken(app.getHttpServer(), 'employee');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  const get = (url: string, token: string) =>
    request(app.getHttpServer()).get(url).set('Authorization', `Bearer ${token}`);

  it('todos os relatórios do catálogo correm e exportam contra a BD real', async () => {
    const res = await get('/reports/templates', admin).expect(200);
    const keys = (res.body as Template[]).filter(t => t.source === 'catalog').map(t => t.reportKey);
    expect(keys.length).toBeGreaterThan(30);
    const failures: string[] = [];
    for (const key of keys) {
      for (const url of [`/reports/catalog/${key}`, `/reports/catalog/${key}/export/csv`]) {
        const r = await get(url, admin);
        if (r.status !== 200) failures.push(`${url} → ${r.status} ${r.body?.message ?? ''}`);
      }
    }
    expect(failures).toEqual([]);
  }, 180_000);

  it('os modelos base também correm, com âmbito de gestor, e Avaliações exporta', async () => {
    for (const url of [
      '/reports/hr/headcount',
      '/reports/hr/turnover',
      '/reports/learning/training',
      '/reports/learning/skill-gap',
      '/reports/performance',
      '/reports/evaluations',
      '/reports/engagement',
      '/reports/talent',
      '/reports/insights',
      '/reports/competency-gap',
      '/reports/export/evaluations-csv',
      '/reports/export/evaluations-xlsx',
    ]) {
      await get(url, manager).expect(200);
    }
    await get('/reports/hr/payroll?period=2026-01', admin).expect(200);
    await get('/reports/hr/attendance?from=2026-01-01&to=2026-02-01', manager).expect(200);
  }, 120_000);

  it('gestor não vê modelos reservados; colaborador não entra', async () => {
    const res = await get('/reports/templates', manager).expect(200);
    const keys = (res.body as Template[]).map(t => t.reportKey);
    for (const k of ['compliance', 'usage', 'payroll-monthly-payroll', 'labour-relations']) {
      expect(keys).not.toContain(k);
    }
    await get('/reports/catalog/payroll-monthly-payroll', manager).expect(403);
    await get('/reports/templates', employee).expect(403);
  });
});
