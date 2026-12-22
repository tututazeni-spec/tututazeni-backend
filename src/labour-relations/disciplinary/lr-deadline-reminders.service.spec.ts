// Lembretes de prazo via Automação: o que se emite, a quem, e que não se repete.
import { LrDeadlineKind } from '@prisma/client';
import { LrDeadlineRemindersService } from './lr-deadline-reminders.service';

const NOW = new Date('2027-03-10T07:00:00.000Z');
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000);

const baseCase = {
  id: 'c1',
  tenantId: 't1',
  seq: 12,
  employeeId: 50,
  instructorId: 20,
  decisionMakerId: 30,
};

const deadline = (over: Record<string, unknown> = {}) => ({
  id: 'd1',
  caseId: 'c1',
  kind: LrDeadlineKind.CHARGE_RESPONSE,
  dueAt: day(2),
  reminderSentAt: null,
  overdueNotifiedAt: null,
  case: baseCase,
  ...over,
});

function build(rows: ReturnType<typeof deadline>[], triggerImpl?: jest.Mock) {
  const prisma = {
    lrDisciplinaryDeadline: {
      findMany: jest.fn().mockResolvedValue(rows),
      update: jest.fn().mockResolvedValue({}),
    },
    lrCaseAccess: { findFirst: jest.fn().mockResolvedValue({ userId: 1 }) },
  };
  const settings = {
    resolveTenantId: jest.fn().mockResolvedValue('t1'),
    get: jest.fn().mockResolvedValue({ reminderDaysBeforeDue: 3 }),
  };
  const automation = { triggerEvent: triggerImpl ?? jest.fn().mockResolvedValue({}) };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const svc = new LrDeadlineRemindersService(
    prisma as never,
    settings as never,
    automation as never,
    audit as never,
  );
  return { svc, prisma, automation, audit };
}

describe('LrDeadlineRemindersService.run', () => {
  it('emite «a terminar» para prazos dentro da janela e marca o aviso', async () => {
    const { svc, automation, prisma } = build([deadline()]);
    const out = await svc.run(NOW);
    expect(out).toEqual({ approaching: 1, overdue: 0, failed: 0 });
    const ev = automation.triggerEvent.mock.calls[0][0];
    expect(ev.event).toBe('labour.deadline_approaching');
    expect(ev.eventId).toBe(`lr.deadline.approaching:d1:${day(2).getTime()}`);
    expect(prisma.lrDisciplinaryDeadline.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { reminderSentAt: NOW },
    });
  });

  it('emite «ultrapassado» e marca também o aviso anterior como dado', async () => {
    const { svc, automation, prisma } = build([deadline({ dueAt: day(-1) })]);
    const out = await svc.run(NOW);
    expect(out.overdue).toBe(1);
    expect(automation.triggerEvent.mock.calls[0][0].event).toBe('labour.deadline_overdue');
    expect(prisma.lrDisciplinaryDeadline.update).toHaveBeenCalledWith({
      where: { id: 'd1' },
      data: { overdueNotifiedAt: NOW, reminderSentAt: NOW },
    });
  });

  it('o evento leva só referência e ids: nunca factos nem nomes; sem userId por omissão', async () => {
    const { svc, automation } = build([deadline()]);
    await svc.run(NOW);
    const ev = automation.triggerEvent.mock.calls[0][0];
    expect(ev.userId).toBeUndefined();
    expect(ev.module).toBe('LABOUR_RELATIONS');
    expect(ev.payload).toMatchObject({
      caseReference: 'PD-00012',
      deadlineLabel: 'Resposta à nota de culpa',
      ownerId: 1,
      assigneeId: 20,
      responsibleId: 30,
      daysLeft: 2,
    });
    const keys = Object.keys(ev.payload).join(',');
    expect(keys).not.toMatch(/name|facts|summary|description/i);
  });

  it('o colaborador visado só é destinatário nos prazos de defesa e de recurso', async () => {
    const { svc, automation } = build([
      deadline({ id: 'a', kind: LrDeadlineKind.CHARGE_RESPONSE }),
      deadline({ id: 'b', kind: LrDeadlineKind.APPEAL }),
      deadline({ id: 'c', kind: LrDeadlineKind.DECISION }),
      deadline({ id: 'd', kind: LrDeadlineKind.PRESCRIPTION }),
    ]);
    await svc.run(NOW);
    const targets = automation.triggerEvent.mock.calls.map(c => c[0].payload.targetUserId);
    expect(targets).toEqual([50, 50, undefined, undefined]);
  });

  it('se a Automação falhar, não marca e continua com os restantes', async () => {
    const trigger = jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue({});
    const { svc, prisma } = build([deadline({ id: 'x' }), deadline({ id: 'y' })], trigger);
    const out = await svc.run(NOW);
    expect(out).toEqual({ approaching: 1, overdue: 0, failed: 1 });
    expect(prisma.lrDisciplinaryDeadline.update).toHaveBeenCalledTimes(1);
    expect(prisma.lrDisciplinaryDeadline.update.mock.calls[0][0].where.id).toBe('y');
  });

  it('só consulta prazos abertos, não pausados, de processos não encerrados e ainda sem aviso', async () => {
    const { svc, prisma } = build([]);
    await svc.run(NOW);
    const where = prisma.lrDisciplinaryDeadline.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ doneAt: null, pausedAt: null });
    expect(where.case.status.notIn).toEqual(
      expect.arrayContaining(['CLOSED', 'ARCHIVED', 'VOIDED']),
    );
    expect(where.OR).toEqual([
      { overdueNotifiedAt: null, dueAt: { lt: NOW } },
      { reminderSentAt: null, dueAt: { gte: NOW, lte: day(3) } },
    ]);
  });

  it('duas execuções em simultâneo não duplicam: a segunda sai sem fazer nada', async () => {
    const { svc, prisma } = build([deadline()]);
    const [a, b] = await Promise.all([svc.run(NOW), svc.run(NOW)]);
    expect(a.approaching + b.approaching).toBe(1);
    expect(prisma.lrDisciplinaryDeadline.findMany).toHaveBeenCalledTimes(1);
  });

  it('auditoria só quando há ator e houve prazos', async () => {
    const { svc, audit } = build([deadline()]);
    await svc.run(NOW);
    expect(audit.log).not.toHaveBeenCalled();
    await svc.run(NOW, 9);
    expect(audit.log).toHaveBeenCalledWith(
      9,
      'EXECUTE',
      expect.any(String),
      'reminders',
      expect.anything(),
    );
  });
});
