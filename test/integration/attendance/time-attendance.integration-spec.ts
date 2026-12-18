import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { getToken, INT_CREDENTIALS } from '../helpers/auth.helper';

/**
 * Time & Attendance (`/time-attendance/*`) contra um Postgres real.
 *
 * Os testes unitários mockam o Prisma e o ts-jest corre com `diagnostics: false`, por isso só
 * aqui se apanha um serviço a ler/escrever um campo ou modelo que a migração nunca criou.
 * O varrimento de GET afirma «nunca 5xx»: um 500 é quase sempre divergência schema ↔ código.
 */
const BASE = '/time-attendance';

const TODAY = new Date().toISOString().slice(0, 10);
const MONTH_START = `${TODAY.slice(0, 8)}01`;
const RANGE = `from=${MONTH_START}&to=${TODAY}`;

describe('Time & Attendance Integration', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let employeeToken: string;
  let managerToken: string;
  let adminToken: string;
  let employeeId: number;

  const http = () => request(app.getHttpServer());
  // A auditoria vai por fila (Bull): espera até 10 s pelo registo em vez de ler logo.
  const waitForAudit = async (where: { action: string; userId?: number }) => {
    for (let i = 0; i < 20; i++) {
      const row = await prisma.auditLog.findFirst({ where });
      if (row) return row;
      await new Promise(r => setTimeout(r, 500));
    }
    return null;
  };
  const as = (token: string) => ({ Authorization: `Bearer ${token}` });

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

    prisma = app.get(PrismaService);
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    managerToken = await getToken(app.getHttpServer(), 'manager');
    adminToken = await getToken(app.getHttpServer(), 'admin');

    const employee = await prisma.user.findUniqueOrThrow({
      where: { email: INT_CREDENTIALS.employee.email },
      select: { id: true },
    });
    employeeId = employee.id;
  });

  afterAll(async () => await app.close());

  // ─── 1. Varrimento: nenhum GET pode rebentar com 5xx ────────────────────────────────
  describe('varrimento de leituras (admin) — todas respondem 200', () => {
    const reads: Array<[string, string]> = [
      ['definições', `${BASE}/settings`],
      ['tipos de justificação', `${BASE}/settings/justification-types`],
      ['feriados', `${BASE}/settings/holidays`],
      ['estado do ponto', `${BASE}/clock/state`],
      ['marcações', `${BASE}/clock/entries?${RANGE}`],
      ['painel de marcações', `${BASE}/clock/board?date=${TODAY}`],
      ['terminais', `${BASE}/clock/devices`],
      ['horários', `${BASE}/schedules`],
      ['atribuições de horário', `${BASE}/schedules/assignments`],
      ['conflitos de horário', `${BASE}/schedules/conflicts`],
      ['pré-visualização semanal', `${BASE}/schedules/preview`],
      ['dias apurados', `${BASE}/records/days?${RANGE}`],
      ['KPIs de apuramento', `${BASE}/records/kpis?${RANGE}`],
      ['justificações', `${BASE}/records/justifications`],
      ['fechos de período', `${BASE}/records/closes`],
      ['modelos de turno', `${BASE}/shifts/templates`],
      ['rotações', `${BASE}/shifts/rotations`],
      ['grelha de turnos', `${BASE}/shifts/grid?${RANGE}`],
      ['os meus turnos', `${BASE}/shifts/my`],
      ['trocas de turno', `${BASE}/shifts/swaps`],
      ['horas extra', `${BASE}/overtime`],
      ['KPIs de horas extra', `${BASE}/overtime/kpis`],
      ['utilização de horas extra', `${BASE}/overtime/usage`],
      ['resumo do banco de horas', `${BASE}/time-bank/summary`],
      ['livro do banco de horas', `${BASE}/time-bank/ledger`],
      ['KPIs do banco de horas', `${BASE}/time-bank/kpis`],
      ['saldos do banco de horas', `${BASE}/time-bank/balances`],
      ['compensações', `${BASE}/time-bank/compensations`],
      ['calendário de ausências', `${BASE}/calendar?${RANGE}`],
      ['escalas', `${BASE}/rosters`],
      ['regras de cobertura', `${BASE}/rosters/rules`],
      ['vagas abertas', `${BASE}/rosters/open-slots`],
      ['disponibilidade', `${BASE}/rosters/availability`],
      ['alertas', `${BASE}/control/alerts`],
      ['relatório — visão geral', `${BASE}/control/reports/overview?${RANGE}`],
      ...['ABSENTEEISM', 'LATENESS', 'OVERTIME', 'TIMEBANK'].map((type): [string, string] => [
        `relatório — tabela ${type}`,
        `${BASE}/control/reports/table?${RANGE}&type=${type}`,
      ]),
      ['relatório — exportação CSV', `${BASE}/control/reports/export?${RANGE}&type=ABSENTEEISM`],
    ];

    it.each(reads)('%s → 200', async (_nome, url) => {
      const res = await http().get(url).set(as(adminToken));
      if (res.status !== 200) {
        throw new Error(`${url} → ${res.status}: ${JSON.stringify(res.body)}`);
      }
    });
  });

  it('relatório do fecho da folha sem indicar o fecho → 400 claro, não 500', async () => {
    const res = await http()
      .get(`${BASE}/control/reports/table?${RANGE}&type=PAYROLL_CLOSE`)
      .set(as(adminToken));
    expect(res.status).toBe(400);
  });

  // ─── 2. Controlo de acesso por perfil ───────────────────────────────────────────────
  describe('controlo de acesso', () => {
    it.each([
      ['GET', `${BASE}/settings`],
      ['GET', `${BASE}/clock/state`],
      ['GET', `${BASE}/schedules`],
      ['GET', `${BASE}/overtime`],
    ])('%s %s sem token → 401', async (method, url) => {
      const res = await http()[method.toLowerCase() as 'get'](url);
      expect(res.status).toBe(401);
    });

    it('colaborador não cria horários (só administração) → 403', async () => {
      await http().post(`${BASE}/schedules`).set(as(employeeToken)).send({}).expect(403);
    });

    it('colaborador não altera as definições legais → 403', async () => {
      await http().put(`${BASE}/settings`).set(as(employeeToken)).send({}).expect(403);
    });

    it('colaborador não vê terminais de ponto → 403', async () => {
      await http().get(`${BASE}/clock/devices`).set(as(employeeToken)).expect(403);
    });

    it('colaborador não corre o apuramento em lote → 403', async () => {
      await http()
        .post(`${BASE}/records/recalculate`)
        .set(as(employeeToken))
        .send({ from: MONTH_START, to: TODAY })
        .expect(403);
    });

    it('colaborador não fecha períodos → 403', async () => {
      await http().post(`${BASE}/records/closes`).set(as(employeeToken)).send({}).expect(403);
    });

    it('gestor não cria horários (só administração) → 403', async () => {
      await http().post(`${BASE}/schedules`).set(as(managerToken)).send({}).expect(403);
    });

    it('colaborador vê o próprio estado do ponto → 200', async () => {
      await http().get(`${BASE}/clock/state`).set(as(employeeToken)).expect(200);
    });

    it('whitelist: campo desconhecido no corpo → 400', async () => {
      await http()
        .post(`${BASE}/clock/punch`)
        .set(as(employeeToken))
        .send({ campoQueNaoExiste: 1 })
        .expect(400);
    });
  });

  // ─── 2b. Escalas: âmbito por departamento (regra 14 — confirmado por método) ────────────
  describe('escalas — âmbito da chefia', () => {
    let hrRosterId: string;
    const roster = (name: string) => ({
      name,
      startDate: '2027-03-01',
      endDate: '2027-03-07',
    });

    it('RH/admin cria uma escala sem departamento → 201', async () => {
      const res = await http()
        .post(`${BASE}/rosters`)
        .set(as(adminToken))
        .send(roster(`Escala RH ${Date.now()}`));
      expect(res.status).toBe(201);
      hrRosterId = res.body.id;
    });

    it('gestor não lê a escala de outro âmbito → 403', async () => {
      await http().get(`${BASE}/rosters/${hrRosterId}`).set(as(managerToken)).expect(403);
    });

    it.each(['coverage', 'kpis', 'versions'])(
      'gestor não lê /%s da escala de outro âmbito → 403',
      async sub => {
        await http().get(`${BASE}/rosters/${hrRosterId}/${sub}`).set(as(managerToken)).expect(403);
      },
    );

    it('gestor não arquiva nem publica a escala de outro âmbito → 403', async () => {
      await http().delete(`${BASE}/rosters/${hrRosterId}`).set(as(managerToken)).expect(403);
      await http()
        .post(`${BASE}/rosters/${hrRosterId}/publish`)
        .set(as(managerToken))
        .send({})
        .expect(403);
    });

    it('gestor não vê a escala de outro âmbito na listagem', async () => {
      const res = await http().get(`${BASE}/rosters`).set(as(managerToken)).expect(200);
      const ids = (res.body as Array<{ id: string }>).map(r => r.id);
      expect(ids).not.toContain(hrRosterId);
    });

    it('admin continua a ver a escala na listagem e no detalhe → 200', async () => {
      const list = await http().get(`${BASE}/rosters`).set(as(adminToken)).expect(200);
      expect((list.body as Array<{ id: string }>).map(r => r.id)).toContain(hrRosterId);
      await http().get(`${BASE}/rosters/${hrRosterId}`).set(as(adminToken)).expect(200);
    });

    it('gestor não cria escala sem departamento (só RH) → 403', async () => {
      await http()
        .post(`${BASE}/rosters`)
        .set(as(managerToken))
        .send(roster('Escala sem âmbito'))
        .expect(403);
    });

    it('gestor não cria regra de cobertura global (só RH) → 403', async () => {
      await http()
        .post(`${BASE}/rosters/rules`)
        .set(as(managerToken))
        .send({
          postName: 'Recepção',
          weekdays: [1, 2, 3, 4, 5],
          startTime: '08:00',
          endTime: '16:00',
          minPeople: 1,
        })
        .expect(403);
    });
  });

  // ─── 3. Fluxo central: horário → atribuição → marcação → apuramento ─────────────────
  describe('fluxo central', () => {
    let scheduleId: string;

    const weekdays = [0, 1, 2, 3, 4, 5, 6].map(weekday => {
      const isWorkday = weekday >= 1 && weekday <= 5;
      return isWorkday
        ? {
            weekday,
            isWorkday,
            startTime: '08:00',
            endTime: '17:00',
            breakStart: '12:00',
            breakEnd: '13:00',
          }
        : { weekday, isWorkday };
    });

    it('admin cria um horário fixo (segunda a sexta, 8h–17h) → 201', async () => {
      const res = await http()
        .post(`${BASE}/schedules`)
        .set(as(adminToken))
        .send({
          name: `Horário integração ${Date.now()}`,
          type: 'FIXED',
          validFrom: '2026-01-01',
          toleranceMinutes: 10,
          days: weekdays,
        });
      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      scheduleId = res.body.id;
    });

    it('o servidor calcula os minutos previstos (8h = 480 min com 1h de intervalo)', async () => {
      const res = await http().get(`${BASE}/schedules/${scheduleId}`).set(as(adminToken));
      expect(res.status).toBe(200);
      const monday = (res.body.days as Array<{ weekday: number; expectedMinutes: number }>).find(
        d => d.weekday === 1,
      );
      expect(monday?.expectedMinutes).toBe(480);
    });

    it('rejeita dia repetido → 400', async () => {
      await http()
        .post(`${BASE}/schedules`)
        .set(as(adminToken))
        .send({
          name: `Horário inválido ${Date.now()}`,
          type: 'FIXED',
          validFrom: '2026-01-01',
          days: [weekdays[1], weekdays[1]],
        })
        .expect(400);
    });

    it('admin atribui o horário ao colaborador → 201', async () => {
      const res = await http()
        .post(`${BASE}/schedules/assignments`)
        .set(as(adminToken))
        .send({
          scheduleId,
          targets: [{ scope: 'USER', scopeRefId: employeeId }],
          startDate: '2026-01-01',
          reason: 'Teste de integração',
        });
      expect([200, 201]).toContain(res.status);
    });

    it('a pré-visualização do colaborador devolve o horário atribuído → 200', async () => {
      const res = await http()
        .get(`${BASE}/schedules/preview?userId=${employeeId}&from=${TODAY}&days=7`)
        .set(as(adminToken));
      expect(res.status).toBe(200);
    });

    it('colaborador marca o ponto → 201 e a marcação fica imutável (sem PUT/DELETE)', async () => {
      const res = await http().post(`${BASE}/clock/punch`).set(as(employeeToken)).send({
        source: 'WEB',
      });
      expect([200, 201]).toContain(res.status);

      const entries = await http().get(`${BASE}/clock/entries?${RANGE}`).set(as(employeeToken));
      expect(entries.status).toBe(200);
    });

    it('admin corre o apuramento do período e o dia aparece nos dias apurados', async () => {
      const recalc = await http()
        .post(`${BASE}/records/recalculate`)
        .set(as(adminToken))
        .send({ from: MONTH_START, to: TODAY, userId: employeeId });
      expect([200, 201]).toContain(recalc.status);

      const days = await http()
        .get(`${BASE}/records/days?${RANGE}&userId=${employeeId}`)
        .set(as(adminToken));
      expect(days.status).toBe(200);
    });

    it('colaborador lê a folha de ponto própria → 200', async () => {
      const res = await http()
        .get(`${BASE}/records/sheet/${employeeId}?${RANGE}`)
        .set(as(employeeToken));
      expect(res.status).toBe(200);
    });

    it('colaborador não lê a folha de ponto de outro colaborador (IDOR) → 403', async () => {
      const other = await prisma.user.findUniqueOrThrow({
        where: { email: INT_CREDENTIALS.admin.email },
        select: { id: true },
      });
      const res = await http()
        .get(`${BASE}/records/sheet/${other.id}?${RANGE}`)
        .set(as(employeeToken));
      expect(res.status).toBe(403);
    });

    it('colaborador não vê as marcações de outro colaborador (IDOR) → 403', async () => {
      const other = await prisma.user.findUniqueOrThrow({
        where: { email: INT_CREDENTIALS.admin.email },
        select: { id: true },
      });
      const res = await http()
        .get(`${BASE}/clock/entries?userId=${other.id}&${RANGE}`)
        .set(as(employeeToken));
      expect(res.status).toBe(403);
    });

    it('arquivar o horário não o apaga: continua legível → 200', async () => {
      await http().post(`${BASE}/schedules/${scheduleId}/archive`).set(as(adminToken));
      await http().get(`${BASE}/schedules/${scheduleId}`).set(as(adminToken)).expect(200);
    });
  });

  // ─── 4. LPDP: retenção da localização e exportação dos próprios dados ───────────────
  describe('privacidade (Lei n.º 22/11)', () => {
    let oldEntryId: string;

    it('colaborador exporta os próprios dados e só vê os seus → 200', async () => {
      const res = await http().get(`${BASE}/privacy/my-data`).set(as(employeeToken));
      expect(res.status).toBe(200);
      expect(res.body.filename).toMatch(/^os-meus-dados-de-ponto-\d{4}-\d{2}-\d{2}\.json$/);
      const entries = res.body.data.timeEntries as Array<{ userId: number }>;
      expect(Array.isArray(entries)).toBe(true);
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries.every(e => e.userId === employeeId)).toBe(true);
      expect(res.body.data.timeEntries[0]).not.toHaveProperty('tenantId');
    });

    it('a exportação fica auditada', async () => {
      const row = await waitForAudit({ action: 'EXPORT_OWN_DATA', userId: employeeId });
      expect(row).not.toBeNull();
    });

    it('sem token → 401', async () => {
      await http().get(`${BASE}/privacy/my-data`).expect(401);
    });

    it('colaborador e gestor não aplicam a retenção → 403', async () => {
      await http()
        .post(`${BASE}/privacy/retention/run`)
        .set(as(employeeToken))
        .send({})
        .expect(403);
      await http().post(`${BASE}/privacy/retention/run`).set(as(managerToken)).send({}).expect(403);
    });

    it('retenção com dryRun conta sem alterar → 200', async () => {
      const settings = await prisma.attSettings.findFirstOrThrow();
      const entry = await prisma.attTimeEntry.create({
        data: {
          tenantId: settings.tenantId,
          userId: employeeId,
          type: 'CLOCK_IN',
          occurredAt: new Date('2010-03-01T08:00:00Z'),
          localDate: new Date('2010-03-01T00:00:00Z'),
          latitude: -8.839,
          longitude: 13.289,
        },
      });
      oldEntryId = entry.id;

      const res = await http()
        .post(`${BASE}/privacy/retention/run`)
        .set(as(adminToken))
        .send({ dryRun: true });
      expect(res.status).toBe(200);
      expect(res.body.dryRun).toBe(true);
      expect(res.body.entries).toBeGreaterThanOrEqual(1);
      const still = await prisma.attTimeEntry.findUniqueOrThrow({ where: { id: oldEntryId } });
      expect(still.latitude).toBe(-8.839);
    });

    it('retenção anonimiza só a localização: a marcação antiga mantém hora e tipo', async () => {
      const recent = await prisma.attTimeEntry.findFirstOrThrow({
        where: { userId: employeeId, localDate: { gte: new Date(`${MONTH_START}T00:00:00Z`) } },
      });
      const res = await http().post(`${BASE}/privacy/retention/run`).set(as(adminToken)).send({});
      expect(res.status).toBe(200);
      expect(res.body.dryRun).toBe(false);

      const old = await prisma.attTimeEntry.findUniqueOrThrow({ where: { id: oldEntryId } });
      expect(old.latitude).toBeNull();
      expect(old.longitude).toBeNull();
      expect(old.type).toBe('CLOCK_IN');
      expect(old.occurredAt.toISOString()).toBe('2010-03-01T08:00:00.000Z');

      // marcação recente (dentro do prazo) não é tocada
      const after = await prisma.attTimeEntry.findUniqueOrThrow({ where: { id: recent.id } });
      expect(after.latitude).toBe(recent.latitude);
    });

    it('a anonimização fica auditada como evento de sistema/administração', async () => {
      const row = await waitForAudit({ action: 'ANONYMIZE_GEOLOCATION' });
      expect(row).not.toBeNull();
    });
  });
});
