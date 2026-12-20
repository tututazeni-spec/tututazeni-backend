import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { AiSuggestionStatus } from '@prisma/client';
import { AiSuggestionsService } from './ai-suggestions.service';
import { CurrentUserData } from '../../common/types/current-user';

const u = (id: number, role: string) => ({ id, role: { id: 1, name: role } }) as CurrentUserData;

function build(row: Record<string, unknown> | null) {
  const prisma = {
    aiSuggestion: {
      findFirst: jest.fn(async () => row),
      updateMany: jest.fn(async () => ({ count: 1 })),
      findUniqueOrThrow: jest.fn(async () => ({ ...row, status: 'ACCEPTED' })),
    },
    user: { findMany: jest.fn(async () => [{ id: 50 }]) },
  };
  const audit = { logEntity: jest.fn(async () => undefined) };
  const svc = new AiSuggestionsService(
    prisma as never,
    { resolveTenantId: async () => 't1' } as never,
    audit as never,
  );
  return { svc, prisma, audit };
}

const proposed = {
  id: 's1',
  status: AiSuggestionStatus.PROPOSED,
  createdById: 1,
  subjectUserId: 50,
  expiresAt: null,
  feature: 'LEARNING',
  kind: 'k',
};

describe('AiSuggestionsService', () => {
  it('colaborador sem acesso não vê a sugestão (404)', async () => {
    const { svc } = build(null);
    await expect(svc.getVisible(u(9, 'COLABORADOR'), 's1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('chefia vê sugestões da equipa directa (filtro por managerId)', async () => {
    const { svc, prisma } = build(proposed);
    await svc.getVisible(u(2, 'GESTOR'), 's1');
    const where = JSON.stringify((prisma.aiSuggestion.findFirst.mock.calls[0] as unknown[])[0]);
    expect(where).toContain('"in":[50]');
  });

  it('recomendações de carreira de outros ficam fora do âmbito de RH/Admin/chefia (16.11)', async () => {
    for (const role of ['RH', 'ADMIN', 'AUDITOR', 'GESTOR']) {
      const { svc, prisma } = build(proposed);
      await svc.getVisible(u(2, role), 's1');
      const where = JSON.stringify((prisma.aiSuggestion.findFirst.mock.calls[0] as unknown[])[0]);
      expect(where).toContain('"feature":{"in":["CAREER","LEARNING","SKILLS"]}');
      expect(where).toContain('"createdById":{"not":2}');
    }
  });

  it('aceitar regista a decisão e audita; nunca aplica nada', async () => {
    const { svc, prisma, audit } = build(proposed);
    await svc.accept(u(1, 'RH'), 's1', 'ok');
    expect(prisma.aiSuggestion.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 's1', status: 'PROPOSED' } }),
    );
    expect(audit.logEntity).toHaveBeenCalledWith(
      1,
      'AI_SUGGESTION_ACCEPTED',
      'AiSuggestion',
      's1',
      expect.anything(),
    );
  });

  it('auditor não decide; já decidida e expirada são recusadas', async () => {
    await expect(build(proposed).svc.accept(u(3, 'AUDITOR'), 's1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      build({ ...proposed, status: AiSuggestionStatus.REJECTED }).svc.accept(u(1, 'RH'), 's1'),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      build({ ...proposed, expiresAt: new Date(Date.now() - 1000) }).svc.accept(u(1, 'RH'), 's1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('o colaborador visado não decide sugestões que outro pediu', async () => {
    const { svc } = build({ ...proposed, subjectUserId: 9, createdById: 1 });
    await expect(svc.accept(u(9, 'COLABORADOR'), 's1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('decisão concorrente perdida → erro', async () => {
    const { svc, prisma } = build(proposed);
    prisma.aiSuggestion.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.reject(u(1, 'RH'), 's1')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('rascunhos individuais de desempenho (16.4)', () => {
  const whereOf = (prisma: ReturnType<typeof build>['prisma']) =>
    JSON.stringify((prisma.aiSuggestion.findFirst.mock.calls[0] as unknown[])[0]);

  it('o auditor não acede a resumos de feedback nem a guias de conversa', async () => {
    const { svc, prisma } = build(proposed);
    await svc.getVisible(u(5, 'AUDITOR'), 's1');
    const w = whereOf(prisma);
    expect(w).toContain('performance_feedback_summary');
    expect(w).toContain('performance_conversation_guide');
    expect(w).toContain('"NOT"');
  });

  it('RH continua a ver tudo do tenant (sem exclusão)', async () => {
    const { svc, prisma } = build(proposed);
    await svc.getVisible(u(7, 'RH'), 's1');
    expect(whereOf(prisma)).not.toContain('performance_feedback_summary');
  });
});
