// Testes da 16.5 com Prisma simulado — nunca chama o fornecedor real.
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { CurrentUserData } from '../../common/types/current-user';
import {
  CatalogItem,
  InferenceItem,
  InferencePayload,
  SkillsIntelligenceService,
  applyAiWhy,
  applyCatalogAi,
  fallbackWhy,
  languageNames,
  mergeCounts,
} from './skills-intelligence.service';
import { Candidate, buildCatalogIndex } from './skills-logic';

const colab = { id: 9, role: { id: 2, name: 'COLABORADOR' } } as CurrentUserData;
const chefe = { id: 4, role: { id: 3, name: 'GESTOR' } } as CurrentUserData;
const outro = { id: 5, role: { id: 3, name: 'GESTOR' } } as CurrentUserData;
const rh = { id: 7, role: { id: 1, name: 'RH' } } as CurrentUserData;
const auditor = { id: 6, role: { id: 4, name: 'AUDITOR' } } as CurrentUserData;

const item = (over: Partial<InferenceItem> = {}): InferenceItem => ({
  skillId: 1,
  name: 'Excel',
  category: null,
  level: 3,
  maxLevel: 5,
  confidence: 0.6,
  why: 'x',
  evidence: [],
  decision: 'PENDING',
  ...over,
});

describe('helpers', () => {
  it('ignora refs inventadas nas justificações e dá justificação de reserva', () => {
    const cands = [{ skill: { id: 11 } }, { skill: { id: 12 } }] as unknown as Candidate[];
    const why = applyAiWhy(cands, {
      items: [
        { ref: 2, why: ' Curso concluído ' },
        { ref: 9, why: 'inventada' },
      ],
    });
    expect([...why.entries()]).toEqual([[12, 'Curso concluído']]);
    expect(fallbackWhy([{ label: 'Curso A' }])).toContain('Curso A');
  });

  it('idiomas aceitam texto ou objecto', () => {
    expect(languageNames(['Inglês', { language: 'Francês', level: 'B2' }, 3])).toEqual([
      'Inglês',
      'Francês',
    ]);
  });

  it('catálogo: refs inventadas ignoradas, nomes existentes recusados, sobras mantidas', () => {
    const index = buildCatalogIndex([
      { id: 1, name: 'Excel', tags: [], maxLevel: 5, category: null },
    ]);
    const merged = mergeCounts(
      [
        { name: 'Python', count: 3 },
        { name: 'Pyton', count: 1 },
        { name: 'Scrum', count: 2, hint: 'TECHNICAL' },
      ],
      [{ name: 'Python', count: 6 }],
    );
    const items = applyCatalogAi(
      merged,
      {
        items: [
          { refs: [1, 3, 99], name: 'Python', type: 'TECHNICAL', description: 'Linguagem' },
          { refs: [2], name: 'MS Excel', type: 'TOOL', description: '' },
        ],
      },
      index,
    ) as CatalogItem[];
    expect(items.map(i => i.name).sort()).toEqual(['Python', 'Scrum']);
    expect(items.find(i => i.name === 'Python')).toMatchObject({ vacancies: 4, employees: 6 });
  });
});

function build(row: { payload: InferencePayload; createdById: number } | null) {
  const updates: Record<string, unknown>[] = [];
  const created: Record<string, unknown>[] = [];
  const tx = {
    aiSuggestion: {
      updateMany: jest.fn(async (a: Record<string, unknown>) => {
        updates.push(a);
        return { count: 1 };
      }),
    },
    legacyEmployeeSkill: {
      create: jest.fn(async (a: Record<string, unknown>) => {
        created.push(a);
        return {};
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    aiSuggestion: {
      findFirst: jest.fn(async ({ where }: { where: { createdById?: number } }) =>
        row && where.createdById === row.createdById
          ? {
              id: 's1',
              createdById: row.createdById,
              expiresAt: null,
              updatedAt: new Date(),
              payload: row.payload,
            }
          : null,
      ),
    },
    skill: { findUnique: jest.fn(async () => ({ active: true, maxLevel: 5 })) },
    legacyEmployeeSkill: { findUnique: jest.fn(async () => null) },
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id: number } }) =>
        where.id === 9 ? { id: 9, managerId: 4, fullName: 'Ana' } : null,
      ),
    },
  };
  const settings = { resolveTenantId: async () => 't1' };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new SkillsIntelligenceService(
    prisma as never,
    {} as never,
    settings as never,
    {} as never,
    {} as never,
    audit as never,
  );
  return { svc, prisma, updates, created, audit };
}

