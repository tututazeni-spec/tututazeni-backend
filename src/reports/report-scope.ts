// Âmbito de dados dos relatórios: ADMIN/RH vêem a organização; chefias
// (GESTOR/LIDER/DIRECTOR) só a sua equipa. Mesma regra das abas de Férias e
// Assiduidade (leave-scope.helper.ts) — aplicada sempre no backend.
import { Prisma } from '@prisma/client';
import { leaveScopeOf, leaveScopeWhere } from '../leave-management/leave-scope.helper';
import type { CurrentUserData } from '../common/decorators';

/** `undefined` = sem restrição (toda a organização). */
export function reportScope(user: CurrentUserData): Prisma.UserWhereInput | undefined {
  return leaveScopeOf(user) === 'ORGANIZATION' ? undefined : leaveScopeWhere(user);
}
