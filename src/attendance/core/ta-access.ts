// src/attendance/core/ta-access.ts
// Âmbito/ownership do módulo (regra 14: confirmar sempre por método).
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Role } from '../../auth/enums/role.enum';
import { CurrentUserData } from '../../common/types/current-user';
import {
  leaveScopeOf,
  leaveScopeWhere,
  LeaveScope,
} from '../../leave-management/leave-scope.helper';

export function roleNameOf(user: CurrentUserData): string {
  return user.role?.name ?? '';
}

/** ADMIN/RH: gestão total do módulo. */
export function isTaAdmin(user: CurrentUserData): boolean {
  const role = roleNameOf(user);
  return role === Role.ADMIN || role === Role.RH;
}

/** Âmbito de visibilidade: ORGANIZATION (admin/RH), TEAM (chefia) ou SELF. */
export function taScopeOf(user: CurrentUserData): LeaveScope {
  return leaveScopeOf(user);
}

/** Filtro de User correspondente ao âmbito do perfil (reutiliza o do módulo Leave). */
export function taUserScopeWhere(user: CurrentUserData): Prisma.UserWhereInput {
  return leaveScopeWhere(user);
}

/** Auditor só lê; nunca escreve. */
export function assertCanWrite(user: CurrentUserData): void {
  if (roleNameOf(user) === Role.AUDITOR) {
    throw new ForbiddenException('O perfil de auditoria só tem acesso de leitura.');
  }
}

/** Limita page/limit (o BaseFilterDto não impõe máximo). */
export function pageParams(
  page?: number,
  limit?: number,
): { page: number; limit: number; skip: number; take: number } {
  const p = Math.max(1, page ?? 1);
  const l = Math.min(200, Math.max(1, limit ?? 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}
