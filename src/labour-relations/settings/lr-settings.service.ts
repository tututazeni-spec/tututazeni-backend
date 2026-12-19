// src/labour-relations/settings/lr-settings.service.ts
// Definições por tenant: prazos legais e regras ficam em configuração, nunca no código.
import { Injectable } from '@nestjs/common';
import { LrSettings, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { LrAuditService } from '../lr-audit.service';
import { LR_AUDIT } from '../lr.constants';
import { UpdateLrSettingsDto } from './lr-settings.dto';

@Injectable()
export class LrSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: LrAuditService,
  ) {}

  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /** Sem `upsert`: leituras paralelas na 1.ª vez causavam P2002 (mesmo padrão do módulo 17). */
  async get(tenantId?: string): Promise<LrSettings> {
    const id = tenantId ?? (await this.resolveTenantId());
    const existing = await this.prisma.lrSettings.findUnique({ where: { tenantId: id } });
    if (existing) return existing;
    try {
      return await this.prisma.lrSettings.create({ data: { tenantId: id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.lrSettings.findUniqueOrThrow({ where: { tenantId: id } });
      }
      throw e;
    }
  }

  async update(user: CurrentUserData, dto: UpdateLrSettingsDto): Promise<LrSettings> {
    const tenantId = await this.resolveTenantId();
    const before = await this.get(tenantId);
    const after = await this.prisma.lrSettings.update({ where: { tenantId }, data: dto });
    const changed = Object.keys(dto) as (keyof UpdateLrSettingsDto)[];
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.SETTINGS, after.id, {
      changed,
      before: Object.fromEntries(changed.map(k => [k, before[k]])),
      after: Object.fromEntries(changed.map(k => [k, after[k]])),
    });
    return after;
  }
}
