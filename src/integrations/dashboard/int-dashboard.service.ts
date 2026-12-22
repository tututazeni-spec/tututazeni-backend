// src/integrations/dashboard/int-dashboard.service.ts
// Painel inicial de /integracoes: só agregados (sem dados pessoais) e alertas acionáveis.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { IntApiUsageService } from '../api-management/int-api-usage.service';
import { IntBankService } from '../bank/int-bank.service';
import { IntBiometricService } from '../biometric/int-biometric.service';
import { IntContextService } from '../int-context.service';

@Injectable()
export class IntDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly usage: IntApiUsageService,
    private readonly bank: IntBankService,
    private readonly bio: IntBiometricService,
  ) {}

  async overview(includeBank: boolean) {
    const tenantId = await this.ctx.tenantId();
    const [
      connectors,
      activeConnectors,
      errorConnectors,
      failedJobs,
      lastJob,
      callsToday,
      bank,
      bio,
    ] = await Promise.all([
      this.prisma.intConnectorInstance.count({ where: { tenantId } }),
      this.prisma.intConnectorInstance.count({ where: { tenantId, status: 'ACTIVE' } }),
      this.prisma.intConnectorInstance.count({ where: { tenantId, status: 'ERROR' } }),
      this.prisma.intSyncJob.count({
        where: {
          tenantId,
          status: { in: ['FAILED', 'PARTIAL'] },
          createdAt: { gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
        },
      }),
      this.prisma.intSyncJob.findFirst({
        where: { tenantId, status: { in: ['COMPLETED', 'PARTIAL'] } },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true, entity: true },
      }),
      this.usage.callsToday(),
      includeBank ? this.bank.overview() : Promise.resolve(null),
      this.bio.summary(),
    ]);
    return {
      connectors,
      activeConnectors,
      errorConnectors,
      failedJobs7d: failedJobs,
      lastSyncAt: lastJob?.finishedAt ?? null,
      lastSyncEntity: lastJob?.entity ?? null,
      apiCallsToday: callsToday,
      paymentsPendingSend: bank ? bank.pendingApproval + bank.pendingSend : null,
      devicesOffline: bio.offline,
      unmatchedPunches: bio.unmatchedEvents,
    };
  }
}
