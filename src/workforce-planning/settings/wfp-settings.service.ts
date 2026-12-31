// src/workforce-planning/settings/wfp-settings.service.ts
// Definições por tenant: moeda, ano fiscal, taxas e pressupostos por defeito. Nada fixo no código.
import { platformCurrency } from '../../common/utils/money-format.util';
import { Injectable } from '@nestjs/common';
import { Prisma, WfpSettings } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAuditService } from '../wfp-audit.service';
import { WFP_AUDIT } from '../wfp.constants';
import { UpdateWfpSettingsDto } from '../wfp.dto';

@Injectable()
export class WfpSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: WfpAuditService,
  ) {}

  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /** Sem `upsert`: leituras paralelas na 1.ª vez causavam P2002 (padrão dos módulos 11/17). */
  async get(tenantId?: string): Promise<WfpSettings> {
    const row = await this.stored(tenantId);
    return { ...row, baseCurrency: platformCurrency() };
  }

  private async stored(tenantId?: string): Promise<WfpSettings> {
    const id = tenantId ?? (await this.resolveTenantId());
    const existing = await this.prisma.wfpSettings.findUnique({ where: { tenantId: id } });
    if (existing) return existing;
    try {
      return await this.prisma.wfpSettings.create({ data: { tenantId: id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.wfpSettings.findUniqueOrThrow({ where: { tenantId: id } });
      }
      throw e;
    }
  }

  async update(user: CurrentUserData, dto: UpdateWfpSettingsDto): Promise<WfpSettings> {
    const tenantId = await this.resolveTenantId();
    const before = await this.get(tenantId);
    const { exchangeRates, ...rest } = dto;
    const after = await this.prisma.wfpSettings.update({
      where: { tenantId },
      data: {
        ...rest,
        ...(exchangeRates !== undefined ? { exchangeRates: exchangeRates } : {}),
      },
    });
    const changed = Object.keys(dto);
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.SETTINGS, after.id, {
      changed,
      before: Object.fromEntries(
        changed.map(k => [k, JSON.stringify((before as Record<string, unknown>)[k])]),
      ),
      after: Object.fromEntries(
        changed.map(k => [k, JSON.stringify((after as Record<string, unknown>)[k])]),
      ),
    });
    return after;
  }
}
