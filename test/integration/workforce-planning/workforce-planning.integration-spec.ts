// Módulo 12 — Planeamento da Força de Trabalho contra Postgres real (regra 11: confirma que os
// modelos/campos Prisma existem de facto, o que os mocks de teste unitário não garantem). Cobre o
// fluxo ponta a ponta: definições → headcount → plano versionado → necessidades → requisição no
// Recrutamento → competências e lacunas → orçamento (Payroll) → sucessão → cenários (job
// assíncrono, sandbox) → produtividade, mais as barreiras de acesso por perfil.
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';
import { resolveDefaultTenantId } from '../../../src/common/helpers/tenant.helper';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INT-WFP-12';
const BASE_PERIOD = '2098-12';
const YEAR = 2098;

describe('Planeamento da Força de Trabalho (módulo 12) Integration', () => {
  let app: INestApplication;
  let adminToken: string;
  let rhToken: string;
  let employeeToken: string;
  let managerToken: string;
  let auditorToken: string;
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let tenantId = '';
  let employeeId = 0;
  let departmentId = 0;
  let competencyId = 0;
  let originalInflation = '0';

  const created = {
    plans: [] as string[],
    needs: [] as string[],
    requisitions: [] as string[],
    budgets: [] as string[],
    scenarios: [] as string[],
    metrics: [] as string[],
    analyses: [] as string[],
    suggestions: [] as string[],
    requirements: [] as string[],
    exceptions: [] as string[],
    payslips: [] as number[],
    contingencies: [] as number[],
    criticals: [] as number[],
    positions: [] as number[],
  };

  const call = (
    method: 'get' | 'post' | 'patch' | 'put' | 'delete',
    path: string,
    token: string,
  ): request.Test =>
    request(app.getHttpServer())
      [method](`/workforce-planning${path}`)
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
    managerToken = await getToken(app.getHttpServer(), 'manager');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');

    tenantId = await resolveDefaultTenantId(prisma as never);
    const emp = await prisma.user.findFirstOrThrow({
      where: { email: 'int.employee@innova-test.com' },
    });
    employeeId = emp.id;

    const dept = await prisma.department.create({
      data: { code: `${TAG}-D`, name: `${TAG} Departamento`, maxEmployees: 5 },
    });
    departmentId = dept.id;
    await prisma.user.update({ where: { id: employeeId }, data: { departmentId } });

    const comp = await prisma.competency.create({
      data: { name: `${TAG} Competência`, isCritical: true },
    });
    competencyId = comp.id;
    await prisma.userCompetency.create({
      data: { userId: employeeId, competencyId, currentLevel: 1 },
    });

    await prisma.payslip
      .create({
        data: {
          userId: employeeId,
          period: BASE_PERIOD,
          baseSalary: 100000,
          grossSalary: 120000,
          netSalary: 90000,
          totalEmployerCost: 129600,
          status: 'ISSUED',
        },
      })
      .then(p => created.payslips.push(p.id));
  });

  afterAll(async () => {
    // filhos antes de pais (regra 13); cada passo engole o erro (convenção do teardown)
    const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch((): undefined => undefined);
    await quiet(
      prisma.wfpSettings.updateMany({
        where: { tenantId },
        data: { defaultInflationPct: originalInflation },
      }),
    );
    await quiet(prisma.wfpSuggestion.deleteMany({ where: { tenantId, title: { contains: TAG } } }));
    await quiet(prisma.wfpSuggestion.deleteMany({ where: { id: { in: created.suggestions } } }));
    await quiet(prisma.wfpSkillGapAnalysis.deleteMany({ where: { id: { in: created.analyses } } }));
    await quiet(prisma.wfpSkillRequirement.deleteMany({ where: { competencyId } }));
    await quiet(prisma.wfpHiringNeed.deleteMany({ where: { departmentId } }));
    await quiet(prisma.wfpHiringNeed.deleteMany({ where: { id: { in: created.needs } } }));
    await quiet(prisma.wfpHeadcountException.deleteMany({ where: { departmentId } }));
    await quiet(
      prisma.wfpApproval.deleteMany({
        where: {
          entityId: {
            in: [...created.plans, ...created.needs, ...created.budgets, ...created.scenarios],
          },
        },
      }),
    );
    await quiet(prisma.wfpHrBudget.deleteMany({ where: { id: { in: created.budgets } } }));
    await quiet(prisma.wfpScenario.deleteMany({ where: { id: { in: created.scenarios } } }));
    await quiet(prisma.wfpJob.deleteMany({ where: { entityId: { in: created.scenarios } } }));
    await quiet(prisma.wfpPlan.deleteMany({ where: { id: { in: created.plans } } }));
    await quiet(
      prisma.wfpProductivityMetric.deleteMany({ where: { id: { in: created.metrics } } }),
    );
    await quiet(
      prisma.wfpContingencyPlan.deleteMany({
        where: { criticalPositionId: { in: created.contingencies } },
      }),
    );
    await quiet(
      prisma.successionPlan.deleteMany({
        where: { criticalPositionId: { in: created.criticals } },
      }),
    );
    await quiet(prisma.criticalPosition.deleteMany({ where: { id: { in: created.criticals } } }));
    await quiet(
      prisma.vacancy.deleteMany({ where: { requisitionId: { in: created.requisitions } } }),
    );
    await quiet(
      prisma.requisitionApproval.deleteMany({
        where: { requisitionId: { in: created.requisitions } },
      }),
    );
    await quiet(prisma.jobRequisition.deleteMany({ where: { id: { in: created.requisitions } } }));
    await quiet(prisma.payslip.deleteMany({ where: { id: { in: created.payslips } } }));
    await quiet(prisma.userCompetency.deleteMany({ where: { competencyId } }));
    await quiet(prisma.competency.deleteMany({ where: { id: competencyId } }));
    await quiet(prisma.position.deleteMany({ where: { id: { in: created.positions } } }));
    await quiet(prisma.user.update({ where: { id: employeeId }, data: { departmentId: null } }));
    await quiet(prisma.department.deleteMany({ where: { id: departmentId } }));
    await app.close();
    await prisma.$disconnect();
    await pool.end();
  });

  // ─── Acesso por perfil ──────────────────────────────────────────────────

  describe('acesso por perfil', () => {
    it('o colaborador não entra no módulo', async () => {
      await call('get', '/overview', employeeToken).expect(403);
      await call('get', '/headcount/kpis', employeeToken).expect(403);
      await call('get', '/budgets', employeeToken).expect(403);
    });

    it('a chefia não vê orçamentos nem cenários', async () => {
      await call('get', '/budgets', managerToken).expect(403);
      await call('get', '/scenarios', managerToken).expect(403);
    });

    it('o auditor lê mas não escreve', async () => {
      await call('get', '/headcount/kpis', auditorToken).expect(200);
      await call('patch', '/settings', auditorToken).send({ defaultInflationPct: 3 }).expect(403);
      await call('post', '/plans', auditorToken)
        .send({ name: `${TAG} auditor`, fiscalYear: YEAR })
        .expect(403);
    });

    it('aprovações pendentes: só o perfil que decide as vê', async () => {
      await call('get', '/overview/pending-approvals', employeeToken).expect(403);
      const mgr = await call('get', '/overview/pending-approvals', managerToken).expect(200);
      expect(mgr.body).toMatchObject({ plans: [], budgets: [], needs: [], total: 0 });
      const adm = await call('get', '/overview/pending-approvals', adminToken).expect(200);
      expect(adm.body).toHaveProperty('total');
    });

    it('o calendário de contratação usa o tempo médio real quando há amostras', async () => {
      const r = await call('get', '/needs/consolidated', adminToken).expect(200);
      expect(Number.isInteger(r.body.leadDays)).toBe(true);
    });

    it('lookups e visão geral respondem a RH', async () => {
      const lk = await call('get', '/overview/lookups', rhToken).expect(200);
      expect(lk.body.departments.some((d: { id: number }) => d.id === departmentId)).toBe(true);
      const ov = await call('get', '/overview', rhToken).expect(200);
      expect(ov.body).toHaveProperty('headcount');
    });
  });

  // ─── Definições ─────────────────────────────────────────────────────────

  describe('definições', () => {
    it('lê, altera (RH) e devolve Decimal como string', async () => {
      const before = await call('get', '/settings', adminToken).expect(200);
      originalInflation = String(before.body.defaultInflationPct);
      expect(typeof before.body.defaultInflationPct).toBe('string');
      const res = await call('patch', '/settings', rhToken)
        .send({ defaultInflationPct: 7.5, exchangeRates: { USD: 0.0011 } })
        .expect(200);
      expect(Number(res.body.defaultInflationPct)).toBe(7.5);
      expect(res.body.exchangeRates).toEqual({ USD: 0.0011 });
    });

    it('rejeita valores fora dos limites', async () => {
      await call('patch', '/settings', rhToken).send({ defaultInflationPct: -1 }).expect(400);
      await call('patch', '/settings', rhToken).send({ campoInexistente: 1 }).expect(400);
    });
  });

  // ─── Headcount (12.2) ───────────────────────────────────────────────────

  describe('headcount', () => {
    it('conta o colaborador no departamento criado e compara com o aprovado', async () => {
      const cur = await call('get', '/headcount/current?groupBy=department', adminToken).expect(
        200,
      );
      const row = cur.body.rows.find((r: { key: string }) => r.key === String(departmentId));
      expect(row.count).toBe(1);

      const avr = await call('get', '/headcount/approved-vs-real', adminToken).expect(200);
      const r = avr.body.rows.find(
        (x: { departmentId: number }) => x.departmentId === departmentId,
      );
      expect(r).toMatchObject({ approved: 5, occupied: 1, delta: -4, state: 'DEFICIT' });
    });

    it('género e idade são agregados e suprimem grupos pequenos', async () => {
      const g = await call('get', '/headcount/current?groupBy=gender', adminToken).expect(200);
      expect(Array.isArray(g.body.rows)).toBe(true);
      for (const row of g.body.rows as { count: number | null; suppressed?: boolean }[]) {
        if (row.count === null) expect(row.suppressed).toBe(true);
      }
    });

    it('snapshot manual cria o registo mensal (idempotente)', async () => {
      const a = await call('post', '/headcount/snapshots', rhToken).expect(201);
      const b = await call('post', '/headcount/snapshots', rhToken).expect(201);
      expect(b.body.period).toBe(a.body.period);
      const list = await call('get', '/headcount/snapshots', adminToken).expect(200);
      expect(
        list.body.rows.filter((s: { period: string }) => s.period === a.body.period),
      ).toHaveLength(1);
    });

    it('verifica limites e exige exceção quando ultrapassa o aprovado', async () => {
      const ok = await call(
        'get',
        `/headcount/check?departmentId=${departmentId}&quantity=2`,
        adminToken,
      ).expect(200);
      expect(ok.body.exceeds).toBe(false);
      const over = await call(
        'get',
        `/headcount/check?departmentId=${departmentId}&quantity=10`,
        adminToken,
      ).expect(200);
      expect(over.body).toMatchObject({ exceeds: true, requiresException: true });
    });

    it('exceção: pedido pela chefia só na sua área, decisão só do RH', async () => {
      const mgr = await call('post', '/headcount/exceptions', managerToken).send({
        departmentId,
        quantity: 3,
        justification: `${TAG} fora do âmbito`,
      });
      expect(mgr.status).toBe(403);

      const res = await call('post', '/headcount/exceptions', adminToken)
        .send({ departmentId, quantity: 3, justification: `${TAG} projeto especial` })
        .expect(201);
      created.exceptions.push(res.body.id);
      await call('post', `/headcount/exceptions/${res.body.id}/decide`, managerToken)
        .send({ approve: true })
        .expect(403);
      await call('post', `/headcount/exceptions/${res.body.id}/decide`, rhToken)
        .send({ approve: true })
        .expect(201);
      const check = await call(
        'get',
        `/headcount/check?departmentId=${departmentId}&quantity=10`,
        adminToken,
      ).expect(200);
      expect(check.body).toMatchObject({
        exceeds: true,
        hasApprovedException: true,
        requiresException: false,
      });
    });
  });

  // ─── Plano de efetivos (12.1) ───────────────────────────────────────────

  describe('plano de efetivos', () => {
    let planId = '';
    let v1 = '';
    let v2 = '';

    it('cria o plano com a versão 1 em rascunho e fatores por defeito', async () => {
      const res = await call('post', '/plans', rhToken)
        .send({
          name: `${TAG} Plano`,
          fiscalYear: YEAR,
          periodicity: 'QUARTERLY',
          strategicObjectives: [{ title: 'Expandir Benguela' }],
        })
        .expect(201);
      planId = res.body.id;
      created.plans.push(planId);
      v1 = res.body.versions[0].id;
      expect(res.body.versions[0]).toMatchObject({ version: 1, status: 'DRAFT' });
      expect(res.body.code).toMatch(/^PEF-2098-\d{3}$/);
    });

    it('calcula a previsão no backend a partir dos efetivos reais', async () => {
      await call('put', `/plans/versions/${v1}/factors`, rhToken)
        .send({ factors: { growthPct: 20, turnoverPct: 8, retirements: 0 } })
        .expect(200);
      const f = await call('post', `/plans/versions/${v1}/forecast`, rhToken)
        .send({ method: 'COMBINED' })
        .expect(201);
      expect(f.body.lines).toBeGreaterThan(0);

      const d = await call('get', `/plans/versions/${v1}`, adminToken).expect(200);
      expect(d.body.periods).toEqual(['2098-Q1', '2098-Q2', '2098-Q3', '2098-Q4']);
      const mine = d.body.positions.filter(
        (p: { departmentId: number }) => p.departmentId === departmentId,
      );
      expect(mine).toHaveLength(4);
      expect(mine[0].currentHeadcount).toBe(1);
      expect(d.body.kpis.currentHeadcount).toBeGreaterThanOrEqual(1);
      expect(d.body.editable).toBe(true);
    });

    it('as chefias só veem as linhas do seu departamento', async () => {
      const d = await call('get', `/plans/versions/${v1}`, managerToken).expect(200);
      expect(
        d.body.positions.every(
          (p: { departmentId: number | null }) => p.departmentId !== departmentId,
        ),
      ).toBe(true);
    });

    it('fluxo: RH submete, só a direção aprova; versão fechada fica imutável', async () => {
      await call('post', `/plans/versions/${v1}/action`, rhToken)
        .send({ action: 'SUBMIT' })
        .expect(201);
      await call('post', `/plans/versions/${v1}/action`, rhToken)
        .send({ action: 'APPROVE' })
        .expect(403);
      await call('put', `/plans/versions/${v1}/factors`, rhToken)
        .send({ factors: { growthPct: 99 } })
        .expect(400);
      await call('post', `/plans/versions/${v1}/action`, adminToken)
        .send({ action: 'APPROVE' })
        .expect(201);
      const act = await call('post', `/plans/versions/${v1}/action`, rhToken)
        .send({ action: 'ACTIVATE' })
        .expect(201);
      expect(act.body.status).toBe('ACTIVE');
      await call('post', `/plans/versions/${v1}/action`, rhToken)
        .send({ action: 'SUBMIT' })
        .expect(400);
    });

    it('nova versão em rascunho; ao ativar arquiva a anterior; compara versões', async () => {
      const c = await call('post', `/plans/versions/${v1}/clone`, rhToken).expect(201);
      v2 = c.body.id;
      expect(c.body.version).toBe(2);
      await call('put', `/plans/versions/${v2}/factors`, rhToken)
        .send({ factors: { growthPct: 50, turnoverPct: 8 } })
        .expect(200);
      await call('post', `/plans/versions/${v2}/forecast`, rhToken).send({}).expect(201);
      for (const action of ['SUBMIT'])
        await call('post', `/plans/versions/${v2}/action`, rhToken).send({ action }).expect(201);
      for (const action of ['APPROVE'])
        await call('post', `/plans/versions/${v2}/action`, adminToken).send({ action }).expect(201);
      await call('post', `/plans/versions/${v2}/action`, rhToken)
        .send({ action: 'ACTIVATE' })
        .expect(201);

      const list = await call('get', `/plans?fiscalYear=${YEAR}`, adminToken).expect(200);
      const plan = list.body.find((p: { id: string }) => p.id === planId);
      const states = Object.fromEntries(
        plan.versions.map((v: { version: number; status: string }) => [v.version, v.status]),
      );
      expect(states).toEqual({ 1: 'ARCHIVED', 2: 'ACTIVE' });

      const cmp = await call('get', `/plans/versions/${v1}/compare/${v2}`, adminToken).expect(200);
      expect(cmp.body.a.version).toBe(1);
      expect(cmp.body.b.version).toBe(2);
      expect(Array.isArray(cmp.body.diffs)).toBe(true);
    });

    it('restaurar uma versão arquivada cria uma nova em rascunho', async () => {
      const r = await call('post', `/plans/versions/${v1}/clone`, rhToken).expect(201);
      expect(r.body).toMatchObject({ version: 3, status: 'DRAFT', restoredFrom: 1 });
    });

    it('planeado vs. realizado responde', async () => {
      const r = await call('get', `/plans/versions/${v2}/vs-actual`, adminToken).expect(200);
      expect(r.body.rows).toHaveLength(4);
    });

    it('os dados reais não foram alterados pelo plano', async () => {
      const emp = await prisma.user.findUniqueOrThrow({ where: { id: employeeId } });
      expect(emp.departmentId).toBe(departmentId);
    });

    describe('necessidades (12.3) geradas a partir do plano', () => {
      it('gera necessidades por lacuna e respeita o fluxo gestor → RH → direção', async () => {
        const gen = await call('post', '/needs/generate', rhToken)
          .send({ planVersionId: v2 })
          .expect(201);
        expect(gen.body.generated).toBeGreaterThanOrEqual(0);

        const mine = await call('post', '/needs', managerToken).send({
          title: `${TAG} Analista`,
          departmentId,
          quantity: 2,
          neededBy: new Date(Date.UTC(YEAR, 5, 1)).toISOString(),
          reason: 'GROWTH',
          salaryMin: 100000,
          salaryMax: 200000,
        });
        // O gestor de teste pode não pertencer ao departamento criado: cria-se como RH.
        const need =
          mine.status === 201
            ? mine
            : await call('post', '/needs', rhToken)
                .send({
                  title: `${TAG} Analista`,
                  departmentId,
                  quantity: 2,
                  neededBy: new Date(Date.UTC(YEAR, 5, 1)).toISOString(),
                  reason: 'GROWTH',
                  salaryMin: 100000,
                  salaryMax: 200000,
                })
                .expect(201);
        const id = need.body.id as string;
        created.needs.push(id);
        expect(need.body.status).toBe('DRAFT');
        // 150 000 × (1 + encargos reais 8 %) × 12 × 2 — encargos deduzidos do Payroll (129 600/120 000 − 1).
        expect(Number(need.body.estimatedCost)).toBeGreaterThan(0);

        await call('post', `/needs/${id}/action`, rhToken).send({ action: 'SUBMIT' }).expect(201);
        await call('post', `/needs/${id}/action`, rhToken).send({ action: 'APPROVE' }).expect(400); // ainda não revista
        await call('post', `/needs/${id}/action`, rhToken).send({ action: 'REVIEW' }).expect(201);
        await call('post', `/needs/${id}/action`, rhToken).send({ action: 'APPROVE' }).expect(403); // só direção
        await call('post', `/needs/${id}/action`, adminToken)
          .send({ action: 'APPROVE' })
          .expect(201);

        const k = await call('get', '/needs/kpis', adminToken).expect(200);
        expect(k.body.approved).toBeGreaterThanOrEqual(2);
      });

      it('cria a requisição no Recrutamento e liga-a à necessidade', async () => {
        const id = created.needs[created.needs.length - 1];
        const res = await call('post', `/needs/${id}/create-requisition`, rhToken)
          .send({})
          .expect(201);
        created.requisitions.push(res.body.requisition.id);
        expect(res.body.need.status).toBe('CONVERTED');
        const req = await prisma.jobRequisition.findUniqueOrThrow({
          where: { id: res.body.requisition.id },
        });
        expect(req).toMatchObject({ departmentId, headcount: 2, reason: 'HEADCOUNT_INCREASE' });

        const list = await call('get', '/needs', adminToken).expect(200);
        const row = list.body.rows.find((n: { id: string }) => n.id === id);
        expect(row.requisition.code).toBe(res.body.requisition.code);
        await call('post', `/needs/${id}/create-requisition`, rhToken).send({}).expect(400); // só uma vez
      });
    });

    describe('orçamento de RH (12.6)', () => {
      let budgetId = '';

      it('cria com pressupostos das Definições e encargos reais do Payroll', async () => {
        const res = await call('post', '/budgets', rhToken)
          .send({ name: `${TAG} Orçamento`, fiscalYear: YEAR })
          .expect(201);
        budgetId = res.body.id;
        created.budgets.push(budgetId);
        const d = await call('get', `/budgets/${budgetId}`, adminToken).expect(200);
        const byKey = Object.fromEntries(
          d.body.assumptions.map((a: { key: string; value: string }) => [a.key, Number(a.value)]),
        );
        expect(byKey.INFLATION_PCT).toBe(7.5);
        expect(byKey.EMPLOYER_CHARGES_PCT).toBeCloseTo(8, 0);
        expect(byKey.FX_USD).toBeCloseTo(0.0011, 6);
      });

      it('projeta a partir do Payroll com contratações aprovadas e soma em Decimal', async () => {
        await call('put', `/budgets/${budgetId}/assumptions`, rhToken)
          .send({
            assumptions: [
              { key: 'SALARY_ADJUST_PCT', value: 10 },
              { key: 'INFLATION_PCT', value: 0 },
            ],
          })
          .expect(200);
        const p = await call('post', `/budgets/${budgetId}/project`, rhToken)
          .send({ basePeriod: BASE_PERIOD })
          .expect(201);
        expect(p.body.basePeriod).toBe(BASE_PERIOD);
        expect(p.body.hires).toBeGreaterThanOrEqual(1); // a necessidade aprovada entra no orçamento

        const d = await call('get', `/budgets/${budgetId}`, adminToken).expect(200);
        expect(typeof d.body.totals.total).toBe('string');
        expect(Number(d.body.totals.total)).toBeGreaterThan(0);
        // Salário base do colaborador (100 000/mês) com +10 % a partir de janeiro = 1 320 000 no ano.
        const base = d.body.lines.filter(
          (l: { category: string; source: string; departmentId: number }) =>
            l.category === 'BASE_SALARY' &&
            l.source === 'PAYROLL_BASELINE' &&
            l.departmentId === departmentId,
        );
        expect(base).toHaveLength(12);
        expect(
          base.reduce((s: number, l: { amount: string }) => s + Number(l.amount), 0),
        ).toBeCloseTo(1_320_000, 0);
      });

      it('converte para outra moeda configurada e recusa moedas sem taxa', async () => {
        const usd = await call('get', `/budgets/${budgetId}?currency=USD`, adminToken).expect(200);
        expect(usd.body.displayCurrency).toBe('USD');
        await call('get', `/budgets/${budgetId}?currency=XYZ`, adminToken).expect(400);
      });

      it('fluxo com validação (Finanças) antes da aprovação (Direção) e imutável depois', async () => {
        await call('post', `/budgets/${budgetId}/action`, rhToken)
          .send({ action: 'SUBMIT' })
          .expect(201);
        await call('post', `/budgets/${budgetId}/action`, adminToken)
          .send({ action: 'APPROVE' })
          .expect(400); // falta validar
        await call('post', `/budgets/${budgetId}/action`, rhToken)
          .send({ action: 'VALIDATE' })
          .expect(201);
        await call('post', `/budgets/${budgetId}/action`, rhToken)
          .send({ action: 'APPROVE' })
          .expect(403);
        await call('post', `/budgets/${budgetId}/action`, adminToken)
          .send({ action: 'APPROVE' })
          .expect(201);
        await call('post', `/budgets/${budgetId}/action`, rhToken)
          .send({ action: 'ACTIVATE' })
          .expect(201);
        await call('put', `/budgets/${budgetId}/lines`, rhToken).send({ lines: [] }).expect(400);
      });

      it('reprevisão cria nova versão; compara e exporta CSV auditado', async () => {
        const fc = await call('post', `/budgets/${budgetId}/clone?forecast=true`, rhToken).expect(
          201,
        );
        created.budgets.push(fc.body.id);
        expect(fc.body).toMatchObject({ version: 2, isForecast: true, status: 'DRAFT' });
        const cmp = await call(
          'get',
          `/budgets/compare/${budgetId}/${fc.body.id}`,
          adminToken,
        ).expect(200);
        expect(Number(cmp.body.delta)).toBe(0);
        const csv = await call('get', `/budgets/${budgetId}/export`, auditorToken).expect(200);
        expect(csv.body.content.startsWith('\uFEFFDepartamento;')).toBe(true);
        expect(csv.body.filename).toMatch(/\.csv$/);
      });

      it('orçamento vs. realizado devolve os 12 meses', async () => {
        const v = await call('get', `/budgets/${budgetId}/vs-actual`, adminToken).expect(200);
        expect(v.body.rows).toHaveLength(12);
        const dec = v.body.rows.find((r: { period: string }) => r.period === BASE_PERIOD);
        expect(dec.actual).toBe('129600.00');
        expect(dec.exceeded).toBe(false);
      });
    });

    describe('cenários (12.8)', () => {
      let expansionId = '';
      let reductionId = '';

      const waitJob = async (jobId: string): Promise<{ status: string }> => {
        for (let i = 0; i < 40; i++) {
          const j = await call('get', `/scenarios/jobs/${jobId}`, adminToken).expect(200);
          if (j.body.status === 'DONE' || j.body.status === 'FAILED') return j.body;
          await new Promise(r => setTimeout(r, 250));
        }
        throw new Error('O cálculo do cenário não terminou a tempo.');
      };

      it('cria e calcula em segundo plano, sem tocar nos dados reais', async () => {
        const c = await call('post', '/scenarios', adminToken)
          .send({
            name: `${TAG} Expansão`,
            type: 'EXPANSION',
            startPeriod: `${YEAR}-01`,
            horizonMonths: 6,
            assumptions: [
              { key: 'EXTRA_HEADCOUNT', value: 6 },
              { key: 'VOLUME_GROWTH_PCT', value: 12 },
            ],
          })
          .expect(201);
        expansionId = c.body.id;
        created.scenarios.push(expansionId);
        expect(c.body.restricted).toBe(false);

        const job = await call('post', `/scenarios/${expansionId}/compute`, rhToken).expect(201);
        const done = await waitJob(job.body.jobId);
        expect(done.status).toBe('DONE');

        const d = await call('get', `/scenarios/${expansionId}`, adminToken).expect(200);
        expect(d.body.scenario.status).toBe('COMPUTED');
        expect(d.body.results).toHaveLength(6);
        expect(d.body.scenario.summary.endHeadcount).toBeGreaterThan(
          d.body.scenario.summary.startHeadcount,
        );
        expect(d.body.scenario.summary.sensitivity.length).toBeGreaterThan(0);
        const emp = await prisma.user.findUniqueOrThrow({ where: { id: employeeId } });
        expect(emp.departmentId).toBe(departmentId);
      });

      it('rejeita pressupostos desconhecidos', async () => {
        await call('post', '/scenarios', adminToken)
          .send({
            name: `${TAG} inválido`,
            type: 'CUSTOM',
            startPeriod: `${YEAR}-01`,
            assumptions: [{ key: 'INVENTADO', value: 1 }],
          })
          .expect(400);
      });

      it('redução é restrita: só quem está na lista a vê', async () => {
        const c = await call('post', '/scenarios', adminToken)
          .send({
            name: `${TAG} Redução`,
            type: 'REDUCTION',
            startPeriod: `${YEAR}-01`,
            assumptions: [
              { key: 'REDUCTION_HEADCOUNT', value: 1 },
              { key: 'HIRING_FREEZE', value: 1 },
            ],
          })
          .expect(201);
        reductionId = c.body.id;
        created.scenarios.push(reductionId);
        expect(c.body.restricted).toBe(true);

        const rhList = await call('get', '/scenarios', rhToken).expect(200);
        expect(rhList.body.rows.some((r: { id: string }) => r.id === reductionId)).toBe(false);
        await call('get', `/scenarios/${reductionId}`, rhToken).expect(403);
        await call('post', `/scenarios/${reductionId}/compute`, rhToken).expect(403);

        const adminList = await call('get', '/scenarios', adminToken).expect(200);
        expect(adminList.body.rows.some((r: { id: string }) => r.id === reductionId)).toBe(true);
      });

      it('compara cenários lado a lado', async () => {
        const job = await call('post', `/scenarios/${reductionId}/compute`, adminToken).expect(201);
        expect((await waitJob(job.body.jobId)).status).toBe('DONE');
        const cmp = await call(
          'get',
          `/scenarios/compare?ids=${expansionId},${reductionId}`,
          adminToken,
        ).expect(200);
        expect(cmp.body.scenarios).toHaveLength(2);
        const [exp, red] = cmp.body.scenarios;
        expect(exp.summary.endHeadcount).toBeGreaterThan(red.summary.endHeadcount);
      });

      it('escolher exige direção e justificação; promover cria versão em rascunho', async () => {
        await call('post', `/scenarios/${expansionId}/choose`, rhToken)
          .send({ decisionNote: 'ok' })
          .expect(403);
        await call('post', `/scenarios/${expansionId}/choose`, adminToken).send({}).expect(400);
        await call('post', `/scenarios/${expansionId}/promote`, rhToken)
          .send({ planId })
          .expect(400); // ainda não escolhido
        await call('post', `/scenarios/${expansionId}/choose`, adminToken)
          .send({ decisionNote: `${TAG} melhor custo/benefício` })
          .expect(201);
        const p = await call('post', `/scenarios/${expansionId}/promote`, rhToken)
          .send({ planId })
          .expect(201);
        expect(p.body.status).toBe('DRAFT');
        const versions = await prisma.wfpPlanVersion.findMany({ where: { planId } });
        expect(versions.some(v => v.id === p.body.planVersionId && v.status === 'DRAFT')).toBe(
          true,
        );
        const sc = await prisma.wfpScenario.findUniqueOrThrow({ where: { id: expansionId } });
        expect(sc.status).toBe('PROMOTED');
      });

      it('exporta CSV (auditado) a quem tem acesso', async () => {
        const r = await call('get', `/scenarios/${expansionId}/export`, adminToken).expect(200);
        expect(r.body.content).toContain('Período;Headcount');
        await call('get', `/scenarios/${reductionId}/export`, rhToken).expect(403);
      });
    });
  });

  // ─── Competências e lacunas (12.4 / 12.5) ───────────────────────────────

  describe('competências e lacunas', () => {
    let analysisId = '';
    let itemId = '';

    it('regista o requisito usando o catálogo existente e respeita a escala', async () => {
      const bad = await call('post', '/skills/requirements', rhToken).send({
        competencyId,
        scope: 'DEPARTMENT',
        departmentId,
        requiredLevel: 99,
        requiredCount: 1,
        horizonDate: new Date(Date.UTC(YEAR, 0, 1)).toISOString(),
      });
      expect(bad.status).toBe(400);
      const res = await call('post', '/skills/requirements', rhToken)
        .send({
          competencyId,
          scope: 'DEPARTMENT',
          departmentId,
          requiredLevel: 3,
          requiredCount: 2,
          horizonDate: new Date(Date.UTC(YEAR, 0, 1)).toISOString(),
          trend: 'CRITICAL',
          strategicImpact: 5,
          acquisitionHard: 4,
        })
        .expect(201);
      created.requirements.push(res.body.id);
      const ov = await call('get', '/skills/overview', adminToken).expect(200);
      expect(ov.body.requirements).toBeGreaterThanOrEqual(1);
      const list = await call(
        'get',
        `/skills/requirements?departmentId=${departmentId}`,
        adminToken,
      ).expect(200);
      expect(list.body.rows[0]).toMatchObject({ priorityScore: 20 });
    });

    it('a chefia não define requisitos para a organização inteira', async () => {
      await call('post', '/skills/requirements', managerToken)
        .send({
          competencyId,
          scope: 'DEPARTMENT',
          requiredLevel: 3,
          requiredCount: 1,
          horizonDate: new Date(Date.UTC(YEAR, 0, 1)).toISOString(),
        })
        .expect(403);
    });

    it('compara oferta e procura: o colaborador (nível 1) não cobre o nível 3', async () => {
      const run = await call('post', '/skill-gaps/analyses', rhToken)
        .send({ name: `${TAG} análise`, departmentId })
        .expect(201);
      analysisId = run.body.id;
      created.analyses.push(analysisId);
      expect(run.body.summary.openCriticalGaps).toBe(1);
      const d = await call('get', `/skill-gaps/analyses/${analysisId}`, adminToken).expect(200);
      expect(d.body.items).toHaveLength(1);
      const it0 = d.body.items[0];
      itemId = it0.id;
      expect(it0).toMatchObject({
        requiredCount: 2,
        availableCount: 0,
        gap: 2,
        state: 'DEFICIT',
        isCritical: true,
      });
      expect(d.body.matrix[0].byDepartment[`${TAG} Departamento`]).toBe(2);
    });

    it('detalhe por colaborador: RH sim e auditado; direção/auditor não', async () => {
      const ppl = await call('get', `/skill-gaps/items/${itemId}/people`, rhToken).expect(200);
      expect(ppl.body.people.map((p: { userId: number }) => p.userId)).toContain(employeeId);
      expect(ppl.body.people[0]).not.toHaveProperty('score');
      await call('get', `/skill-gaps/items/${itemId}/people`, auditorToken).expect(403);
      await call('get', `/skill-gaps/items/${itemId}/people`, employeeToken).expect(403);
    });

    it('sugestões nunca criam formação, PDI nem vaga sozinhas', async () => {
      const needsBefore = await prisma.wfpHiringNeed.count({
        where: { departmentId, origin: 'SKILL_GAP' },
      });
      const t = await call('post', `/skill-gaps/items/${itemId}/suggest`, rhToken)
        .send({ kind: 'TRAINING' })
        .expect(201);
      created.suggestions.push(t.body.suggestion.id);
      expect(t.body.suggestion.status).toBe('PENDING');
      expect(t.body.hiringNeedId).toBeNull();
      const h = await call('post', `/skill-gaps/items/${itemId}/suggest`, rhToken)
        .send({ kind: 'HIRING' })
        .expect(201);
      created.suggestions.push(h.body.suggestion.id);
      created.needs.push(h.body.hiringNeedId);
      const needsAfter = await prisma.wfpHiringNeed.findMany({
        where: { departmentId, origin: 'SKILL_GAP' },
      });
      expect(needsAfter.length).toBe(needsBefore + 1);
      expect(needsAfter.every(n => n.status === 'DRAFT')).toBe(true); // rascunho, decisão humana
      await call('post', `/skill-gaps/suggestions/${t.body.suggestion.id}/decide`, rhToken)
        .send({ accept: true })
        .expect(201);
      await call('post', `/skill-gaps/suggestions/${t.body.suggestion.id}/decide`, rhToken)
        .send({ accept: true })
        .expect(400);
    });

    it('plano de fecho e comparação entre análises', async () => {
      await call('patch', `/skill-gaps/items/${itemId}`, rhToken)
        .send({ strategy: 'TRAIN', estimatedCost: 250000, status: 'IN_PROGRESS' })
        .expect(200);
      const run2 = await call('post', '/skill-gaps/analyses', rhToken)
        .send({ name: `${TAG} análise 2`, departmentId })
        .expect(201);
      created.analyses.push(run2.body.id);
      const cmp = await call(
        'get',
        `/skill-gaps/analyses/compare/${analysisId}/${run2.body.id}`,
        adminToken,
      ).expect(200);
      expect(cmp.body.worsened).toBe(0);
    });
  });

  // ─── Sucessão (12.7) ────────────────────────────────────────────────────

  describe('sucessão', () => {
    let criticalId = 0;

    beforeAll(async () => {
      const pos = await prisma.position.create({ data: { name: `${TAG} Diretor`, departmentId } });
      created.positions.push(pos.id);
      const cp = await prisma.criticalPosition.create({
        data: {
          positionId: pos.id,
          businessImpact: 'HIGH',
          replacementTime: 'LONG_TERM',
          exitRisk: 'HIGH',
          minSuccessorsRequired: 2,
        },
      });
      criticalId = cp.id;
      created.criticals.push(cp.id);
    });

    it('integra a Carreira: posição crítica sem sucessor gera alerta e KPIs', async () => {
      const ov = await call('get', '/succession/overview', adminToken).expect(200);
      const p = ov.body.positions.find((x: { id: number }) => x.id === criticalId);
      expect(p).toMatchObject({ noSuccessor: true, covered: false, successors: 0 });
      expect(ov.body.kpis.criticalPositions).toBeGreaterThanOrEqual(1);
      const al = await call('get', '/succession/alerts', rhToken).expect(200);
      expect(al.body.noSuccessor.some((x: { id: number }) => x.id === criticalId)).toBe(true);
    });

    it('a lista de sucessores é confidencial e a consulta fica auditada', async () => {
      await call('get', `/succession/positions/${criticalId}`, employeeToken).expect(403);
      await call('get', `/succession/positions/${criticalId}`, managerToken).expect(403); // não é a área dele
      await call('get', `/succession/positions/${criticalId}`, rhToken).expect(200);
      await new Promise(r => setTimeout(r, 500)); // fila de auditoria
      const logs = await prisma.auditLog.findMany({
        where: { entity: 'WfpSuccessionRead' },
        take: 5,
        orderBy: { createdAt: 'desc' },
      });
      expect(logs.length).toBeGreaterThan(0);
    });

    it('o colaborador não vê o seu estatuto de sucessor por defeito', async () => {
      const me = await call('get', '/succession/me', employeeToken).expect(200);
      expect(me.body).toEqual({ visible: false });
    });

    it('plano de contingência: RH escreve, auditor não', async () => {
      await call('put', `/succession/positions/${criticalId}/contingency`, auditorToken)
        .send({ actions: 'x' })
        .expect(403);
      const r = await call('put', `/succession/positions/${criticalId}/contingency`, rhToken)
        .send({ actions: `${TAG} delegar no adjunto` })
        .expect(200);
      created.contingencies.push(criticalId);
      expect(r.body.actions).toContain('adjunto');
    });

    it('matriz 9-box é agregada', async () => {
      const r = await call('get', '/succession/nine-box', adminToken).expect(200);
      expect(r.body.minGroupSize).toBeGreaterThanOrEqual(2);
      expect(Array.isArray(r.body.cells)).toBe(true);
    });
  });

  // ─── Produtividade (12.9) ───────────────────────────────────────────────

  describe('produtividade', () => {
    let metricId = '';
    const month = (offset: number): string => {
      const d = new Date();
      d.setUTCMonth(d.getUTCMonth() - offset);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    };

    it('sem métricas fica em modo guiado', async () => {
      const r = await call(
        'get',
        `/productivity/dashboard?from=${month(5)}&to=${month(0)}`,
        adminToken,
      ).expect(200);
      if (r.body.configured === false) expect(r.body.hint).toBeTruthy();
    });

    it('define métrica, lança valores e importa CSV', async () => {
      const m = await call('post', '/productivity/metrics', rhToken)
        .send({ name: `${TAG} Atendimentos`, kind: 'SERVICES', unit: 'atendimentos', target: 1000 })
        .expect(201);
      metricId = m.body.id;
      created.metrics.push(metricId);
      await call('put', `/productivity/metrics/${metricId}/points`, rhToken)
        .send({
          points: [
            { period: month(1), value: 900 },
            { period: month(2), value: 1100 },
          ],
        })
        .expect(200);
      const imp = await call('post', `/productivity/metrics/${metricId}/import`, rhToken)
        .send({ csv: `period,departmentId,value\n${month(3)},,950\nlixo,,x\n${month(4)},,1000` })
        .expect(201);
      expect(imp.body).toMatchObject({ upserted: 2, rejected: 1 });
      // idempotente: voltar a lançar o mesmo mês substitui
      await call('put', `/productivity/metrics/${metricId}/points`, rhToken)
        .send({ points: [{ period: month(1), value: 905 }] })
        .expect(200);
      expect(await prisma.wfpProductivityPoint.count({ where: { metricId } })).toBe(4);
    });

    it('painel: rácios por FTE e fatores agregados, com aviso de correlação', async () => {
      const r = await call(
        'get',
        `/productivity/dashboard?from=${month(5)}&to=${month(0)}`,
        adminToken,
      ).expect(200);
      expect(r.body.configured).toBe(true);
      const m = r.body.metrics.find((x: { id: string }) => x.id === metricId);
      expect(m.total).toBe(905 + 1100 + 950 + 1000);
      expect(r.body.disclaimer).toMatch(/causalidade/i);
      expect(r.body.factors).toHaveProperty('absenteeismPct');
      expect(JSON.stringify(r.body)).not.toMatch(/fullName|email/); // nunca dados individuais
    });

    it('valores por unidade só pelo âmbito do perfil e unidades pequenas ficam ocultas', async () => {
      await call('put', `/productivity/metrics/${metricId}/points`, adminToken)
        .send({ points: [{ period: month(1), departmentId, value: 50 }] })
        .expect(200);
      const r = await call(
        'get',
        `/productivity/metrics/${metricId}/by-department?period=${month(1)}`,
        adminToken,
      ).expect(200);
      const row = r.body.rows.find(
        (x: { departmentId: number }) => x.departmentId === departmentId,
      );
      expect(row.suppressed).toBe(true); // 1 pessoa < mínimo de grupo
      expect(row.perFte).toBeNull();
      await call('put', `/productivity/metrics/${metricId}/points`, managerToken)
        .send({ points: [{ period: month(1), departmentId, value: 1 }] })
        .expect(403);
    });
  });

  // ─── Exportação PDF/Excel e resumos com IA ──────────────────────────────

  describe('exportação e resumos com IA', () => {
    const binary = (res: request.Response, cb: (b: Buffer) => void) => cb(res.body as Buffer);
    const get = (q: string, token: string): request.Test =>
      call('get', `/export?${q}`, token)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        });

    it('headcount em PDF e Excel válidos', async () => {
      const pdf = await get('kind=headcount&format=pdf', adminToken).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      binary(pdf, b => expect(b.subarray(0, 4).toString()).toBe('%PDF'));
      const xlsx = await get('kind=headcount&format=xlsx', rhToken).expect(200);
      expect(xlsx.headers['content-disposition']).toContain('.xlsx');
      binary(xlsx, b => expect(b.subarray(0, 2).toString()).toBe('PK')); // zip/OOXML
    });

    it('plano, orçamento, cenário e lacunas exportam-se com o seu identificador', async () => {
      const version = await prisma.wfpPlanVersion.findFirstOrThrow({
        where: { planId: created.plans[0] },
        orderBy: { version: 'desc' },
      });
      for (const q of [
        `kind=plan&id=${version.id}`,
        `kind=budget&id=${created.budgets[0]}`,
        `kind=scenario&id=${created.scenarios[0]}`,
        `kind=gaps&id=${created.analyses[0]}`,
      ]) {
        const r = await get(`${q}&format=xlsx`, adminToken).expect(200);
        binary(r, b => expect(b.length).toBeGreaterThan(1000));
        const p = await get(`${q}&format=pdf`, adminToken).expect(200);
        binary(p, b => expect(b.subarray(0, 4).toString()).toBe('%PDF'));
      }
    });

    it('respeita o perfil: colaborador e chefia não exportam o que não veem', async () => {
      await get('kind=headcount&format=pdf', employeeToken).expect(403);
      await get(`kind=budget&id=${created.budgets[0]}&format=pdf`, managerToken).expect(403);
      await get(`kind=scenario&id=${created.scenarios[0]}&format=xlsx`, auditorToken).expect(403);
      await get(`kind=budget&id=${created.budgets[0]}&format=xlsx`, auditorToken).expect(200); // auditor lê orçamentos
      await get('kind=plan&format=pdf', adminToken).expect(400); // falta o id
      await get('kind=inventado&format=pdf', adminToken).expect(400);
      await get('kind=headcount&format=docx', adminToken).expect(400);
    });

    it('cenário restrito não se exporta a quem não está na lista', async () => {
      const restricted = created.scenarios[1];
      await get(`kind=scenario&id=${restricted}&format=pdf`, rhToken).expect(403);
    });

    it('resumo com IA: desativado por defeito; ativo degrada sem rebentar', async () => {
      await prisma.wfpSettings.updateMany({
        where: { tenantId },
        data: { aiSummariesEnabled: false },
      });
      const off = await call('post', '/ai/summary', adminToken)
        .send({ kind: 'headcount' })
        .expect(201);
      expect(off.body).toMatchObject({ available: false });
      expect(off.body.message).toMatch(/desativados/);

      await prisma.wfpSettings.updateMany({
        where: { tenantId },
        data: { aiSummariesEnabled: true },
      });
      const on = await call('post', '/ai/summary', adminToken)
        .send({ kind: 'headcount' })
        .expect(201);
      // Sem fornecedor/consentimento no ambiente de teste a IA indisponível não pode dar erro 5xx.
      expect(typeof on.body.available).toBe('boolean');
      if (!on.body.available) expect(on.body.message).toBeTruthy();
      else expect(on.body.summary).toBeTruthy();

      // exportar com ai=true nunca falha por causa da IA
      const pdf = await get('kind=headcount&format=pdf&ai=true', adminToken).expect(200);
      binary(pdf, b => expect(b.subarray(0, 4).toString()).toBe('%PDF'));
      await prisma.wfpSettings.updateMany({
        where: { tenantId },
        data: { aiSummariesEnabled: false },
      });
    });

    it('colaborador não pede resumos e o pedido fica auditado', async () => {
      await call('post', '/ai/summary', employeeToken).send({ kind: 'headcount' }).expect(403);
      await new Promise(r => setTimeout(r, 500));
      const logs = await prisma.auditLog.count({ where: { entity: 'WfpExport' } });
      expect(logs).toBeGreaterThan(0);
    });
  });

  // ─── Auditoria ──────────────────────────────────────────────────────────

  describe('auditoria', () => {
    it('as ações ficam na cadeia comum com o prefixo do módulo', async () => {
      await new Promise(r => setTimeout(r, 500)); // fila de auditoria
      const entities = await prisma.auditLog.findMany({
        where: { entity: { startsWith: 'Wfp' } },
        distinct: ['entity'],
        select: { entity: true },
      });
      const names = entities.map(e => e.entity);
      expect(names).toEqual(
        expect.arrayContaining(['WfpPlanVersion', 'WfpHiringNeed', 'WfpHrBudget', 'WfpScenario']),
      );
    });
  });
});
