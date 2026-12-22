// src/workforce-planning/headcount/wfp-snapshot.cron.ts
// Fotografia mensal automática do headcount (12.2). Corre no dia 1 às 02:10; idempotente (upsert).
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WfpHeadcountService } from './wfp-headcount.service';

@Injectable()
export class WfpSnapshotCron {
  private readonly logger = new Logger(WfpSnapshotCron.name);

  constructor(
    private readonly headcount: WfpHeadcountService,
    private readonly settings: WfpSettingsService,
  ) {}

  @Cron('10 2 1 * *')
  async monthly(): Promise<void> {
    try {
      const s = await this.settings.get();
      if (!s.snapshotAutoEnabled) return;
      // Fotografa o mês que acabou de fechar.
      const now = new Date();
      const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0, 23, 59, 59));
      const r = await this.headcount.takeSnapshot(null, last);
      this.logger.log(`Snapshot de headcount ${r.period}: ${r.headcount}`);
    } catch (e) {
      this.logger.error(`Falha no snapshot mensal: ${e instanceof Error ? e.message : 'erro'}`);
    }
  }
}
