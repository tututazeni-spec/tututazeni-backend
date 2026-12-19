// src/ai-hr/core/ai-maintenance.service.ts
// Retenção configurável (1.3.8, 16.1) e expiração de sugestões. Corre uma vez por dia.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { AiSuggestionsService } from './ai-suggestions.service';

@Injectable()
export class AiMaintenanceService {
  private readonly logger = new Logger(AiMaintenanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly suggestions: AiSuggestionsService,
  ) {}

  @Cron('30 3 * * *')
  async daily(): Promise<void> {
    try {
      const expired = await this.suggestions.expireDue();
      const purged = await this.purgeRetention();
      this.logger.log(`IA: ${expired} sugestões expiradas, ${purged} registos antigos removidos.`);
    } catch (e) {
      this.logger.error(
        `Manutenção da IA falhou: ${e instanceof Error ? e.message : 'erro desconhecido'}`,
      );
    }
  }

  /** Apaga registos de pedidos e conversas além da retenção de cada tenant. */
  async purgeRetention(now: Date = new Date()): Promise<number> {
    const all = await this.prisma.aiSettings.findMany();
    let total = 0;
    for (const s of all) {
      const logCut = new Date(now.getTime() - s.retentionDays * 86_400_000);
      const convCut = new Date(now.getTime() - s.conversationRetentionDays * 86_400_000);
      const [logs, convs] = await Promise.all([
        this.prisma.aiRequestLog.deleteMany({
          where: { tenantId: s.tenantId, createdAt: { lt: logCut } },
        }),
        this.prisma.aiConversation.deleteMany({
          where: { tenantId: s.tenantId, updatedAt: { lt: convCut } },
        }),
      ]);
      total += logs.count + convs.count;
    }
    return total;
  }
}
