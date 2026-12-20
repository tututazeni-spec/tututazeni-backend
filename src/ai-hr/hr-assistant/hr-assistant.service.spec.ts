// src/ai-hr/hr-assistant/hr-assistant.service.spec.ts
// Testes da 16.1 com gateway simulado — nunca chama o fornecedor real.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import { HrAssistantService, detectForbiddenCategories } from './hr-assistant.service';
import { HrAssistantToolsService, clampDays } from './hr-assistant.tools';
import { AssistantMode } from './hr-assistant.dto';

const rh = { id: 1, role: { id: 1, name: 'RH' } } as CurrentUserData;
const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 3, name: 'AUDITOR' } } as CurrentUserData;

function build(gatewayResults: unknown[]) {
  const calls: { promptKey: string; dataCategories: string[]; vars: Record<string, string> }[] = [];
  const gateway = {
    run: jest.fn(async (input: (typeof calls)[number]) => {
      calls.push(input);
      return gatewayResults.shift();
    }),
  };
  const created: Record<string, unknown>[] = [];
  const prisma = {
    user: { findUnique: async () => ({ fullName: 'Ana Silva' }) },
    aiConversation: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'c1' })),
      update: jest.fn(async () => ({})),
    },
    aiConversationMessage: {
      findMany: async () => [],
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: `m${created.length}`, createdAt: new Date() };
      }),
    },
  };
  const settings = { resolveTenantId: async () => 't1' };
  const prompts = { ensureDefault: jest.fn(async () => undefined) };
  const suggestions = {
    create: jest.fn(async (i: Record<string, unknown>) => ({ id: 's1', ...i })),
  };
  const tools = {
    available: () => [{ name: 'headcount_summary', description: 'x' }],
    run: jest.fn(async () => ({ source: 'Colaboradores activos', data: { total: 42 } })),
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new HrAssistantService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    tools as never,
    audit as never,
  );
  return { svc, calls, created, tools, suggestions, prisma };
}

const answer = (extra: Record<string, unknown> = {}) => ({
  ok: true,
  requestLogId: 'r1',
  cached: false,
  provider: 'mock',
  model: 'm',
  data: { answer: 'Há 42 colaboradores.', confidence: 0.9, sources: [], ...extra },
});

describe('HrAssistantService', () => {
  it('ASK: router escolhe ferramenta, resposta usa os dados e guarda a conversa', async () => {
    const { svc, calls, created, tools } = build([
      { ok: true, requestLogId: 'r0', data: { tool: 'headcount_summary' } },
      answer(),
    ]);
    const res = await svc.chat(rh, { mode: AssistantMode.ASK, message: 'Quantos colaboradores?' });
    expect(res.ok).toBe(true);
    expect(tools.run).toHaveBeenCalledWith(rh, 't1', 'headcount_summary', { days: 30 });
    expect(calls[1].vars.dados).toContain('42');
    expect(calls[1].dataCategories).toContain('aggregated_hr_metrics');
    expect(created.map(m => m.role)).toEqual(['user', 'assistant']);
    if (res.ok) expect(res.message.sources).toContain('Colaboradores activos');
  });

  it('modo redacção não consulta ferramentas (uma só chamada)', async () => {
    const { svc, calls, tools } = build([answer()]);
    await svc.chat(rh, { mode: AssistantMode.DRAFT, message: 'Escreve um anúncio' });
    expect(calls).toHaveLength(1);
    expect(tools.run).not.toHaveBeenCalled();
  });

  it('pedido sobre tema proibido nunca consulta dados e é marcado para bloqueio no gateway', async () => {
    const { svc, calls, tools } = build([
      { ok: false, status: 'BLOCKED', message: 'x', requestLogId: 'r' },
    ]);
    const res = await svc.chat(rh, {
      mode: AssistantMode.ASK,
      message: 'Resume a baixa médica do colaborador',
    });
    expect(tools.run).not.toHaveBeenCalled();
    expect(calls[0].dataCategories).toContain('clinical');
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.message).toMatch(/nunca são enviados/);
  });

  it('acção proposta fica como sugestão e nada é executado', async () => {
    const { svc, suggestions } = build([
      answer({ action: { kind: 'CREATE_TASK', title: 'Rever contratos', description: 'd' } }),
    ]);
    const res = await svc.chat(rh, { mode: AssistantMode.TASKS, message: 'Cria tarefa' });
    expect(suggestions.create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'assistant.CREATE_TASK', createdById: 1 }),
    );
    if (res.ok) expect(res.action).not.toBeNull();
  });

  it('falha de IA não grava conversa e devolve mensagem clara', async () => {
    const { svc, created } = build([
      { ok: false, status: 'DEGRADED', message: 'IA indisponível', requestLogId: 'r' },
    ]);
    const res = await svc.chat(rh, { mode: AssistantMode.DRAFT, message: 'Escreve carta' });
    expect(res).toEqual({ ok: false, status: 'DEGRADED', message: 'IA indisponível' });
    expect(created).toHaveLength(0);
  });

  it('conversa de outro utilizador → 404; auditor não usa o chat', async () => {
    const { svc } = build([]);
    await expect(
      svc.chat(colab, { mode: AssistantMode.ASK, message: 'olá', conversationId: 'alheia' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      svc.chat(auditor, { mode: AssistantMode.ASK, message: 'olá' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('detectForbiddenCategories / clampDays', () => {
  it('detecta temas que nunca saem', () => {
    expect(detectForbiddenCategories('há uma denúncia anónima')).toContain('whistleblowing');
    expect(detectForbiddenCategories('filiação sindical')).toContain('union_membership');
    expect(detectForbiddenCategories('Quantas férias pendentes?')).toEqual([]);
  });
  it('limita o horizonte a 1–90 dias', () => {
    expect(clampDays(500)).toBe(90);
    expect(clampDays(0)).toBe(1);
    expect(clampDays(undefined)).toBe(30);
  });
});

describe('HrAssistantToolsService', () => {
  const prisma = { user: { findMany: jest.fn(async () => [{ id: 3 }, { id: 4 }]) } };
  const tools = new HrAssistantToolsService(prisma as never);
  it('colaborador só vê ferramentas pessoais; escopo é o próprio', async () => {
    expect(tools.available(colab).map(t => t.name)).toEqual([
      'mandatory_trainings_due',
      'pending_leave_requests',
    ]);
    expect(await tools.scopeFor(colab)).toEqual([9]);
    expect(await tools.scopeFor(rh)).toBeNull();
  });
  it('a IA não consegue chamar ferramenta fora do perfil', async () => {
    expect(await tools.run(colab, 't1', 'requisitions_summary', {})).toBeNull();
    expect(await tools.run(colab, 't1', 'inexistente', {})).toBeNull();
  });
});
