// src/health-safety/hs-access.service.ts
// Âmbito de acesso do módulo (regra 14: confirmar sempre por método). A separação entre camada
// administrativa e clínica vive aqui: só uma pessoa com a função OCCUPATIONAL_DOCTOR passa
// `assertDoctor`; Admin/RH nunca leem dados clínicos.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { HsStaffRole } from '@prisma/client';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';
import { PrismaService } from '../prisma/prisma.service';
import { HsSettingsService } from './settings/hs-settings.service';

export interface HsProfile {
  userId: number;
  roleName: string;
  isAdmin: boolean; // ADMIN / RH
  isReader: boolean; // DIRECTOR / AUDITOR
  isAuditor: boolean;
  isManager: boolean; // GESTOR / LIDER
  isDoctor: boolean;
  isTechnician: boolean;
  isCommittee: boolean;
}

export function pageParams(
  page?: number,
  limit?: number,
): { page: number; limit: number; skip: number; take: number } {
  const p = Math.max(1, page ?? 1);
  const l = Math.min(100, Math.max(1, limit ?? 20));
  return { page: p, limit: l, skip: (p - 1) * l, take: l };
}

@Injectable()
export class HsAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
  ) {}

  async profile(user: CurrentUserData): Promise<HsProfile> {
    const tenantId = await this.settings.resolveTenantId();
    const roleName = user.role?.name ?? '';
    const staff = await this.prisma.hsStaff.findMany({
      where: { tenantId, userId: user.id, isActive: true },
      select: { role: true },
    });
    const has = (r: HsStaffRole) => staff.some(s => s.role === r);
    return {
      userId: user.id,
      roleName,
      isAdmin: roleName === Role.ADMIN || roleName === Role.RH,
      isReader: roleName === Role.DIRECTOR || roleName === Role.AUDITOR,
      isAuditor: roleName === Role.AUDITOR,
      isManager: roleName === Role.GESTOR || roleName === Role.LIDER,
      isDoctor: has(HsStaffRole.OCCUPATIONAL_DOCTOR),
      isTechnician: has(HsStaffRole.SAFETY_TECHNICIAN),
      isCommittee: has(HsStaffRole.COMMITTEE_MEMBER),
    };
  }

  /** O auditor só lê; nunca escreve. */
  assertCanWrite(p: HsProfile): void {
    if (p.isAuditor)
      throw new ForbiddenException('O perfil de auditoria só tem acesso de leitura.');
  }

  /** Admin/RH ou técnico de SST: gestão do módulo (não clínica). */
  assertManage(p: HsProfile): void {
    this.assertCanWrite(p);
    if (!p.isAdmin && !p.isTechnician) {
      throw new ForbiddenException('Sem permissão para gerir Saúde e Segurança.');
    }
  }

  /** Só o profissional de saúde designado acede aos dados clínicos (nem Admin nem RH). */
  assertDoctor(p: HsProfile): void {
    if (!p.isDoctor) {
      throw new ForbiddenException(
        'Os dados clínicos só são acessíveis ao profissional de saúde ocupacional.',
      );
    }
  }

  /** Vê dados administrativos de qualquer colaborador (aptidão, não clínicos). */
  canSeeAllAdministrative(p: HsProfile): boolean {
    return p.isAdmin || p.isReader || p.isTechnician || p.isDoctor;
  }

  /** Ids dos subordinados diretos da chefia. */
  async teamUserIds(managerId: number): Promise<number[]> {
    const rows = await this.prisma.user.findMany({
      where: { managerId },
      select: { id: true },
    });
    return rows.map(r => r.id);
  }

  /**
   * Colaboradores que o utilizador pode ver na camada administrativa:
   * `null` = todos; lista = só esses (equipa da chefia, ou o próprio).
   */
  async visibleUserIds(p: HsProfile): Promise<number[] | null> {
    if (this.canSeeAllAdministrative(p)) return null;
    if (p.isManager) return [p.userId, ...(await this.teamUserIds(p.userId))];
    return [p.userId];
  }

  /** O utilizador pode ver a camada administrativa deste colaborador? */
  async assertCanSeeUser(p: HsProfile, targetUserId: number): Promise<void> {
    const ids = await this.visibleUserIds(p);
    if (ids && !ids.includes(targetUserId)) {
      throw new ForbiddenException('Sem acesso a este colaborador.');
    }
  }
}
