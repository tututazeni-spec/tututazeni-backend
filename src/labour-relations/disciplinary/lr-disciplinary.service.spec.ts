// Testes de confidencialidade e das guardas do serviço disciplinar (11.2).
// Os campos Prisma reais são cobertos pela suite de integração (regra 11); aqui mocka-se o cliente.
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { LrCaseRole, LrDisciplinaryStatus as S } from '@prisma/client';
import { LrDisciplinaryService, caseRef, proposalWindow } from './lr-disciplinary.service';
import { CurrentUserData } from '../../common/types/current-user';

const user = (id: number, name = 'RH'): CurrentUserData =>
  ({ id, email: 'x@y.z', active: true, roleId: 1, role: { id: 1, name } }) as CurrentUserData;

interface CaseRow {
  id: string;
  tenantId: string;
  seq: number;
  status: S;
  employeeId: number;
  instructorId: number | null;
  decisionMakerId: number | null;
  factsSummary: string;
}

const baseCase = (over: Partial<CaseRow> = {}): CaseRow => ({
  id: 'c1',
  tenantId: 't1',
  seq: 7,
  status: S.DECISION,
  employeeId: 50,
  instructorId: 20,
  decisionMakerId: 30,
  factsSummary: 'Factos',
  ...over,
});

function build(c: CaseRow, roles: LrCaseRole[]) {
  const prisma = {
    lrDisciplinaryCase: { findFirst: jest.fn().mockResolvedValue(c) },
    lrCaseAccess: { findMany: jest.fn().mockResolvedValue(roles.map(role => ({ role }))) },
    user: { findUnique: jest.fn().mockResolvedValue({ id: 1, departmentId: 1 }) },
  };
  const settings = {
    resolveTenantId: jest.fn().mockResolvedValue('t1'),
    get: jest.fn().mockResolvedValue({ chargeResponseDays: null, appealDays: null }),
  };
  const audit = { log: jest.fn().mockResolvedValue(undefined) };
  const svc = new LrDisciplinaryService(
    prisma as never,
    settings as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );
  return { svc, prisma, audit };
}

describe('caseRef', () => {
  it('formata a referência com zeros à esquerda', () => {
    expect(caseRef(7)).toBe('PD-00007');
  });
});

describe('acesso por caso', () => {
  it('nega e audita quem não está na lista do processo', async () => {
    const { svc, audit } = build(baseCase(), []);
    await expect(svc.findOne(user(99), 'c1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(audit.log).toHaveBeenCalledWith(
      99,
      'DENIED',
      expect.any(String),
      'c1',
      expect.anything(),
    );
  });

  it('o requerente (observador) não acede à linha do tempo nem aos prazos', async () => {
    const { svc } = build(baseCase(), [LrCaseRole.OBSERVER]);
    await expect(svc.timeline(user(5), 'c1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.deadlines(user(5), 'c1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('um papel que não serve para a ação é recusado (instrutor não anula)', async () => {
    const { svc } = build(baseCase({ status: S.INSTRUCTION }), [LrCaseRole.INSTRUCTOR]);
    await expect(svc.void(user(20), 'c1', 'motivo válido aqui')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('o auditor só lê: qualquer escrita é recusada antes de tocar na base', async () => {
    const { svc, prisma } = build(baseCase(), [LrCaseRole.OWNER]);
    await expect(svc.void(user(8, 'AUDITOR'), 'c1', 'motivo válido aqui')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.lrDisciplinaryCase.findFirst).not.toHaveBeenCalled();
  });
});

describe('decide', () => {
  const dto = { outcome: 'ARCHIVE', justification: 'Fundamentação suficiente.' } as never;

  it('só o decisor nomeado pode decidir', async () => {
    const { svc } = build(baseCase({ decisionMakerId: 31 }), [LrCaseRole.DECISION_MAKER]);
    await expect(svc.decide(user(30, 'DIRECTOR'), 'c1', dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('o instrutor não decide o seu próprio processo', async () => {
    const { svc } = build(baseCase({ decisionMakerId: 20, instructorId: 20 }), [
      LrCaseRole.DECISION_MAKER,
    ]);
    await expect(svc.decide(user(20, 'DIRECTOR'), 'c1', dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('não decide fora da fase de decisão', async () => {
    const { svc } = build(baseCase({ status: S.DEFENSE }), [LrCaseRole.DECISION_MAKER]);
    await expect(svc.decide(user(30, 'DIRECTOR'), 'c1', dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('sanção sem tipo indicado é recusada', async () => {
    const { svc } = build(baseCase(), [LrCaseRole.DECISION_MAKER]);
    await expect(
      svc.decide(user(30, 'DIRECTOR'), 'c1', {
        outcome: 'SANCTION',
        justification: 'Fundamentação suficiente.',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('create', () => {
  it('não permite abrir um processo sobre si próprio', async () => {
    const { svc } = build(baseCase(), []);
    await expect(
      svc.create(user(50, 'GESTOR'), {
        employeeId: 50,
        origin: 'MANAGER',
        factsSummary: 'Factos suficientes.',
      } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('prazos legais configuráveis', () => {
  it('não emite nota de culpa sem o prazo de resposta configurado (nunca assume um número)', async () => {
    const c = baseCase({ status: S.INSTRUCTION, instructorId: 20 });
    const { svc } = build(c, [LrCaseRole.OWNER]);
    await expect(
      svc.issueCharge(user(1), 'c1', {
        factsText: 'Factos da nota.',
        violatedRules: 'Regulamento',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('não entrega a nota de culpa fora do estado correto', async () => {
    const { svc } = build(baseCase({ status: S.INSTRUCTION }), [LrCaseRole.OWNER]);
    await expect(
      svc.deliverCharge(user(1), 'c1', { method: 'EMAIL' } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('proposalWindow (vigência da suspensão confirmada por uma pessoa)', () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it('o início é obrigatório', () => {
    expect(() => proposalWindow({ durationDays: 3 }, {})).toThrow(BadRequestException);
    expect(() => proposalWindow({ durationDays: 3 })).toThrow(BadRequestException);
  });

  it('sem fim indicado, deriva da duração em dias corridos (início inclusive)', () => {
    const w = proposalWindow({ durationDays: 3 }, { from: day('2027-03-01') });
    expect(w.to.toISOString()).toBe('2027-03-03T00:00:00.000Z');
  });

  it('o fim indicado prevalece; sem duração nem fim é recusado', () => {
    expect(
      proposalWindow(
        { durationDays: 3 },
        { from: day('2027-03-01'), to: day('2027-03-10') },
      ).to.toISOString(),
    ).toBe('2027-03-10T00:00:00.000Z');
    expect(() => proposalWindow({ durationDays: null }, { from: day('2027-03-01') })).toThrow(
      BadRequestException,
    );
  });

  it('o fim não pode ser anterior ao início', () => {
    expect(() => proposalWindow({}, { from: day('2027-03-05'), to: day('2027-03-01') })).toThrow(
      BadRequestException,
    );
  });
});
