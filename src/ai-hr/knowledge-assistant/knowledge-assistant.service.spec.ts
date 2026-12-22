// Testes da 16.10 com gateway e pesquisa simulados — nunca chama o fornecedor real.
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import {
  buildCitations,
  KnowledgeAssistantService,
  sourceLink,
} from './knowledge-assistant.service';
import { KnowledgeHit } from './knowledge-retriever';
import { readOptions } from './knowledge-index.service';
import { NO_ANSWER_TEXT } from './knowledge-assistant.constants';

const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const rh = { id: 1, role: { id: 1, name: 'RH' } } as CurrentUserData;
const auditor = { id: 5, role: { id: 3, name: 'AUDITOR' } } as CurrentUserData;

const hit = (over: Partial<KnowledgeHit> = {}): KnowledgeHit => ({
  id: 'c1',
  sourceType: 'KNOWLEDGE_ARTICLE',
  sourceId: '7',
  title: 'Política de férias',
  section: '1. Direito',
  version: 'v2',
  content: 'Os colaboradores têm 22 dias úteis de férias.',
  score: 0.5,
  ...over,
});

function build(
  opts: { hits?: KnowledgeHit[]; gateway?: unknown[]; aliveArticles?: number[] } = {},
) {
  const messages: Record<string, unknown>[] = [];
  const logs: Record<string, unknown>[] = [];
  const gatewayCalls: Record<string, unknown>[] = [];
  const gateway = {
    run: jest.fn(async (i: Record<string, unknown>) => {
      gatewayCalls.push(i);
      return (opts.gateway ?? []).shift();
    }),
  };
  const retriever = { search: jest.fn(async () => opts.hits ?? []) };
  const prisma = {
    user: { findUnique: async () => ({ departmentId: 3, fullName: 'Ana Silva' }) },
    knowledgeArticle: {
      findMany: jest.fn(async () => (opts.aliveArticles ?? [7]).map(id => ({ id }))),
    },
    libraryItem: { findMany: jest.fn(async () => []) },
    document: { findMany: jest.fn(async () => []) },
    aiKnowledgeChunk: { deleteMany: jest.fn(async () => ({ count: 1 })) },
    knowledgeSearchLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        logs.push(data);
        return data;
      }),
    },
    aiConversation: {
      findFirst: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'c1' })),
      update: jest.fn(async () => ({})),
    },
    aiConversationMessage: {
      findFirst: jest.fn(async () => null),
      findMany: async () => [],
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        messages.push(data);
        return { id: `m${messages.length}`, createdAt: new Date() };
      }),
    },
  };
  const settings = { resolveTenantId: async () => 't1' };
  const prompts = { ensureDefault: jest.fn(async () => undefined) };
  const suggestions = {
    create: jest.fn(async (i: Record<string, unknown>) => ({ id: 's1', ...i })),
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new KnowledgeAssistantService(
    prisma as never,
    gateway as never,
    settings as never,
    prompts as never,
    suggestions as never,
    retriever as never,
    {} as never,
    audit as never,
  );
  return { svc, prisma, gateway, gatewayCalls, retriever, logs, messages, suggestions };
}

const ok = (data: Record<string, unknown>) => ({
  ok: true,
  data,
  requestLogId: 'r1',
  cached: false,
  provider: 'x',
  model: 'y',
});

