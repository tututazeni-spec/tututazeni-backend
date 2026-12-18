import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../../../src/app.module';
import { PrismaService } from '../../../src/prisma/prisma.service';
import { PayrollCalculationService } from '../../../src/payroll/payroll-calculation.service';
import { OvertimeService } from '../../../src/attendance/overtime/overtime.service';
import { getToken, INT_CREDENTIALS } from '../helpers/auth.helper';

/**
 * Ponte Assiduidade → Folha de salários e Dashboard RH, de ponta a ponta contra um Postgres real.
 *
 * Fluxo: horário atribuído → mês anterior sem marcações (faltas) + horas extra aprovadas a
 * pagamento → fecho do período → a folha (`PayrollCalculationService`) vê as faltas e as horas
 * extra, com a MAJORAÇÃO que a assiduidade calculou → reabertura retira tudo da folha.
 * O colaborador é o utilizador RH, para não colidir com a atribuição do outro spec de assiduidade.
 */
const BASE = '/time-attendance';
const ymd = (d: Date) => d.toISOString().slice(0, 10);

function previousMonth(): { from: string; to: string; period: string } {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  return { from: ymd(start), to: ymd(end), period: ymd(start).slice(0, 7) };
}

/** Primeira terça-feira do mês (dia útil, nunca feriado fixo nacional). */
function firstTuesday(from: string): string {
  const d = new Date(`${from}T00:00:00Z`);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return ymd(d);
}

