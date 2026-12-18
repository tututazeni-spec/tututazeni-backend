// Testes unitários do núcleo do módulo Recrutamento: funções puras, extração de CV e
// regras de negócio críticas dos serviços (com Prisma mockado).
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { CurrentUserData } from '../common/types/current-user';
import {
  isRecruitmentAdmin,
  canSeeAllRecruitment,
  pageParams,
  assertCanWrite,
} from './recruitment-access';
import { parseDataUrl, redactContacts, extractCvText } from './cv-screening/cv-text.extractor';
import { RequisitionsService } from './requisitions/requisitions.service';
import { ApplicationsService } from './applications/applications.service';
import { AssessmentsService } from './assessments/assessments.service';
import { OffersService } from './offers/offers.service';
import { CareersPortalService } from './careers-portal/careers-portal.service';

const user = (role: string, id = 1): CurrentUserData =>
  ({
    id,
    email: 'u@x.ao',
    active: true,
    roleId: 1,
    role: { id: 1, name: role },
  }) as CurrentUserData;

const settings = {
  resolveTenantId: jest.fn().mockResolvedValue('t1'),
  get: jest.fn().mockResolvedValue({
    requisitionChain: ['MANAGER', 'HR'],
    offerChain: ['HR'],
    applicationSlaDays: 7,
    defaultRetentionDays: 730,
    requireReferenceBeforeOffer: false,
  }),
};
const audit = { log: jest.fn().mockResolvedValue(undefined) };
const noop = {} as never;

describe('recruitment-access', () => {
  it('ADMIN e RH são administradores; GESTOR não', () => {
    expect(isRecruitmentAdmin(user('ADMIN'))).toBe(true);
    expect(isRecruitmentAdmin(user('RH'))).toBe(true);
    expect(isRecruitmentAdmin(user('GESTOR'))).toBe(false);
  });

  it('direção e auditoria vêem tudo; gestor não', () => {
    expect(canSeeAllRecruitment(user('DIRECTOR'))).toBe(true);
    expect(canSeeAllRecruitment(user('AUDITOR'))).toBe(true);
    expect(canSeeAllRecruitment(user('GESTOR'))).toBe(false);
  });

  it('auditor nunca escreve', () => {
    expect(() => assertCanWrite(user('AUDITOR'))).toThrow(ForbiddenException);
    expect(() => assertCanWrite(user('RH'))).not.toThrow();
  });

  it('pageParams limita page/limit', () => {
    expect(pageParams(undefined, undefined)).toMatchObject({
      page: 1,
      limit: 20,
      skip: 0,
      take: 20,
    });
    expect(pageParams(3, 1000)).toMatchObject({ page: 3, limit: 100, skip: 200 });
    expect(pageParams(-5, 0)).toMatchObject({ page: 1, limit: 1 });
  });
});

describe('cv-text.extractor', () => {
  const b64 = (s: string) => Buffer.from(s, 'latin1').toString('base64');

  it('parseDataUrl lê mime e conteúdo; rejeita texto que não é data URL', () => {
    const f = parseDataUrl(`data:application/pdf;base64,${b64('abc')}`);
    expect(f?.mime).toBe('application/pdf');
    expect(f?.buffer.toString()).toBe('abc');
    expect(parseDataUrl('https://x.ao/cv.pdf')).toBeNull();
  });

  it('redactContacts remove e-mails e telefones', () => {
    const out = redactContacts('Contacto: joao@mail.ao ou +244 923 456 789.');
    expect(out).not.toContain('joao@mail.ao');
    expect(out).not.toContain('923');
    expect(out).toContain('[email]');
  });

  it('extrai texto de um PDF simples (operadores Tj/TJ)', async () => {
    const pdf =
      '%PDF-1.4\n1 0 obj\n<< /Length 80 >>\nstream\nBT\n(Engenheiro de Software) Tj\nT*\n[(Experiencia ) -20 (em NestJS)] TJ\nET\nendstream\nendobj\n';
    const text = await extractCvText(`data:application/pdf;base64,${b64(pdf)}`);
    expect(text).toContain('Engenheiro de Software');
    expect(text).toContain('Experiencia em NestJS');
  });

  it('recusa tipos não suportados e data URLs inválidos', async () => {
    await expect(extractCvText(`data:image/png;base64,${b64('x')}`)).rejects.toThrow(
      /não suportado/,
    );
    await expect(extractCvText('lixo')).rejects.toThrow(/formato/);
  });
});