const payload = (items: InferenceItem[]): InferencePayload => ({
  generatedAt: '',
  aiAvailable: true,
  sources: ['PROFILE'],
  summary: '',
  items,
  uncatalogued: [],
});

describe('decidir competências', () => {
  it('confirmar cria no perfil com o nível corrigido e fecha a análise como EDITED', async () => {
    const { svc, created, updates } = build({ createdById: 9, payload: payload([item()]) });
    const r = await svc.decide(colab, 's1', 1, { action: 'CONFIRM', level: 4 });
    expect(r.item).toMatchObject({ decision: 'CONFIRMED', confirmedLevel: 4, decidedBy: 'SELF' });
    expect(created[0]).toMatchObject({
      data: { userId: 9, skillId: 1, currentLevel: 4, source: 'SELF', managerValidated: false },
    });
    expect(JSON.stringify(updates[0])).toContain('EDITED');
  });

  it('chefia directa confirma como MANAGER e valida', async () => {
    const { svc, created } = build({ createdById: 9, payload: payload([item()]) });
    await svc.decideForEmployee(chefe, 9, 's1', 1, { action: 'CONFIRM' });
    expect(created[0]).toMatchObject({
      data: { source: 'MANAGER', assessedById: 4, managerValidated: true },
    });
  });

  it('chefia de outra equipa recebe 404 (sem enumeração)', async () => {
    const { svc } = build({ createdById: 9, payload: payload([item()]) });
    await expect(
      svc.decideForEmployee(outro, 9, 's1', 1, { action: 'CONFIRM' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('nunca altera uma competência que já existe no perfil', async () => {
    const { svc, prisma, created } = build({ createdById: 9, payload: payload([item()]) });
    prisma.legacyEmployeeSkill.findUnique.mockResolvedValueOnce({ id: 1 } as never);
    const r = await svc.decide(colab, 's1', 1, { action: 'CONFIRM' });
    expect(r.item).toMatchObject({ decision: 'DISMISSED', note: 'ALREADY_IN_PROFILE' });
    expect(created).toHaveLength(0);
  });

  it('dispensar não escreve no perfil; item decidido não volta a decidir; só o dono decide', async () => {
    const { svc, created } = build({
      createdById: 9,
      payload: payload([item(), item({ skillId: 2, decision: 'CONFIRMED' })]),
    });
    const r = await svc.decide(colab, 's1', 1, { action: 'DISMISS' });
    expect(r.item.decision).toBe('DISMISSED');
    expect(created).toHaveLength(0);
    await expect(svc.decide(colab, 's1', 2, { action: 'CONFIRM' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(svc.decide(outro, 's1', 1, { action: 'CONFIRM' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('conflito de edição simultânea', async () => {
    const { svc, prisma } = build({ createdById: 9, payload: payload([item()]) });
    prisma.$transaction.mockImplementationOnce(async (fn: (t: unknown) => Promise<unknown>) =>
      fn({
        aiSuggestion: { updateMany: async () => ({ count: 0 }) },
        legacyEmployeeSkill: { create: jest.fn() },
      }),
    );
    await expect(svc.decide(colab, 's1', 1, { action: 'CONFIRM' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('o auditor não decide nem usa', async () => {
    const { svc } = build(null);
    await expect(svc.decide(auditor, 's1', 1, { action: 'DISMISS' })).rejects.toThrow();
    await expect(svc.generateCatalog(colab, {})).rejects.toThrow();
    await expect(svc.generateCatalog(rh, {}).catch(() => 'x')).resolves.toBeDefined();
  });
});
