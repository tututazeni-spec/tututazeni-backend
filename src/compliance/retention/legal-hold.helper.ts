// src/compliance/retention/legal-hold.helper.ts
// Consulta única dos *legal holds* activos, usada pela retenção (17.9) e pela eliminação a pedido
// do titular (17.4 / settings/personal-data). Função pura sobre o Prisma para não criar
// dependência circular entre módulos.
import type { ComplianceLegalHold } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export type LegalHoldTargetType = 'DOCUMENT' | 'COMPANY_DOCUMENT' | 'USER';

export interface LegalHoldScope {
  targetType: LegalHoldTargetType;
  targetId: string;
}

/**
 * Holds em vigor (não libertados, já iniciados, ainda não expirados) que abrangem o alvo:
 * os globais (sem alvo) e os que apontam exactamente para ele.
 */
export async function findBlockingLegalHolds(
  prisma: Pick<PrismaService, 'complianceLegalHold'>,
  tenantId: string,
  scopes: LegalHoldScope[],
  now: Date = new Date(),
): Promise<ComplianceLegalHold[]> {
  return prisma.complianceLegalHold.findMany({
    where: {
      tenantId,
      releasedAt: null,
      activeFrom: { lte: now },
      AND: [
        { OR: [{ activeUntil: null }, { activeUntil: { gt: now } }] },
        {
          OR: [
            { targetType: null },
            ...scopes.map(s => ({ targetType: s.targetType, targetId: s.targetId })),
          ],
        },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });
}

/** Todos os holds em vigor do tenant (para a retenção decidir em memória, sem uma query por item). */
export async function listActiveLegalHolds(
  prisma: Pick<PrismaService, 'complianceLegalHold'>,
  tenantId: string,
  now: Date = new Date(),
): Promise<ComplianceLegalHold[]> {
  return prisma.complianceLegalHold.findMany({
    where: {
      tenantId,
      releasedAt: null,
      activeFrom: { lte: now },
      OR: [{ activeUntil: null }, { activeUntil: { gt: now } }],
    },
  });
}

/** Algum dos holds abrange o alvo (ou é global)? Função pura para uso em ciclos. */
export function blockingHoldFor(
  holds: readonly ComplianceLegalHold[],
  scopes: readonly LegalHoldScope[],
): ComplianceLegalHold | undefined {
  return holds.find(
    h =>
      h.targetType === null ||
      scopes.some(s => s.targetType === h.targetType && s.targetId === h.targetId),
  );
}
