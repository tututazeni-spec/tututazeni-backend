// Testes da 16.4 com gateway e Prisma simulados — nunca chama o fornecedor real.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { PerformanceInsightsService, PerformancePayload } from './performance-insights.service';

const user = (id: number, role: string) => ({ id, role: { id: 1, name: role } }) as CurrentUserData;
const colab = user(9, 'COLABORADOR');
const chefe = user(4, 'GESTOR');
const rh = user(7, 'RH');
const director = user(3, 'DIRECTOR');
const auditor = user(5, 'AUDITOR');

interface Opts {
  enabled?: boolean;
  killSwitch?: boolean;
  /** managerId por utilizador (hierarquia). */
  managers?: Record<number, number | null>;
  aiFails?: boolean;
}

function build(opts: Opts = {}) {
  const {
    enabled = true,
    killSwitch = false,
    managers = { 20: 4, 21: 99, 99: null, 4: 3, 3: null },
    aiFails = false,
  } = opts;
  const created: Record<string, unknown>[] = [];
  const prisma = {
    user: {
      findUnique: jest.fn(({ where }: { where: { id: number } }) =>
        where.id in managers
          ? Promise.resolve({
              id: where.id,
              fullName: `Pessoa ${where.id}`,
              managerId: managers[where.id],
            })
          : Promise.resolve(null),
      ),
      findMany: jest.fn().mockResolvedValue([]),
    },
    performanceCycle: {
      findFirst: jest.fn().mockResolvedValue({
        id: 1,
        name: 'Anual 2026',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
        scoreScale: 5,
      }),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
    },
    performanceReview: { findMany: jest.fn().mockResolvedValue([]) },
    performanceGoal: { findMany: jest.fn().mockResolvedValue([]) },
    competencyEvaluation: { findMany: jest.fn().mockResolvedValue([]) },
    competency: { findMany: jest.fn().mockResolvedValue([]) },
    continuousFeedback: {
      findMany: jest.fn().mockResolvedValue([{ message: 'Excelente comunicação com a equipa' }]),
    },
    evaluationAnswer: { findMany: jest.fn().mockResolvedValue([]) },
    enrollment: { count: jest.fn().mockResolvedValue(1), groupBy: jest.fn().mockResolvedValue([]) },
    overtimeRecord: { groupBy: jest.fn().mockResolvedValue([]) },
    aiSuggestion: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    aiBiasReport: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
  };
  const gateway = {
    run: jest.fn().mockResolvedValue(
      aiFails
        ? { ok: false, status: 'ERROR', message: 'x', requestLogId: 'r' }
        : {
            ok: true,
            requestLogId: 'r1',
            data: {
              themes: [{ label: 'Comunicação', summary: 'Boa', examples: ['ok'] }],
              strengths: ['Comunicação'],
              improvements: [],
              draft: 'Rascunho da IA',
              confidence: 0.8,
              opening: 'Abertura',
              discussionPoints: ['Ponto 1'],
              questions: ['Pergunta 1'],
              language: [{ avoid: 'a', prefer: 'b' }],
              followUp: ['Seguir'],
            },
          },
    ),
  };
  const settings = {
    resolveTenantId: jest.fn().mockResolvedValue('t1'),
    get: jest.fn().mockResolvedValue({ killSwitch, minGroupSize: 5 }),
    getFeature: jest.fn().mockResolvedValue({ enabled }),
  };
  const prompts = { ensureDefault: jest.fn().mockResolvedValue(undefined) };
  const suggestions = {
    create: jest.fn(async (input: Record<string, unknown>) => {
      created.push(input);
      return { id: `s${created.length}` };
    }),
  };
  const audit = { logEntity: jest.fn().mockResolvedValue(undefined) };
  const svc = new PerformanceInsightsService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    audit as never,
  );
  return { svc, prisma, gateway, suggestions, audit, created };
}

