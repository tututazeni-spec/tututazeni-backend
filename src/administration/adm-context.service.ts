// src/administration/adm-context.service.ts
// Resolve a empresa (tenant) do pedido e o nível do utilizador. Hoje o JWT não traz tenantId
// (ver common/helpers/tenant.helper.ts), por isso a empresa de trabalho é a empresa por omissão;
// as listagens de plataforma (Super Admin) leem todas as empresas.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { CurrentUserData } from '../common/types/current-user';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdmContextService {
  constructor(private readonly prisma: PrismaService) {}

  tenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /** Lança 403 se o utilizador não for o Super Admin da plataforma (regra 14: por método). */
  assertSuperAdmin(user: CurrentUserData): void {
    if (user.isSuperAdmin !== true) {
      throw new ForbiddenException('Apenas o Super Admin da plataforma pode fazer esta operação.');
    }
  }

  isSuperAdmin(user: CurrentUserData): boolean {
    return user.isSuperAdmin === true;
  }
}
