// Testes da 16.2 com Prisma e gateway simulados — nunca chama o fornecedor real.
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAiService } from './recruitment-ai.service';

const rh = { id: 1, role: { id: 1, name: 'RH' } } as CurrentUserData;
const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 4, name: 'AUDITOR' } } as CurrentUserData;

function build(
  o: { enabled?: boolean; kill?: boolean; gateway?: unknown; notes?: string | null } = {},
) {
  const created: Record<string, any>[] = [];
  const gateway = {
    run: jest.fn(
      async () => o.gateway ?? { ok: false, status: 'ERROR', message: 'x', requestLogId: '' },
    ),
  };
  const prisma = {
    vacancy: {
      findFirst: jest.fn(async () => ({
        title: 'Analista',
        description: 'Analisa dados',
        responsibilities: 'Relatórios',
        mandatoryRequirements: ['Excel'],
        desirableRequirements: [],
        technicalSkills: ['Excel', 'SAP'],
        behavioralSkills: [],
        languages: [],
        education: 'Licenciatura',
        experience: '2 anos\nIdade máxima: 30 anos',
        benefits: null,
        id: 'v1',
      })),
    },
    jobApplication: {
      findFirst: jest.fn(async () => ({
        id: 'a1',
        vacancy: { title: 'Analista' },
        stage: { name: 'Triagem' },
        candidate: { fullName: 'Ana Silva' },
      })),
      findMany: jest.fn(async () => []),
    },
    tenantConfig: { findUnique: jest.fn(async () => ({ tenantName: 'Acme' })) },
    recruitmentInterview: {
      findFirst: jest.fn(async () => ({
        id: 'i1',
        applicationId: 'a1',
        notes:
          o.notes === undefined
            ? 'O candidato mostrou domínio de Excel e boa comunicação com a equipa.'
            : o.notes,
        scorecards: [],
        application: { candidate: { fullName: 'Ana Silva' } },
      })),
    },
    cvScreening: { findMany: jest.fn(async () => []) },
    aiBiasReport: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async ({ data }: { data: Record<string, any> }) => ({
        id: 'b1',
        createdAt: new Date(),
        ...data,
      })),
      findMany: jest.fn(async () => []),
    },
    candidate: { findMany: jest.fn(async () => []) },
  };
  const settings = {
    resolveTenantId: async () => 't1',
    get: async () => ({ killSwitch: o.kill ?? false, minGroupSize: 5 }),
    getFeature: async () => ({ enabled: o.enabled ?? true }),
  };
  const suggestions = {
    create: jest.fn(async (i: Record<string, any>) => {
      created.push(i);
      return { id: 's1', createdAt: new Date(), status: 'PROPOSED', ...i };
    }),
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const prompts = { ensureDefault: jest.fn(async () => undefined) };
  const svc = new RecruitmentAiService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    audit as never,
  );
  return { svc, prisma, gateway, created, audit };
}

const ok = (data: unknown) => ({
  ok: true,
  data,
  requestLogId: 'r1',
  cached: false,
  provider: 'stub',
  model: 'm',
});

