// src/recruitment/recruitment-access.ts
// Funções puras de âmbito/ownership do módulo (regra 14: confirmar sempre por método).
import { ForbiddenException } from '@nestjs/common';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';

export function roleNameOf(user: CurrentUserData): string {
  return user.role?.name ?? '';
}

/** ADMIN/RH: gestão total do módulo (recrutador + administrador). */
export function isRecruitmentAdmin(user: CurrentUserData): boolean {
  const role = roleNameOf(user);
  return role === Role.ADMIN || role === Role.RH;
}

/** Vê tudo (sem filtro de âmbito): admin/RH, direção e auditoria. */
export function canSeeAllRecruitment(user: CurrentUserData): boolean {
  const role = roleNameOf(user);
  return isRecruitmentAdmin(user) || role === Role.DIRECTOR || role === Role.AUDITOR;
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
  const l = Math.min(100, Math.max(1, limit ?? 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}