describe('Ponte Assiduidade → Folha / Dashboard RH', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let payroll: PayrollCalculationService;
  let adminToken: string;
  let rhToken: string;
  let employeeToken: string;
  let subjectId: number;
  let tenantId: string;
  let closeId: string;
  let overtimeRequestId: string;
  const { from, to, period } = previousMonth();

  const http = () => request(app.getHttpServer());
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });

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
    payroll = app.get(PayrollCalculationService);
    adminToken = await getToken(app.getHttpServer(), 'admin');
    rhToken = await getToken(app.getHttpServer(), 'rh');
    employeeToken = await getToken(app.getHttpServer(), 'employee');

    subjectId = (
      await prisma.user.findUniqueOrThrow({
        where: { email: INT_CREDENTIALS.rh.email },
        select: { id: true },
      })
    ).id;
    // Garante a linha de definições (e o tenantId) antes de escrever directamente na BD.
    await http().get(`${BASE}/settings`).set(as(adminToken)).expect(200);
    tenantId = (await prisma.attSettings.findFirstOrThrow()).tenantId;
    await cleanup(); // estado deixado por execuções anteriores (inclusive falhadas)
  });

  /**
   * Limpeza idempotente (chamada antes e depois): esta BD não é reposta entre execuções, e um fecho
   * ou dia bloqueado esquecido faz o teste seguinte falhar com «Já existe um fecho». Filhos antes
   * de pais (FK RESTRICT); nunca por `userId` de logs de acesso.
   */
  async function cleanup() {
    await prisma.userAttendance.deleteMany({ where: { notes: { startsWith: 'ATT_CLOSE:' } } });
    await prisma.overtimeRecord.deleteMany({ where: { reason: { startsWith: 'ATT_CLOSE:' } } });
    await prisma.attOvertimeRequest.deleteMany({ where: { reason: 'integração-ponte-folha' } });
    await prisma.attPeriodClose.deleteMany({
      where: { startDate: new Date(`${from}T00:00:00Z`), endDate: new Date(`${to}T00:00:00Z`) },
    });
    await prisma.attDay.deleteMany({ where: { userId: subjectId } });
    const schedules = await prisma.attSchedule.findMany({
      where: { name: { startsWith: 'Ponte folha' } },
      select: { id: true },
    });
    const ids = schedules.map(x => x.id);
    await prisma.attScheduleAssignment.deleteMany({ where: { scheduleId: { in: ids } } });
    await prisma.attScheduleDay.deleteMany({ where: { scheduleId: { in: ids } } });
    await prisma.attSchedule.deleteMany({ where: { id: { in: ids } } });
    await prisma.employeeCompensation.deleteMany({
      where: { userId: subjectId, bankName: 'integração-ponte-folha' },
    });
  }

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      await app.close();
    }
  });

  // ─── Preparação ──────────────────────────────────────────────────────────────────────
  it('prepara: horário Seg–Sex 8h–17h atribuído ao colaborador desde o início do ano', async () => {
    const days = [0, 1, 2, 3, 4, 5, 6].map(weekday =>
      weekday >= 1 && weekday <= 5
        ? {
            weekday,
            isWorkday: true,
            startTime: '08:00',
            endTime: '17:00',
            breakStart: '12:00',
            breakEnd: '13:00',
          }
        : { weekday, isWorkday: false },
    );
    const created = await http()
      .post(`${BASE}/schedules`)
      .set(as(adminToken))
      .send({ name: `Ponte folha ${Date.now()}`, type: 'FIXED', validFrom: '2026-01-01', days })
      .expect(201);
    const assigned = await http()
      .post(`${BASE}/schedules/assignments`)
      .set(as(adminToken))
      .send({
        scheduleId: created.body.id,
        targets: [{ scope: 'USER', scopeRefId: subjectId }],
        startDate: '2026-01-01',
        reason: 'Teste de integração — ponte para a folha',
      });
    expect([200, 201]).toContain(assigned.status);
  });

  it('prepara: remuneração base e um pedido de horas extra aprovado a pagamento (feriado ×2,5)', async () => {
    const comp = await prisma.employeeCompensation.create({
      data: {
        userId: subjectId,
        baseSalary: 640_000,
        countryCode: 'AO',
        bankName: 'integração-ponte-folha',
      },
    });
    expect(comp.id).toBeGreaterThan(0);

    const ot = await prisma.attOvertimeRequest.create({
      data: {
        tenantId,
        userId: subjectId,
        date: new Date(`${firstTuesday(from)}T00:00:00Z`),
        minutes: 120,
        dayType: 'HOLIDAY',
        target: 'PAYMENT',
        reason: 'integração-ponte-folha',
        status: 'APPROVED',
        rate: 2.5,
      },
    });
    overtimeRequestId = ot.id;
  });

  // ─── Fecho → folha ───────────────────────────────────────────────────────────────────
  it('apuramento do mês anterior marca faltas injustificadas nos dias úteis sem marcações', async () => {
    await http()
      .post(`${BASE}/records/recalculate`)
      .set(as(adminToken))
      .send({ from, to, userId: subjectId })
      .expect(res => expect([200, 201]).toContain(res.status));
    const unpaid = await prisma.attDay.count({
      where: { tenantId, userId: subjectId, unpaidAbsence: true },
    });
    expect(unpaid).toBeGreaterThan(0);
  });

  it('a pré-visualização do fecho não tem impedimentos', async () => {
    const res = await http()
      .get(`${BASE}/records/closes/preview?from=${from}&to=${to}`)
      .set(as(adminToken))
      .expect(200);
    expect(res.body.blockers).toEqual([]);
    expect(res.body.canClose).toBe(true);
  });

  it('só o RH/admin fecha o período: colaborador → 403', async () => {
    await http()
      .post(`${BASE}/records/closes`)
      .set(as(employeeToken))
      .send({ from, to })
      .expect(403);
  });

  it('se o envio para a folha falhar, o fecho é desfeito por completo e pode repetir-se', async () => {
    const overtime = app.get(OvertimeService);
    const spy = jest
      .spyOn(overtime, 'syncToPayroll')
      .mockRejectedValueOnce(new Error('falha simulada no envio'));
    const res = await http()
      .post(`${BASE}/records/closes`)
      .set(as(adminToken))
      .send({ from, to, acceptIncomplete: true });
    spy.mockRestore();
    expect(res.status).toBeGreaterThanOrEqual(500);

    // Nada ficou para trás: sem fecho, sem dias bloqueados, sem linhas na folha.
    const range = {
      startDate: new Date(`${from}T00:00:00Z`),
      endDate: new Date(`${to}T00:00:00Z`),
    };
    expect(await prisma.attPeriodClose.count({ where: range })).toBe(0);
    expect(await prisma.attDay.count({ where: { userId: subjectId, locked: true } })).toBe(0);
    expect(
      await prisma.userAttendance.count({ where: { notes: { startsWith: 'ATT_CLOSE:' } } }),
    ).toBe(0);
    expect(
      await prisma.overtimeRecord.count({ where: { reason: { startsWith: 'ATT_CLOSE:' } } }),
    ).toBe(0);
    const req = await prisma.attOvertimeRequest.findUniqueOrThrow({
      where: { id: overtimeRequestId },
    });
    expect(req.payrollCloseId).toBeNull();
  });

  it('fechar o período envia faltas e horas extra para a folha', async () => {
    const res = await http()
      .post(`${BASE}/records/closes`)
      .set(as(adminToken))
      .send({ from, to, acceptIncomplete: true });
    expect([200, 201]).toContain(res.status);
    closeId = res.body.id;
    expect(res.body.payrollSynced).toBe(true);
    expect(res.body.payrollOvertimeRequests).toBe(1);

    const days = await prisma.attDay.findMany({
      where: { tenantId, userId: subjectId, unpaidAbsence: true },
      select: { date: true, locked: true },
    });
    expect(days.every(d => d.locked)).toBe(true);
    const bridged = await prisma.userAttendance.count({
      where: { userId: subjectId, notes: `ATT_CLOSE:${closeId}`, status: 'ABSENT' },
    });
    expect(bridged).toBe(days.length);
    expect(
      await prisma.overtimeRecord.count({
        where: { reason: `ATT_CLOSE:${closeId}|${overtimeRequestId}`, status: 'APPROVED' },
      }),
    ).toBe(1);
  });

  it('um segundo fecho que cubra o mesmo período é recusado (sem duplicar na folha)', async () => {
    await http().post(`${BASE}/records/closes`).set(as(adminToken)).send({ from, to }).expect(409);
  });

  it('a folha lê as faltas e as horas extra do fecho, com a majoração da assiduidade', async () => {
    const inputs = await payroll.gatherInputs(subjectId, period);
    const unpaid = await prisma.attDay.count({
      where: { tenantId, userId: subjectId, unpaidAbsence: true },
    });
    expect(inputs.absenceDays).toBe(unpaid);
    expect(inputs.overtimeHours).toBe(2);
    // Antes da correcção a folha ignorava a majoração e pagava sempre ×1,5.
    expect(inputs.overtimeRateMultiplier).toBe(2.5);
  });

  it('o recibo paga as horas extra com a majoração do tipo de dia', async () => {
    const slip = await payroll.calculatePayslip(
      { countryCode: 'AO', taxYear: Number(period.slice(0, 4)), period, scope: {} },
      { id: subjectId },
    );
    const inputs = await payroll.gatherInputs(subjectId, period);
    const hourly = 640_000 / (inputs.workingDaysInMonth * 8);
    expect(Number(slip.data.overtime)).toBeCloseTo(2 * hourly * 2.5, 1);
  });

  // ─── Reabertura ──────────────────────────────────────────────────────────────────────
  it('reabertura exige pedido do RH e aprovação de outro: o requerente não aprova → 403', async () => {
    await http()
      .post(`${BASE}/records/closes/${closeId}/reopen-request`)
      .set(as(rhToken))
      .send({ reason: 'Correcção de teste' })
      .expect(res => expect([200, 201]).toContain(res.status));
    // O RH não é ADMIN: não pode decidir.
    await http()
      .post(`${BASE}/records/closes/${closeId}/reopen-decision`)
      .set(as(rhToken))
      .send({ approve: true })
      .expect(403);
  });

  it('aprovada a reabertura, a folha deixa de ver faltas e horas extra desse fecho', async () => {
    await http()
      .post(`${BASE}/records/closes/${closeId}/reopen-decision`)
      .set(as(adminToken))
      .send({ approve: true })
      .expect(res => expect([200, 201]).toContain(res.status));

    const inputs = await payroll.gatherInputs(subjectId, period);
    expect(inputs.absenceDays).toBe(0);
    expect(inputs.overtimeHours).toBe(0);
    expect(inputs.overtimeRateMultiplier).toBeUndefined();

    const req = await prisma.attOvertimeRequest.findUniqueOrThrow({
      where: { id: overtimeRequestId },
    });
    expect(req.payrollCloseId).toBeNull();
    const locked = await prisma.attDay.count({
      where: { tenantId, userId: subjectId, locked: true },
    });
    expect(locked).toBe(0);
  });

  it('depois de reaberto, o período pode voltar a fechar e a folha volta a ver os valores', async () => {
    const res = await http()
      .post(`${BASE}/records/closes`)
      .set(as(adminToken))
      .send({ from, to, acceptIncomplete: true });
    expect([200, 201]).toContain(res.status);
    closeId = res.body.id; // o afterAll limpa o fecho novo
    const inputs = await payroll.gatherInputs(subjectId, period);
    expect(inputs.overtimeHours).toBe(2);
    expect(inputs.overtimeRateMultiplier).toBe(2.5);
  });

  // ─── Dashboard RH ────────────────────────────────────────────────────────────────────
  describe('Dashboard RH — painel Presenças', () => {
    it('colaborador marca o ponto e aparece no painel em tempo real', async () => {
      const punch = await http()
        .post(`${BASE}/clock/punch`)
        .set(as(employeeToken))
        .send({ source: 'WEB' });
      // Pode já ter marcado noutro spec: 4xx de «já marcou» também é válido para este teste.
      expect(punch.status).toBeLessThan(500);

      const res = await http().get('/dashboard-rh/attendance').set(as(adminToken)).expect(200);
      expect(res.body.kpis).toEqual(
        expect.objectContaining({
          totalPresent: expect.any(Number),
          totalAbsent: expect.any(Number),
          totalLate: expect.any(Number),
          checkedInNow: expect.any(Number),
          pendingJustifications: expect.any(Number),
          pendingOvertime: expect.any(Number),
          attendanceRate: expect.any(Number),
        }),
      );
      // O painel moderno (apuramento) devolve a data no fuso do tenant e as listas.
      expect(res.body.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Array.isArray(res.body.presentList)).toBe(true);
    });

    it('o painel conta como pendentes os pedidos de horas extra por decidir', async () => {
      const before = (await http().get('/dashboard-rh/attendance').set(as(adminToken)).expect(200))
        .body.kpis.pendingOvertime as number;
      const pending = await prisma.attOvertimeRequest.create({
        data: {
          tenantId,
          userId: subjectId,
          date: new Date(`${to}T00:00:00Z`),
          minutes: 30,
          reason: 'integração-ponte-folha',
          status: 'PENDING',
        },
      });
      const after = (await http().get('/dashboard-rh/attendance').set(as(adminToken)).expect(200))
        .body.kpis.pendingOvertime as number;
      expect(after).toBe(before + 1);
      await prisma.attOvertimeRequest.delete({ where: { id: pending.id } });
    });

    it('colaborador não acede ao painel → 403', async () => {
      await http().get('/dashboard-rh/attendance').set(as(employeeToken)).expect(403);
    });
  });
});
