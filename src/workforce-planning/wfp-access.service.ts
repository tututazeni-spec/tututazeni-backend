// src/workforce-planning/wfp-access.service.ts
// Âmbito por perfil (regra 14: confirmar por método). ADMIN/RH/DIRECTOR/AUDITOR veem tudo;
// GESTOR/LIDER só os departamentos onde estão ou que chefiam. O auditor nunca escreve.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';
import { ACTION_AUTHORITY, WorkflowAction } from './wfp-workflow';
import { PrismaService } from '../prisma/prisma.service';

export interface WfpScope {
  userId: number;
  roleName: string;
  isAdmin: boolean; // ADMIN / RH
  isDirector: boolean;
  isAuditor: boolean;
  isManager: boolean; // GESTOR / LIDER
  /** true = sem restrição de departamento. */
  all: boolean;
  departmentIds: number[];
}

@Injectable()
export class WfpAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async scopeOf(user: CurrentUserData): Promise<WfpScope> {
    const roleName = user.role?.name ?? '';
    const isAdmin = roleName === Role.ADMIN || roleName === Role.RH;
    const isDirector = roleName === Role.DIRECTOR;
    const isAuditor = roleName === Role.AUDITOR;
    const isManager = roleName === Role.GESTOR || roleName === Role.LIDER;
    const all = isAdmin || isDirector || isAuditor;
    let departmentIds: number[] = [];
    if (!all) {
      const [me, headed] = await Promise.all([
        this.prisma.user.findUnique({ where: { id: user.id }, select: { departmentId: true } }),
        this.prisma.department.findMany({
          where: {
            OR: [{ headId: user.id }, { deputyHeadId: user.id }, { directManagerId: user.id }],
          },
          select: { id: true },
        }),
      ]);
      const set = new Set<number>(headed.map(d => d.id));
      if (me?.departmentId != null) set.add(me.departmentId);
      departmentIds = [...set];
    }
    return {
      userId: user.id,
      roleName,
      isAdmin,
      isDirector,
      isAuditor,
      isManager,
      all,
      departmentIds,
    };
  }

  assertCanWrite(user: CurrentUserData): void {
    if ((user.role?.name ?? '') === Role.AUDITOR) {
      throw new ForbiddenException('O perfil de auditoria só tem acesso de leitura.');
    }
  }

  assertManage(scope: WfpScope): void {
    if (!scope.isAdmin)
      throw new ForbiddenException('Apenas RH/administração pode fazer esta ação.');
  }

  /** Valida quem pode executar cada ação do fluxo (RH/admin vs. direção). */
  assertAuthority(scope: WfpScope, action: WorkflowAction): void {
    const need = ACTION_AUTHORITY[action];
    const ok =
      need === 'MANAGE' ? scope.isAdmin : scope.isDirector || scope.roleName === Role.ADMIN;
    if (!ok) {
      throw new ForbiddenException(
        need === 'MANAGE'
          ? 'Apenas RH/administração pode fazer esta ação.'
          : 'Apenas a direção pode aprovar ou rejeitar.',
      );
    }
  }

  assertDepartment(scope: WfpScope, departmentId: number | null | undefined): void {
    if (scope.all) return;
    if (departmentId == null || !scope.departmentIds.includes(departmentId)) {
      throw new ForbiddenException('Não tem acesso a este departamento.');
    }
  }

  /** Filtro Prisma por departamento (vazio para quem vê tudo; sem departamentos → nada). */
  departmentFilter(scope: WfpScope, field = 'departmentId'): Record<string, unknown> {
    if (scope.all) return {};
    return { [field]: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } };
  }
}

export function pageParams(
  page?: number,
  limit?: number,
): { page: number; limit: number; skip: number; take: number } {
  const p = Math.max(1, page ?? 1);
  const l = Math.min(100, Math.max(1, limit ?? 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}