describe('KnowledgeAssistantService.ask', () => {
  it('responde com citações construídas pelo servidor', async () => {
    const { svc, logs, messages } = build({
      hits: [hit()],
      gateway: [ok({ answered: true, answer: '22 dias úteis.', used: [1], confidence: 0.9 })],
    });
    const res = await svc.ask(colab, { question: 'Quantos dias de férias tenho?' });
    expect(res.ok).toBe(true);
    if (res.ok === true) {
      expect(res.message.answered).toBe(true);
      expect(res.message.citations).toHaveLength(1);
      expect(res.message.citations[0]).toMatchObject({
        title: 'Política de férias',
        version: 'v2',
        link: '/knowledge?article=7',
      });
    }
    expect(logs[0]).toMatchObject({ resultsCount: 1 });
    expect(messages[1]).toMatchObject({ role: 'assistant' });
  });

  it('sem excertos: "não sei" sem chamar a IA e regista lacuna', async () => {
    const { svc, gateway, logs } = build({ hits: [] });
    const res = await svc.ask(colab, { question: 'Quem aprova o orçamento de viagens?' });
    expect(gateway.run).not.toHaveBeenCalled();
    expect(res.ok === true && res.message.answered).toBe(false);
    expect(res.ok === true && res.message.content).toBe(NO_ANSWER_TEXT);
    expect(logs[0]).toMatchObject({ resultsCount: 0 });
  });

  it('o modelo diz que não sabe: sem citações e conta como lacuna', async () => {
    const { svc, logs } = build({
      hits: [hit()],
      gateway: [
        ok({
          answered: false,
          answer: 'Os documentos não cobrem isso.',
          used: [],
          confidence: 0.2,
        }),
      ],
    });
    const res = await svc.ask(colab, { question: 'Posso levar o cão para o trabalho?' });
    expect(res.ok === true && res.message.answered).toBe(false);
    expect(res.ok === true && res.message.citations).toEqual([]);
    expect(logs[0]).toMatchObject({ resultsCount: 0 });
  });

  it('answered=true mas sem excertos válidos é tratado como sem resposta', async () => {
    const { svc } = build({
      hits: [hit()],
      gateway: [ok({ answered: true, answer: 'Inventado', used: [9], confidence: 0.9 })],
    });
    const res = await svc.ask(colab, { question: 'Qual o prazo para reclamar?' });
    expect(res.ok === true && res.message.answered).toBe(false);
    expect(res.ok === true && res.message.content).toBe(NO_ANSWER_TEXT);
  });

  it('fonte que já não está vigente é descartada e removida do índice', async () => {
    const { svc, prisma, gateway } = build({ hits: [hit()], aliveArticles: [] });
    const res = await svc.ask(colab, { question: 'Quantos dias de férias tenho?' });
    expect(gateway.run).not.toHaveBeenCalled();
    expect(res.ok === true && res.message.answered).toBe(false);
    expect(prisma.aiKnowledgeChunk.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 't1', sourceType: 'KNOWLEDGE_ARTICLE', sourceId: { in: ['7'] } },
    });
  });

  it('pergunta sobre temas proibidos não pesquisa nem chama a IA', async () => {
    const { svc, retriever, gateway } = build({ hits: [hit()] });
    const res = await svc.ask(colab, { question: 'Quero ver a baixa médica do João' });
    expect(retriever.search).not.toHaveBeenCalled();
    expect(gateway.run).not.toHaveBeenCalled();
    expect(res.ok === true && res.message.answered).toBe(false);
  });

  it('passa as permissões do utilizador à pesquisa', async () => {
    const { svc, retriever } = build({ hits: [] });
    await svc.ask(colab, { question: 'Como pedir licença?' });
    expect(retriever.search).toHaveBeenCalledWith(
      't1',
      'Como pedir licença?',
      { roleName: 'COLABORADOR', departmentId: 3, global: false },
      6,
    );
    await svc.ask(rh, { question: 'Como pedir licença?' });
    expect(retriever.search).toHaveBeenLastCalledWith(
      't1',
      'Como pedir licença?',
      expect.objectContaining({ global: true }),
      6,
    );
  });

  it('propaga bloqueios do gateway (quota/interruptor)', async () => {
    const { svc } = build({
      hits: [hit()],
      gateway: [{ ok: false, status: 'QUOTA', message: 'Limite atingido', requestLogId: 'r' }],
    });
    const res = await svc.ask(colab, { question: 'Quantos dias de férias tenho?' });
    expect(res).toEqual({ ok: false, status: 'QUOTA', message: 'Limite atingido' });
  });

  it('auditor não usa o assistente', async () => {
    const { svc } = build();
    await expect(svc.ask(auditor, { question: 'Olá, como estás?' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});

describe('governação e utilitários', () => {
  it('só Admin/RH gerem fontes', async () => {
    const { svc } = build();
    await expect(svc.sources(colab)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.gaps(colab)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.reindex(colab)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('proposeTicket falha para mensagem de outro utilizador', async () => {
    const { svc } = build();
    await expect(svc.proposeTicket(colab, 'm-x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('proposeTicket cria sugestão com a pergunta', async () => {
    const { svc, prisma, suggestions } = build();
    prisma.aiConversationMessage.findFirst.mockResolvedValueOnce({
      id: 'm2',
      sources: { answered: false, citations: [], question: 'Quem aprova viagens?' },
    } as never);
    await svc.proposeTicket(colab, 'm2');
    expect(suggestions.create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'knowledge.OPEN_TICKET',
        createdById: 9,
        payload: expect.objectContaining({ subject: 'Quem aprova viagens?' }),
      }),
    );
  });

  it('buildCitations ignora números inválidos e duplicados', () => {
    const live = [{ hit: hit(), outdated: true }];
    const c = buildCitations(live, [1, 1, 0, 5, 1.5]);
    expect(c).toHaveLength(1);
    expect(c[0].outdated).toBe(true);
  });

  it('sourceLink por tipo', () => {
    expect(sourceLink('LIBRARY', 'abc')).toBe('/library/abc');
    expect(sourceLink('DOCUMENT', '3')).toBe('/documents');
  });

  it('readOptions: Documentos desligados por omissão; valores inválidos ignorados', () => {
    expect(readOptions(null).sources).toEqual({
      KNOWLEDGE_ARTICLE: true,
      LIBRARY: true,
      DOCUMENT: false,
    });
    expect(
      readOptions({ sources: { DOCUMENT: true, LIBRARY: 'x' }, excludeKeywords: ['a', 5] }),
    ).toMatchObject({
      sources: { DOCUMENT: true, LIBRARY: true },
      excludeKeywords: ['a'],
    });
  });
});
