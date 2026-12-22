// Testes unitários da lógica de decisão e de confidencialidade da aba 11.3.
// O acesso a campos Prisma reais é coberto pela suite de integração (regra 11).
import { ForbiddenException } from '@nestjs/common';
import { LrCaseRole, LrOccurrenceStatus, LrTriageDecision } from '@prisma/client';
import { LrOccurrencesService, suppress, triageOutcome } from './lr-occurrences.service';
import { CurrentUserData } from '../../common/types/current-user';

const user = (name: string, id = 1): CurrentUserData =>
  ({ id, email: 'x@y.z', active: true, roleId: 1, role: { id: 1, name } }) as CurrentUserData;

describe('triageOutcome', () => {
  it('só registo fecha a ocorrência', () => {
    expect(triageOutcome(LrTriageDecision.RECORD_ONLY).status).toBe(LrOccurrenceStatus.CLOSED);
  });
  it('acompanhamento fica em monitorização, sem destino', () => {
    expect(triageOutcome(LrTriageDecision.FOLLOW_UP)).toEqual({
      status: LrOccurrenceStatus.MONITORING,
      forwardedToType: null,
    });
  });
  it.each([
    [LrTriageDecision.CONFLICT, 'CONFLICT'],
    [LrTriageDecision.DISCIPLINARY, 'DISCIPLINARY'],
    [LrTriageDecision.COMPLAINT, 'COMPLAINT'],
  ])('%s encaminha para %s', (decision, target) => {
    const out = triageOutcome(decision);
    expect(out.status).toBe(LrOccurrenceStatus.FORWARDED);
    expect(out.forwardedToType).toBe(target);
  });
  it('Saúde e Segurança encaminha sem aba de destino neste módulo', () => {
    expect(triageOutcome(LrTriageDecision.SAFETY)).toEqual({
      status: LrOccurrenceStatus.FORWARDED,
      forwardedToType: null,
    });
  });
});

describe('suppress (grupos pequenos)', () => {
  it('funde grupos abaixo do mínimo em "Outros" quando somam o mínimo', () => {
    const out = suppress(
      [
        { label: 'A', count: 9 },
        { label: 'B', count: 3 },
        { label: 'C', count: 2 },
      ],
      5,
    );
    expect(out).toEqual([
      { label: 'A', count: 9 },
      { label: 'Outros', count: 5 },
    ]);
  });
  it('oculta o resto se continuar abaixo do mínimo (evita identificar pessoas)', () => {
    expect(
      suppress(
        [
          { label: 'A', count: 9 },
          { label: 'B', count: 2 },
        ],
        5,
      ),
    ).toEqual([{ label: 'A', count: 9 }]);
  });
});

describe('LrOccurrencesService — confidencialidade', () => {
  const occ = { id: 'o1', tenantId: 't', status: LrOccurrenceStatus.REPORTED };
  const build = (grant: { role: LrCaseRole } | null) => {
    const prisma = { lrOccurrence: { findFirst: jest.fn().mockResolvedValue(occ) } };
    const access = { findActive: jest.fn().mockResolvedValue(grant) };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };
    const settings = { resolveTenantId: jest.fn().mockResolvedValue('t') };
    const svc = new LrOccurrencesService(
      prisma as never,
      settings as never,
      access as never,
      audit as never,
    );
    return { svc, audit };
  };

  it('RH sem acesso e ocorrência já triada não vê o caso só pelo perfil', async () => {
    const { svc, audit } = build(null);
    // força estado não-REPORTED: fora da fila de triagem
    (
      svc as never as { prisma: { lrOccurrence: { findFirst: jest.Mock } } }
    ).prisma.lrOccurrence.findFirst.mockResolvedValue({
      ...occ,
      status: LrOccurrenceStatus.MONITORING,
    });
    await expect(svc.findOne(user('RH', 7), 'o1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.log).toHaveBeenCalledWith(7, 'DENIED', 'LrCaseRead', 'o1', expect.anything());
  });

  it('colaborador sem acesso nunca vê, mesmo em REPORTED (a fila é só de Admin/RH)', async () => {
    const { svc } = build(null);
    await expect(svc.findOne(user('COLABORADOR', 9), 'o1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('a fila de triagem recusa quem não é Admin/RH', async () => {
    const { svc } = build(null);
    await expect(svc.queue(user('GESTOR'))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('o auditor não escreve', async () => {
    const { svc } = build(null);
    await expect(
      svc.create(user('AUDITOR'), {
        typeId: 'x',
        occurredAt: new Date(),
        description: 'descricao factual',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
