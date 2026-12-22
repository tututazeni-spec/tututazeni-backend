// src/integrations/api-management/int-api.service.ts
// 19.1 API Management. Chaves e webhooks (CRUD, hash, HMAC, retry, SSRF) já existem em
// ApiIntegrationService — esta aba reutiliza-os; aqui ficam o resumo, as métricas de uso, o reenvio
// manual de entregas e a informação de documentação (âmbitos, limites, Swagger).
import { Injectable } from '@nestjs/common';
import { ApiIntegrationService } from '../../api-integration/api-integration.service';
import { PrismaService } from '../../prisma/prisma.service';
import { API_SCOPE_DOCS, INT_AUDIT } from '../int.constants';
import { IntAuditService } from '../int-audit.service';
import { IntApiUsageService } from './int-api-usage.service';

@Injectable()
export class IntApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly api: ApiIntegrationService,
    private readonly usage: IntApiUsageService,
    private readonly audit: IntAuditService,
  ) {}

  async overview() {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [activeKeys, expiringSoon, webhooks, failedDeliveries, callsToday] = await Promise.all([
      this.prisma.apiKey.count({ where: { active: true } }),
      this.prisma.apiKey.count({
        where: {
          active: true,
          expiresAt: { gte: new Date(), lte: new Date(Date.now() + 14 * 24 * 3600 * 1000) },
        },
      }),
      this.prisma.webhook.count({ where: { active: true } }),
      this.prisma.webhookDelivery.count({ where: { status: 'FAILED', createdAt: { gte: since } } }),
      this.usage.callsToday(),
    ]);
    return { activeKeys, expiringSoon, webhooks, failedDeliveries, callsToday };
  }

  docs() {
    return {
      basePath: '/public-api',
      swaggerPath: '/docs',
      authHeader: 'X-API-Key',
      scopes: API_SCOPE_DOCS,
      defaultRateLimitPerMinute: 1000,
      signatureHeader: 'X-Innova-Signature',
      notes: [
        'A chave completa só é mostrada uma vez, na criação.',
        'Pedidos acima do limite recebem HTTP 429 com o cabeçalho Retry-After.',
        'Os webhooks são assinados com HMAC SHA-256 e repetidos com espera crescente.',
      ],
    };
  }

  async resend(userId: number, deliveryId: string) {
    const r = await this.api.resendDelivery(deliveryId);
    await this.audit.log(userId, 'WEBHOOK_DELIVERY_RESENT', INT_AUDIT.API, deliveryId);
    return r;
  }
}
