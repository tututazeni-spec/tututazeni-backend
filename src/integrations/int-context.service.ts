// src/integrations/int-context.service.ts
// Resolve a empresa (tenant) do pedido. O JWT ainda não traz tenantId (common/helpers/tenant.helper.ts),
// por isso usa-se a empresa por omissão — TODAS as queries do módulo filtram por este id (§1.6).
import { Injectable } from '@nestjs/common';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class IntContextService {
  constructor(private readonly prisma: PrismaService) {}

  tenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }
}
