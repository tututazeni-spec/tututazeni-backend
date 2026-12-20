// Testes da 16.12 com Prisma simulado: permissões, fluxo de revisão e regras de conteúdo.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { RiskDetectionService } from './risk.service';

const user = (id: number, role: string) => ({ id, role: { id: 1, name: role } }) as CurrentUserData;
const rh = user(7, 'RH');
const auditor = user(5, 'AUDITOR');
const colab = user(9, 'COLABORADOR');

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
  const svc = new RiskDetectionService(prisma as never, settings as never, audit as never);
  return { svc, prisma, settings, audit };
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
});