describe('acesso por pessoa (regra 14: ownership por método)', () => {
  it('o próprio avaliado não usa o resumo nem o guia', async () => {
    const { svc } = build({ managers: { 9: 4, 4: null } });
    await expect(svc.feedbackSummary(colab, { userId: 9 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('colaborador sem chefia não passa pelo perfil', async () => {
    const { svc } = build();
    await expect(svc.conversationGuide(colab, { userId: 20 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('chefia só acede à sua hierarquia', async () => {
    const { svc } = build();
    await expect(svc.feedbackSummary(chefe, { userId: 21 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const ok = await svc.feedbackSummary(chefe, { userId: 20 });
    expect(ok.ok).toBe(true);
  });

  it('chefia de nível superior também acede (hierarquia)', async () => {
    const { svc } = build();
    const ok = await svc.feedbackSummary(director, { userId: 20 });
    expect(ok.ok).toBe(true);
  });

  it('auditor não gera rascunhos individuais; RH sim', async () => {
    const { svc } = build();
    await expect(svc.feedbackSummary(auditor, { userId: 20 })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect((await svc.conversationGuide(rh, { userId: 20 })).ok).toBe(true);
  });

  it('pessoa inexistente dá 404', async () => {
    const { svc } = build();
    await expect(svc.feedbackSummary(rh, { userId: 12345 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('resumo de feedback e guia', () => {
  it('envia à IA texto já mascarado, sem sensíveis, e guarda sugestão sem subjectUserId', async () => {
    const { svc, gateway, created, prisma } = build();
    prisma.continuousFeedback.findMany.mockResolvedValue([
      { message: 'Falou com Maria Santos sobre o projecto' },
      { message: 'Sofro assédio no trabalho todos os dias' },
    ]);
    const r = await svc.feedbackSummary(rh, { userId: 20 });
    const sent = (gateway.run.mock.calls[0][0] as { vars: Record<string, string> }).vars
      .comentarios;
    expect(sent).not.toContain('Maria');
    expect(sent).not.toContain('assédio');
    expect(r.ok && r.payload.sensitiveCount).toBe(1);
    expect(created[0]).not.toHaveProperty('subjectUserId');
    expect(created[0].feature).toBe('PERFORMANCE');
  });

  it('sem IA devolve rascunho por regras e diz que a IA não esteve disponível', async () => {
    const { svc } = build({ aiFails: true });
    const r = await svc.feedbackSummary(rh, { userId: 20 });
    expect(r.ok && r.payload.aiAvailable).toBe(false);
    expect(r.ok && r.payload.draft).toMatch(/regras/);
  });

  it('guia sem IA usa regras e inclui sempre perguntas', async () => {
    const { svc } = build({ aiFails: true });
    const r = await svc.conversationGuide(rh, { userId: 20 });
    expect(r.ok && r.payload.questions.length).toBeGreaterThan(0);
    expect(r.ok && r.payload.aiAvailable).toBe(false);
  });

  it('funcionalidade desactivada ou interruptor de emergência bloqueiam', async () => {
    const off = await build({ enabled: false }).svc.feedbackSummary(rh, { userId: 20 });
    expect(off.ok).toBe(false);
    const kill = await build({ killSwitch: true }).svc.conversationGuide(rh, { userId: 20 });
    expect(kill.ok).toBe(false);
  });
});

describe('analyze', () => {
  it('colaborador não pode gerar', async () => {
    await expect(build().svc.analyze(colab, {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('bloqueia quando a funcionalidade está desactivada', async () => {
    const r = await build({ enabled: false }).svc.analyze(rh, {});
    expect(r.ok).toBe(false);
  });

  it('sem ciclos informa que não há dados', async () => {
    const r = await build().svc.analyze(rh, {});
    expect(r.ok && 'insufficientData' in r && r.insufficientData).toBe(true);
  });

  it('equipa pequena fica suprimida e não mostra padrões', async () => {
    const { svc, prisma } = build();
    prisma.performanceCycle.findMany.mockResolvedValue([
      {
        id: 1,
        name: 'Anual 2026',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
        scoreScale: 5,
      },
    ]);
    prisma.performanceReview.findMany.mockResolvedValue([
      {
        userId: 20,
        cycleId: 1,
        reviewerId: 4,
        type: 'MANAGER',
        score: 4,
        user: { departmentId: 1, hireDate: null, department: { name: 'Vendas' } },
        competencyEvals: [],
        calibrationLogs: [],
      },
    ]);
    const r = await svc.analyze(chefe, {});
    expect(r.ok).toBe(true);
    if (r.ok && 'payload' in r) {
      expect(r.payload.suppressed).toBe(true);
      expect(r.payload.groups).toEqual([]);
      expect(r.payload.bias).toBeNull();
    }
  });
});

describe('visibilidade do enviesamento de avaliadores', () => {
  const payload = {
    scopeKey: 'org|c1',
    scopeLabel: 'Toda a organização',
    cycle: { id: 1, name: 'C1' },
    cycles: [],
    people: 10,
    suppressed: false,
    summary: '',
    overall: null,
    groups: [],
    suppressedGroups: 0,
    dimensions: null,
    factors: [],
    alerts: [],
    bias: {
      orgMean: 70,
      orgSd: 10,
      analysedReviewers: 1,
      suppressedReviewers: 0,
      flagged: 1,
      findings: [],
      note: null,
    },
    biasComputed: true,
    generatedAt: new Date().toISOString(),
  } as unknown as PerformancePayload;

  it('RH e Auditoria vêem; Director e chefias não', async () => {
    const { svc, prisma } = build();
    prisma.aiSuggestion.findFirst.mockResolvedValue({
      id: 'a1',
      status: 'PROPOSED',
      createdAt: new Date(),
      payload,
    });
    expect((await svc.latest(rh)).suggestion?.payload.bias).not.toBeNull();
    expect((await svc.latest(auditor)).suggestion?.payload.bias).not.toBeNull();
    expect((await svc.latest(director)).suggestion?.payload.bias).toBeNull();
    expect((await svc.latest(chefe)).suggestion?.payload.bias).toBeNull();
  });

  it('relatórios de enviesamento: só RH/Admin/Auditoria', async () => {
    const { svc } = build();
    await expect(svc.biasReports(director)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.biasReports(chefe)).rejects.toBeInstanceOf(ForbiddenException);
    expect((await svc.biasReports(auditor)).items).toEqual([]);
  });

  it('colaborador não consulta insights', async () => {
    await expect(build().svc.latest(colab)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('chefia procura a análise da equipa por prefixo (scopeKey tem sufixo |c<ciclo>)', async () => {
    const { svc, prisma } = build();
    await svc.latest(chefe);
    const where = prisma.aiSuggestion.findFirst.mock.calls.at(-1)[0].where;
    expect(where.payload).toEqual({ path: ['scopeKey'], string_starts_with: `team:${chefe.id}|` });
  });
});

describe('people', () => {
  it('colaborador não pesquisa pessoas', async () => {
    await expect(build().svc.people(colab, 'ana')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('chefia vê só a equipa directa; RH precisa de um termo de pesquisa', async () => {
    const a = build();
    await a.svc.people(chefe, 'an');
    expect(a.prisma.user.findMany.mock.calls[0][0].where).toMatchObject({ managerId: 4 });
    const b = build();
    await b.svc.people(rh);
    expect(b.prisma.user.findMany.mock.calls[0][0].where).toMatchObject({ id: -1 });
    const c = build();
    await c.svc.people(rh, 'ana');
    expect(c.prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
      fullName: { contains: 'ana' },
    });
  });
});

describe('exportação da calibração', () => {
  const biasPayload = {
    generatedAt: new Date().toISOString(),
    scopeLabel: 'Toda a organização',
    cycle: { id: 1, name: 'Anual 2026' },
    biasComputed: true,
    bias: {
      orgMean: 70,
      orgSd: 10,
      analysedReviewers: 2,
      suppressedReviewers: 1,
      flagged: 1,
      note: null,
      findings: [
        {
          reviewerId: 4,
          reviewerName: '=HYPERLINK("http://x","Ana")',
          reviews: 8,
          mean: 90,
          sd: 4,
          deviation: 20,
          calibrationShift: 5,
          flagged: true,
          signals: [{ code: 'LENIENT', label: 'Tendência para notas altas', detail: 'x' }],
        },
        {
          reviewerId: 5,
          reviewerName: 'Rui',
          reviews: 6,
          mean: 68,
          sd: 12,
          deviation: -2,
          calibrationShift: null,
          flagged: false,
          signals: [],
        },
      ],
    },
  };

  const withRow = () => {
    const b = build();
    b.prisma.aiSuggestion.findFirst.mockResolvedValue({ id: 'a1', payload: biasPayload });
    (b.prisma as unknown as Record<string, unknown>).tenantConfig = {
      findUnique: jest.fn().mockResolvedValue(null),
    };
    return b;
  };

  it('só RH, Admin e Auditoria exportam', async () => {
    const { svc } = withRow();
    await expect(svc.exportCalibration(director, 'xlsx')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(svc.exportCalibration(chefe, 'pdf')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sem análise de calibração dá 404', async () => {
    await expect(build().svc.exportCalibration(rh, 'xlsx')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('gera um .xlsx válido, neutraliza fórmulas e regista a exportação', async () => {
    const { svc, audit } = withRow();
    const buf = await svc.exportCalibration(rh, 'xlsx');
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as never);
    const first = String(wb.getWorksheet('Avaliadores')?.getRow(2).getCell(1).value);
    expect(first.startsWith('=')).toBe(false);
    expect(wb.getWorksheet('Resumo')).toBeDefined();
    expect(audit.logEntity).toHaveBeenCalledWith(
      7,
      'EXPORT_CALIBRATION',
      expect.any(String),
      'a1',
      {
        format: 'xlsx',
        reviewers: 2,
      },
    );
  });

  it('gera um PDF e o auditor também pode exportar', async () => {
    const { svc } = withRow();
    const buf = await svc.exportCalibration(auditor, 'pdf');
    expect(buf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
