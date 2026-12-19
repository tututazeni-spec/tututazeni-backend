// src/labour-relations/lr-access.ts
// Funções puras de âmbito do módulo (regra 14: confirmar sempre por método).
import { ForbiddenException } from '@nestjs/common';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';

export function roleNameOf(user: CurrentUserData): string {
  return user.role?.name ?? '';
}

/** O auditor só lê; nunca escreve. */
export function assertCanWrite(user: CurrentUserData): void {
  if (roleNameOf(user) === Role.AUDITOR) {
    throw new ForbiddenException('O perfil de auditoria só tem acesso de leitura.');
  }
}

export function isAdmin(user: CurrentUserData): boolean {
  return roleNameOf(user) === Role.ADMIN;
}

export function pageParams(
  page?: number,
  limit?: number,
): { page: number; limit: number; skip: number; take: number } {
  const p = Math.max(1, page ?? 1);
  const l = Math.min(100, Math.max(1, limit ?? 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}
