// src/compliance/settings/compliance-settings.service.ts
// Definições do módulo por tenant (prazos e regras configuráveis). Uma linha por tenant,
// criada à primeira leitura.
import { Injectable } from '@nestjs/common';
import { ComplianceSettings, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { ComplianceAuditService } from '../compliance-audit.service';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { UpdateComplianceSettingsDto } from './compliance-settings.dto';

@Injectable()
export class ComplianceSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: ComplianceAuditService,
  ) {}

  resolveTenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  /**
   * Definições do tenant (criadas na primeira leitura). Não usa `upsert`: o painel faz várias
   * leituras em paralelo e, sem linha ainda, duas chamadas tentavam criá-la ao mesmo tempo
   * (P2002 no tenantId único → 500). Aqui quem perde a corrida apenas relê.
   */
  async get(tenantId?: string): Promise<ComplianceSettings> {
    const id = tenantId ?? (await this.resolveTenantId());
    const existing = await this.prisma.complianceSettings.findUnique({ where: { tenantId: id } });
    if (existing) return existing;
    try {
      return await this.prisma.complianceSettings.create({ data: { tenantId: id } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        return this.prisma.complianceSettings.findUniqueOrThrow({ where: { tenantId: id } });
      }
      throw e;
    }
  }

  async update(user: CurrentUserData, dto: UpdateComplianceSettingsDto) {
    const tenantId = await this.resolveTenantId();
    const before = await this.get(tenantId);
    const after = await this.prisma.complianceSettings.update({
      where: { tenantId },
      data: dto,
    });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.SETTINGS, after.id, {
      changed: Object.keys(dto),
      before: pick(before, dto),
      after: pick(after, dto),
    });
    return after;
  }
}

function pick(row: ComplianceSettings, dto: UpdateComplianceSettingsDto): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(dto) as (keyof UpdateComplianceSettingsDto)[]) out[k] = row[k];
  return out;
}
