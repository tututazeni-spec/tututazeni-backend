// Testes da 16.12 com Prisma simulado: permissões, fluxo de revisão e regras de conteúdo.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { RiskDetectionService } from './risk.service';

const user = (id: number, role: string) => ({ id, role: { id: 1, name: role } }) as CurrentUserData;
const rh = user(7, 'RH');
const auditor = user(5, 'AUDITOR');
const colab = user(9, 'COLABORADOR');

const reviewers = (ids: { id: number }[]) =>
  jest.fn(async (q: { where?: { role?: unknown } }) => (q.where?.role ? ids : []));

function build(status = 'NEW') {
  const signal = { id: 's1', tenantId: 't1', status, assigneeId: null };
  const prisma = {
    aiRiskSignal: {
      findFirst: jest.fn().mockResolvedValue(signal),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn().mockResolvedValue({ ...signal }),
      create: jest.fn(),
      findUnique: jest.fn().mockResolvedValue(null),
    },
    aiRiskReview: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([]),
    },
    user: { findUnique: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
    employeeDocument: { findMany: jest.fn().mockResolvedValue([]) },
    criticalPosition: { findMany: jest.fn().mockResolvedValue([]) },
    supportTicket: { findMany: jest.fn().mockResolvedValue([]) },
    payrollRun: { findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const settings = {
    resolveTenantId: jest.fn().mockResolvedValue('t1'),
    get: jest.fn().mockResolvedValue({ killSwitch: false, minGroupSize: 5 }),
    getFeature: jest.fn().mockResolvedValue({ enabled: true, options: null }),
    updateFeature: jest.fn().mockResolvedValue({}),
  };
  const audit = { logEntity: jest.fn().mockResolvedValue(undefined) };
  const notifications = { send: jest.fn().mockResolvedValue({}) };
  const svc = new RiskDetectionService(
    prisma as never,
    settings as never,
    audit as never,
    notifications as never,
  );
  return { svc, prisma, settings, audit, notifications };
}

describe('16.12 RiskDetectionService', () => {
  it('colaborador não vê sinais; auditor vê mas não decide', async () => {
    const { svc } = build();
    await expect(svc.list(colab, {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.list(auditor, {})).resolves.toBeDefined();
    await expect(svc.scan(auditor)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.review(auditor, 's1', { toStatus: 'IN_REVIEW' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('só RH/Admin podem ser responsáveis', async () => {
    const { svc, prisma } = build();
    prisma.user.findUnique.mockResolvedValue({ id: 2, role: { name: 'COLABORADOR' } });
    await expect(svc.assign(rh, 's1', { assigneeId: 2 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    prisma.user.findUnique.mockResolvedValue({ id: 8, role: { name: 'RH' } });
    await expect(svc.assign(rh, 's1', { assigneeId: 8 })).resolves.toBeDefined();
  });

  it('não permite saltar estados (Novo → Confirmado)', async () => {
    const { svc } = build('NEW');
    await expect(
      svc.review(rh, 's1', { toStatus: 'CONFIRMED', comment: 'ok' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('decisão exige comentário e regista a revisão e a auditoria', async () => {
    const { svc, prisma, audit } = build('IN_REVIEW');
    await expect(svc.review(rh, 's1', { toStatus: 'FALSE_POSITIVE' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await svc.review(rh, 's1', { toStatus: 'FALSE_POSITIVE', comment: 'Evento conhecido' });
    expect(prisma.aiRiskReview.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ fromStatus: 'IN_REVIEW', toStatus: 'FALSE_POSITIVE' }),
      }),
    );
    expect(audit.logEntity).toHaveBeenCalledWith(7, 'REVIEW', 'AiRiskSignal', 's1', {
      from: 'IN_REVIEW',
      to: 'FALSE_POSITIVE',
    });
  });

  it('recusa dados clínicos ou disciplinares na revisão', async () => {
    const { svc } = build('IN_REVIEW');
    await expect(
      svc.review(rh, 's1', {
        toStatus: 'CONFIRMED',
        comment: 'Tem baixa médica e processo disciplinar',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('sinal inexistente → 404', async () => {
    const { svc, prisma } = build();
    prisma.aiRiskSignal.findFirst.mockResolvedValue(null);
    await expect(svc.detail(rh, 'x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scan cria sinais de documentos e não repete decisões humanas do mesmo período', async () => {
    const { svc, prisma } = build();
    prisma.employeeDocument.findMany.mockResolvedValue([
      { type: 'Contrato', expiresAt: new Date(Date.now() - 86_400_000) },
      { type: 'Contrato', expiresAt: new Date(Date.now() + 5 * 86_400_000) },
    ]);
    const r = await svc.scan(rh);
    expect(r).toMatchObject({ ok: true, created: 1 });
    expect(prisma.aiRiskSignal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ type: 'DOC_EXPIRY', category: 'CONFORMIDADE' }),
      }),
    );
    prisma.aiRiskSignal.findUnique.mockResolvedValue({ id: 'old', status: 'FALSE_POSITIVE' });
    prisma.aiRiskSignal.create.mockClear();
    const r2 = await svc.scan(rh);
    expect(r2).toMatchObject({ created: 0, skipped: 1 });
    expect(prisma.aiRiskSignal.create).not.toHaveBeenCalled();
  });

  it('tipo desactivado não gera sinais', async () => {
    const { svc, prisma, settings } = build();
    settings.getFeature.mockResolvedValue({ enabled: true, options: { disabled: ['DOC_EXPIRY'] } });
    prisma.employeeDocument.findMany.mockResolvedValue([
      { type: 'Contrato', expiresAt: new Date(Date.now() - 1000) },
    ]);
    const r = await svc.scan(rh);
    expect(r).toMatchObject({ created: 0 });
  });

  it('funcionalidade inactiva bloqueia o scan', async () => {
    const { svc, settings } = build();
    settings.getFeature.mockResolvedValue({ enabled: false, options: null });
    await expect(svc.scan(rh)).resolves.toMatchObject({ ok: false, status: 'BLOCKED' });
  });

  it('pedidos de suporte fora do prazo geram um sinal agregado de processos', async () => {
    const { svc, prisma } = build();
    prisma.supportTicket.findMany.mockResolvedValue([
      { priority: 'HIGH', firstResponseDueAt: new Date(Date.now() - 3_600_000) },
      { priority: 'LOW', firstResponseDueAt: new Date(Date.now() + 1_000_000) },
    ]);
    await svc.scan(rh);
    expect(prisma.aiRiskSignal.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: 'SLA_AT_RISK',
          category: 'PROCESSOS',
          severity: 'HIGH',
        }),
      }),
    );
  });

  it('variação grande da folha e recibos duplicados geram sinais sem identificar pessoas', async () => {
    const { svc, prisma } = build();
    prisma.payrollRun.findMany.mockResolvedValue([
      { id: 2, period: '2026-11', totalGross: 150 },
      { id: 1, period: '2026-10', totalGross: 100 },
    ]);
    prisma.$queryRaw.mockImplementation(async (q: { strings?: string[] }) =>
      (q.strings ?? []).join('').includes('duplicate') ||
      (q.strings ?? []).join('').includes('HAVING COUNT(*) > 1')
        ? [{ runs: 1n, extra: 3n }]
        : [],
    );
    await svc.scan(rh);
    const types = prisma.aiRiskSignal.create.mock.calls.map(
      (c: { data: { type: string; data: unknown }[] }[]) =>
        (c[0] as unknown as { data: { type: string } }).data.type,
    );
    expect(types.filter((t: string) => t === 'PAYROLL_ANOMALY')).toHaveLength(2);
    const payloads = JSON.stringify(prisma.aiRiskSignal.create.mock.calls);
    expect(payloads).not.toMatch(/userId|fullName|email/);
  });

  it('acessos incomuns devolvem só contagens', async () => {
    const { svc, prisma } = build();
    prisma.$queryRaw.mockImplementation(async (q: { strings?: string[] }) =>
      (q.strings ?? []).join('').includes('PayslipAccessLog') ? [{ viewers: 2n, peak: 80n }] : [],
    );
    await svc.scan(rh);
    const call = prisma.aiRiskSignal.create.mock.calls.find(
      (c: unknown[]) => (c[0] as { data: { type: string } }).data.type === 'UNUSUAL_ACCESS',
    );
    expect(call).toBeDefined();
    expect((call?.[0] as { data: { data: object } }).data.data).toEqual({
      users: 2,
      peakPayslips: 80,
      threshold: 30,
    });
  });

  it('notifica RH/Admin (texto genérico) quando há novos sinais altos ou críticos', async () => {
    const { svc, prisma, notifications } = build();
    prisma.user.findMany = reviewers([{ id: 7 }, { id: 8 }]);
    prisma.supportTicket.findMany.mockResolvedValue([
      { priority: 'CRITICAL', firstResponseDueAt: new Date(Date.now() - 3_600_000) },
    ]);
    const r = await svc.scan(rh);
    expect(r).toMatchObject({ notified: true });
    expect(notifications.send).toHaveBeenCalledTimes(2);
    const msg = JSON.stringify(notifications.send.mock.calls);
    expect(msg).toContain('AI_RISK_SIGNAL');
    expect(msg).not.toMatch(/SLA|suporte|Contrato/);
  });

  it('sem sinais altos não há notificação; falha ao notificar não bloqueia', async () => {
    const quiet = build();
    await quiet.svc.scan(rh);
    expect(quiet.notifications.send).not.toHaveBeenCalled();
    const failing = build();
    failing.prisma.user.findMany = reviewers([{ id: 7 }]);
    failing.prisma.supportTicket.findMany.mockResolvedValue([
      { priority: 'CRITICAL', firstResponseDueAt: new Date(Date.now() - 3_600_000) },
    ]);
    failing.notifications.send.mockRejectedValue(new Error('smtp'));
    await expect(failing.svc.scan(rh)).resolves.toMatchObject({ ok: true });
  });

  it('confirmar avisa o responsável (se não for quem decide); outros estados não avisam', async () => {
    const { svc, prisma, notifications } = build('IN_REVIEW');
    prisma.aiRiskSignal.findFirst.mockResolvedValue({
      id: 's1',
      tenantId: 't1',
      status: 'IN_REVIEW',
      assigneeId: 8,
    });
    await svc.review(rh, 's1', { toStatus: 'CONFIRMED', comment: 'ok' });
    expect(notifications.send).toHaveBeenCalledWith(expect.objectContaining({ userId: 8 }));
    notifications.send.mockClear();
    prisma.aiRiskSignal.findFirst.mockResolvedValue({
      id: 's1',
      tenantId: 't1',
      status: 'IN_REVIEW',
      assigneeId: 8,
    });
    await svc.review(rh, 's1', { toStatus: 'FALSE_POSITIVE', comment: 'ok' });
    expect(notifications.send).not.toHaveBeenCalled();
  });
});