describe('RecruitmentAiService — acesso e activação', () => {
  it('só RH/ADMIN geram; colaborador e auditor não', async () => {
    const dto = { kind: 'INTERVIEW_QUESTIONS' as const, vacancyId: 'v1' };
    await expect(build().svc.generate(colab, dto)).rejects.toThrow(ForbiddenException);
    await expect(build().svc.generate(auditor, dto)).rejects.toThrow(ForbiddenException);
  });
  it('funcionalidade desligada ou interruptor ligado bloqueiam', async () => {
    const dto = { kind: 'SCORECARD' as const, vacancyId: 'v1' };
    await expect(build({ enabled: false }).svc.generate(rh, dto)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(build({ kill: true }).svc.generate(rh, dto)).rejects.toThrow(ForbiddenException);
  });
  it('o auditor lê os relatórios mas o colaborador não', async () => {
    await expect(build().svc.biasReports(auditor)).resolves.toEqual({ items: [] });
    await expect(build().svc.biasReports(colab)).rejects.toThrow(ForbiddenException);
  });
});

describe('RecruitmentAiService.generate', () => {
  it('o texto da vaga enviado à IA não inclui linhas sobre atributos protegidos', async () => {
    const { svc, gateway } = build({
      gateway: ok({ items: [{ title: 'P', text: 'Fale de um projecto.' }] }),
    });
    await svc.generate(rh, { kind: 'INTERVIEW_QUESTIONS', vacancyId: 'v1' });
    const call = (gateway.run.mock.calls[0] as unknown as [{ vars: { vaga: string } }])[0];
    expect(call.vars.vaga).not.toMatch(/idade m/i);
    expect(call.vars.vaga).toContain('Excel');
  });

  it('descarta perguntas discriminatórias e guarda uma sugestão para o recrutador decidir', async () => {
    const { svc, created } = build({
      gateway: ok({
        items: [
          { title: 'Vida pessoal', text: 'Tem filhos pequenos?' },
          { title: 'Excel', text: 'Descreva uma folha complexa que construiu.', hint: 'Fórmulas' },
        ],
      }),
    });
    const r = await svc.generate(rh, { kind: 'INTERVIEW_QUESTIONS', vacancyId: 'v1' });
    expect(r.ok).toBe(true);
    expect(created[0].payload.items).toHaveLength(1);
    expect(created[0].limitations).toMatch(/removido/);
    expect(created[0].kind).toBe('recruitment_interview_questions');
  });

  it('se todo o conteúdo for discriminatório, devolve erro em vez de o mostrar', async () => {
    const { svc, created } = build({
      gateway: ok({ items: [{ title: 'x', text: 'Qual é o seu estado civil?' }] }),
    });
    const r = await svc.generate(rh, { kind: 'ELIMINATORY_QUESTIONS', vacancyId: 'v1' });
    expect(r.ok).toBe(false);
    expect(created).toHaveLength(0);
  });

  it('falha da IA não rebenta: devolve o motivo', async () => {
    const r = await build().svc.generate(rh, { kind: 'ANNOUNCEMENT', vacancyId: 'v1' });
    expect(r).toMatchObject({ ok: false });
  });
});

describe('RecruitmentAiService.messageDraft / interviewSummary', () => {
  it('o rascunho usa só dados mínimos e nunca a pontuação da triagem', async () => {
    const { svc, gateway } = build({
      gateway: ok({ subject: 'Olá', body: 'Obrigado pela candidatura.' }),
    });
    await svc.messageDraft(rh, { applicationId: 'a1', purpose: 'ACKNOWLEDGE' });
    const call = (
      gateway.run.mock.calls[0] as unknown as [{ vars: { contexto: string }; knownNames: string[] }]
    )[0];
    expect(call.vars.contexto).toContain('Vaga: Analista');
    expect(call.vars.contexto).not.toMatch(/pontua|score/i);
    expect(call.knownNames).toEqual(['Ana']);
  });

  it('o resumo exige notas escritas suficientes', async () => {
    await expect(
      build({ notes: 'curto' }).svc.interviewSummary(rh, { interviewId: 'i1' }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      build({ notes: null }).svc.interviewSummary(rh, { interviewId: 'i1' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('entrevista inexistente dá 404', async () => {
    const { svc, prisma } = build();
    prisma.recruitmentInterview.findFirst.mockResolvedValueOnce(null as never);
    await expect(svc.interviewSummary(rh, { interviewId: 'x' })).rejects.toThrow(NotFoundException);
  });

  it('o resumo é uma sugestão, auditada, sem recomendação de contratar', async () => {
    const { svc, created, audit } = build({
      gateway: ok({
        summary: 'Bom domínio de Excel.',
        strengths: ['Excel'],
        concerns: [],
        followUps: [],
      }),
    });
    await svc.interviewSummary(rh, { interviewId: 'i1' });
    expect(created[0].kind).toBe('recruitment_interview_summary');
    expect(created[0].rationale).toMatch(/Não recomenda/);
    expect(audit.logEntity).toHaveBeenCalledWith(1, 'INTERVIEW_SUMMARY', 'AiRecruitment', 's1', {
      interviewId: 'i1',
    });
  });
});

describe('RecruitmentAiService.generateBiasReport', () => {
  it('só RH/ADMIN; guarda agregados e audita', async () => {
    await expect(build().svc.generateBiasReport(colab)).rejects.toThrow(ForbiddenException);
    const { svc, prisma, audit } = build();
    const r = await svc.generateBiasReport(rh);
    expect(prisma.aiBiasReport.create).toHaveBeenCalledTimes(1);
    expect(r.flagged).toBe(0);
    expect(audit.logEntity).toHaveBeenCalledWith(
      1,
      'BIAS_REPORT',
      'AiRecruitment',
      'b1',
      expect.any(Object),
    );
  });
});
