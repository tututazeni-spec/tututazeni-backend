// src/health-safety/hs-consent.service.ts
// Base legal/consentimento para tratamento de dados de saúde (Lei n.º 22/11), sobre o módulo 17.5.
// Só exige consentimento se o tenant o pediu (HsSettings.requireHealthConsent) E existir uma
// finalidade ativa «HEALTH_DATA» configurada: a saúde ocupacional pode assentar noutra base legal
// (obrigação legal), por isso a ausência da finalidade nunca bloqueia o serviço.
import { ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ConsentsService } from '../compliance/consents/consents.service';
import { HS_CONSENT_PURPOSE } from './hs.constants';
import { HsSettingsService } from './settings/hs-settings.service';

export type ConsentState = 'NOT_REQUIRED' | 'GRANTED' | 'MISSING';

@Injectable()
export class HsConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly consents: ConsentsService,
  ) {}

  async state(userId: number): Promise<ConsentState> {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    if (!cfg.requireHealthConsent) return 'NOT_REQUIRED';
    const purpose = await this.prisma.complianceConsentPurpose.findUnique({
      where: { tenantId_code: { tenantId, code: HS_CONSENT_PURPOSE } },
      select: { active: true },
    });
    if (!purpose?.active) return 'NOT_REQUIRED';
    return (await this.consents.hasConsent(userId, HS_CONSENT_PURPOSE)) ? 'GRANTED' : 'MISSING';
  }

  /** Bloqueia o registo de dados clínicos sem consentimento quando este é exigido. */
  async assertForClinicalData(userId: number): Promise<void> {
    if ((await this.state(userId)) === 'MISSING') {
      throw new ForbiddenException(
        'O colaborador ainda não deu consentimento para o tratamento de dados de saúde.',
      );
    }
  }
}