describe('RequisitionsService', () => {
  const prisma = { jobRequisition: { findFirst: jest.fn(), create: jest.fn() } };
  const notifications = { sendToUser: jest.fn() };
  const service = new RequisitionsService(
    prisma as never,
    settings as never,
    audit as never,
    notifications as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('substituição exige o colaborador substituído', async () => {
    await expect(
      service.create(user('GESTOR'), { title: 'Analista', reason: 'REPLACEMENT' } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('faixa salarial mínima não pode exceder a máxima', async () => {
    await expect(
      service.create(user('GESTOR'), {
        title: 'Analista',
        reason: 'NEW_POSITION',
        salaryMin: 500,
        salaryMax: 100,
      } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('ninguém decide a sua própria requisição', async () => {
    prisma.jobRequisition.findFirst.mockResolvedValue({
      id: 'r1',
      tenantId: 't1',
      status: 'IN_APPROVAL',
      requesterId: 7,
      currentStep: 1,
      approvals: [{ id: 'a1', step: 1, role: 'HR', status: 'PENDING', approverId: null }],
    });
    await expect(service.approve(user('RH', 7), 'r1', {})).rejects.toThrow(ForbiddenException);
  });

  it('rejeitar e devolver exigem comentário', async () => {
    await expect(service.reject(user('RH', 2), 'r1', {})).rejects.toThrow(BadRequestException);
    await expect(service.returnForChanges(user('RH', 2), 'r1', { comment: '  ' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('o perfil errado não decide o passo (GESTOR no passo de RH)', async () => {
    prisma.jobRequisition.findFirst.mockResolvedValue({
      id: 'r1',
      tenantId: 't1',
      status: 'IN_APPROVAL',
      requesterId: 7,
      currentStep: 1,
      approvals: [{ id: 'a1', step: 1, role: 'HR', status: 'PENDING', approverId: null }],
    });
    await expect(service.approve(user('GESTOR', 2), 'r1', {})).rejects.toThrow(ForbiddenException);
  });
});

describe('ApplicationsService', () => {
  const prisma = {
    candidate: { findFirst: jest.fn() },
    vacancy: { findFirst: jest.fn() },
    candidateConsent: { count: jest.fn() },
    jobApplication: { findFirst: jest.fn() },
    applicationStage: { findFirst: jest.fn() },
  };
  const service = new ApplicationsService(
    prisma as never,
    settings as never,
    audit as never,
    noop,
    { sendAutomatic: jest.fn() } as never,
    { addToDefaultPool: jest.fn() } as never,
  );

  beforeEach(() => jest.clearAllMocks());

  it('só ADMIN/RH inscrevem candidatos', async () => {
    await expect(
      service.create(user('GESTOR'), { candidateId: 'c', vacancyId: 'v' }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('inscrição exige consentimento válido', async () => {
    prisma.candidate.findFirst.mockResolvedValue({ id: 'c1', anonymizedAt: null });
    prisma.vacancy.findFirst.mockResolvedValue({
      id: 'v1',
      status: 'PUBLISHED',
      stages: [],
      knockoutQuestions: null,
    });
    prisma.candidateConsent.count.mockResolvedValue(0);
    await expect(
      service.create(user('RH'), { candidateId: 'c1', vacancyId: 'v1' }),
    ).rejects.toThrow(/consentimento/);
  });

  it('candidato anonimizado não pode candidatar-se', async () => {
    prisma.candidate.findFirst.mockResolvedValue({ id: 'c1', anonymizedAt: new Date() });
    prisma.vacancy.findFirst.mockResolvedValue({ id: 'v1', status: 'PUBLISHED', stages: [] });
    await expect(
      service.create(user('RH'), { candidateId: 'c1', vacancyId: 'v1' }),
    ).rejects.toThrow(NotFoundException);
  });

  it('não se move manualmente para a etapa «Contratado»', async () => {
    prisma.jobApplication.findFirst.mockResolvedValue({
      id: 'a1',
      tenantId: 't1',
      status: 'ACTIVE',
      stageId: 's1',
      vacancyId: 'v1',
      vacancy: null,
      candidate: {},
    });
    prisma.applicationStage.findFirst.mockResolvedValue({ id: 's9', kind: 'HIRED' });
    await expect(service.move(user('RH'), 'a1', { stageId: 's9' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('reprovar exige motivo e candidatura activa', async () => {
    prisma.jobApplication.findFirst.mockResolvedValue({
      id: 'a1',
      tenantId: 't1',
      status: 'REJECTED',
      vacancy: null,
      candidate: {},
    });
    await expect(service.reject(user('RH'), 'a1', { reason: 'x' })).rejects.toThrow(
      ConflictException,
    );
  });
});

describe('AssessmentsService', () => {
  const prisma = {
    recruitmentAssessment: { create: jest.fn() },
    recruitmentAssessmentInvite: { findUnique: jest.fn(), update: jest.fn() },
    recruitmentAssessmentResult: { create: jest.fn((a: unknown) => a) },
    jobApplication: { update: jest.fn((a: unknown) => a) },
    applicationStageHistory: { create: jest.fn((a: unknown) => a) },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const service = new AssessmentsService(prisma as never, settings as never, audit as never, noop);
  const token = 'a'.repeat(64);

  beforeEach(() => jest.clearAllMocks());

  const questions = [
    {
      id: 'q1',
      type: 'SINGLE',
      text: 'Capital de Angola?',
      options: [
        { id: 'a', text: 'Luanda' },
        { id: 'b', text: 'Huambo' },
      ],
      correct: ['a'],
      points: 2,
    },
    {
      id: 'q2',
      type: 'MULTIPLE',
      text: 'Linguagens',
      options: [
        { id: 'a', text: 'TS' },
        { id: 'b', text: 'JS' },
        { id: 'c', text: 'Tijolo' },
      ],
      correct: ['a', 'b'],
      points: 2,
    },
    { id: 'q3', type: 'TRUE_FALSE', text: 'O céu é azul', correct: ['true'], points: 1 },
    { id: 'q4', type: 'CODE', text: 'Escreva uma função', points: 5 },
  ];

  const invite = (extra: Record<string, unknown> = {}) => ({
    id: 'i1',
    tenantId: 't1',
    applicationId: 'a1',
    status: 'STARTED',
    startedAt: new Date(),
    expiresAt: new Date(Date.now() + 3_600_000),
    assessment: { id: 'as1', title: 'T', timeLimitMinutes: 30, passScore: 50, questions },
    ...extra,
  });

  it('rejeita testes sem resposta certa nas questões objectivas', async () => {
    await expect(
      service.create(user('RH'), {
        title: 'T',
        type: 'TECHNICAL',
        questions: [
          {
            id: 'q1',
            type: 'SINGLE',
            text: 'x',
            options: [
              { id: 'a', text: '1' },
              { id: 'b', text: '2' },
            ],
            points: 1,
          },
        ],
      } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('só RH/ADMIN criam testes', async () => {
    await expect(
      service.create(user('GESTOR'), { title: 'T', type: 'TECHNICAL', questions } as never),
    ).rejects.toThrow(ForbiddenException);
  });

  it('token mal formado é recusado sem tocar na BD', async () => {
    await expect(service.start('curto')).rejects.toThrow(NotFoundException);
    expect(prisma.recruitmentAssessmentInvite.findUnique).not.toHaveBeenCalled();
  });

  it('start devolve as questões sem respostas certas', async () => {
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(invite());
    const res = await service.start(token);
    expect(res.questions).toHaveLength(4);
    expect(JSON.stringify(res.questions)).not.toContain('correct');
  });

  it('correção automática: parte objectiva certa, código fica por corrigir', async () => {
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(invite());
    await service.submit(token, {
      answers: { q1: 'a', q2: ['b', 'a'], q3: 'true', q4: 'function x(){}' },
    });
    const create = prisma.recruitmentAssessmentResult.create.mock.calls[0][0] as {
      data: { autoScore: number; finalScore: number | null; passed: boolean | null };
    };
    // 5 pontos objectivos em 10 → 50%; resposta de código pendente de correção manual.
    expect(create.data.autoScore).toBe(50);
    expect(create.data.finalScore).toBeNull();
    expect(create.data.passed).toBeNull();
  });

  it('escolha múltipla incompleta não pontua', async () => {
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(invite());
    await service.submit(token, { answers: { q1: 'b', q2: ['a'], q3: 'false' } });
    const create = prisma.recruitmentAssessmentResult.create.mock.calls[0][0] as {
      data: { autoScore: number };
    };
    expect(create.data.autoScore).toBe(0);
  });

  it('submeter sem iniciar, ou fora do tempo, é recusado', async () => {
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(invite({ status: 'PENDING' }));
    await expect(service.submit(token, { answers: {} })).rejects.toThrow(ConflictException);
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(
      invite({ startedAt: new Date(Date.now() - 3 * 3_600_000) }),
    );
    await expect(service.submit(token, { answers: {} })).rejects.toThrow(/tempo/);
  });

  it('convite já submetido ou expirado não pode ser reutilizado', async () => {
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(
      invite({ status: 'SUBMITTED' }),
    );
    await expect(service.start(token)).rejects.toThrow(ConflictException);
    prisma.recruitmentAssessmentInvite.findUnique.mockResolvedValue(
      invite({ status: 'PENDING', expiresAt: new Date(Date.now() - 1000) }),
    );
    await expect(service.start(token)).rejects.toThrow(/expirou/);
  });
});

describe('OffersService', () => {
  const prisma = {
    jobApplication: { findFirst: jest.fn() },
    jobOffer: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
    },
  };
  const service = new OffersService(
    prisma as never,
    settings as never,
    audit as never,
    noop,
    noop,
    noop,
    noop,
    noop,
    noop,
  );
  const token = 'b'.repeat(64);

  beforeEach(() => jest.clearAllMocks());

  it('salário acima do máximo da requisição é recusado', async () => {
    prisma.jobApplication.findFirst.mockResolvedValue({
      id: 'a1',
      status: 'ACTIVE',
      vacancy: { departmentId: 1, requisition: { salaryMax: 500000, approvedBudget: null } },
    });
    prisma.jobOffer.count.mockResolvedValue(0);
    await expect(
      service.create(user('RH'), {
        applicationId: 'a1',
        positionTitle: 'Analista',
        salary: 900000,
      }),
    ).rejects.toThrow(/excede/);
  });

  it('só uma proposta em curso por candidatura', async () => {
    prisma.jobApplication.findFirst.mockResolvedValue({
      id: 'a1',
      status: 'ACTIVE',
      vacancy: null,
    });
    prisma.jobOffer.count.mockResolvedValue(1);
    await expect(
      service.create(user('RH'), { applicationId: 'a1', positionTitle: 'X', salary: 1 }),
    ).rejects.toThrow(ConflictException);
  });

  it('o aceite exige a assinatura com o nome completo do candidato', async () => {
    prisma.jobOffer.findUnique.mockResolvedValue({
      id: 'o1',
      status: 'SENT',
      validUntil: new Date(Date.now() + 86_400_000),
      application: { candidate: { fullName: 'Maria da Silva' } },
    });
    await expect(service.publicAccept(token, { signatureName: 'Outra Pessoa' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('proposta expirada é marcada como tal e recusa respostas', async () => {
    prisma.jobOffer.findUnique.mockResolvedValue({
      id: 'o1',
      status: 'SENT',
      validUntil: new Date(Date.now() - 1000),
      application: { candidate: { fullName: 'Maria' } },
    });
    await expect(service.publicView(token)).rejects.toThrow(/expirou/);
    expect(prisma.jobOffer.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: 'EXPIRED' }) }),
    );
  });

  it('decidir a própria proposta é proibido', async () => {
    prisma.jobOffer.findFirst.mockResolvedValue({
      id: 'o1',
      tenantId: 't1',
      status: 'IN_APPROVAL',
      createdById: 5,
      currentStep: 0,
      approvals: [{ id: 'x', step: 0, role: 'HR', status: 'PENDING', approverId: null }],
    });
    await expect(service.decide(user('RH', 5), 'o1', 'APPROVED')).rejects.toThrow(
      ForbiddenException,
    );
  });
});

describe('CareersPortalService', () => {
  const prisma = {
    recruitmentSettings: { findFirst: jest.fn() },
    vacancy: { findFirst: jest.fn() },
    jobApplication: { findUnique: jest.fn() },
  };
  const service = new CareersPortalService(prisma as never, settings as never, noop, noop);
  const dto = {
    fullName: 'Ana',
    email: 'ana@x.ao',
    cv: 'data:application/pdf;base64,AAAA',
    cvFileName: 'cv.pdf',
    consent: true,
  };

  beforeEach(() => jest.clearAllMocks());

  it('portal inexistente ou desativado devolve 404', async () => {
    prisma.recruitmentSettings.findFirst.mockResolvedValue(null);
    await expect(service.portal('nao-existe')).rejects.toThrow(NotFoundException);
  });

  it('isco anti-robô preenchido recusa a candidatura', async () => {
    await expect(
      service.apply('p', 'v', { ...dto, website: 'http://spam' } as never),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.recruitmentSettings.findFirst).not.toHaveBeenCalled();
  });

  it('só procura vagas publicadas e externas', async () => {
    prisma.recruitmentSettings.findFirst.mockResolvedValue({
      tenantId: 't1',
      defaultRetentionDays: 730,
      tenant: { tenantName: 'Empresa', logoUrl: null, primaryColor: null },
    });
    prisma.vacancy.findFirst.mockResolvedValue(null);
    await expect(service.getVacancy('p', 'vaga-x')).rejects.toThrow(NotFoundException);
    expect(prisma.vacancy.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'PUBLISHED',
          visibility: 'EXTERNAL',
          tenantId: 't1',
          slug: 'vaga-x',
        }),
      }),
    );
  });

  it('token de acompanhamento inválido nunca consulta a BD', async () => {
    await expect(service.trackStatus('../../etc')).rejects.toThrow(NotFoundException);
    expect(prisma.jobApplication.findUnique).not.toHaveBeenCalled();
  });
});
