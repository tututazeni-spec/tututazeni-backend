// src/administration/data-transfer/adm-transfer-purge.cron.ts
// Limpeza diária dos dados temporários de importação/exportação (§20.10, ligação à Retenção):
// linhas validadas e relatórios de erro passam a nulos depois de `expiresAt` (30 dias).
// O registo do trabalho (quem, quando, contagens) mantém-se para auditoria.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AdmDataTransferService } from './adm-data-transfer.service';

@Injectable()
export class AdmTransferPurgeCron {
  private readonly logger = new Logger(AdmTransferPurgeCron.name);

  constructor(private readonly transfer: AdmDataTransferService) {}

  @Cron('30 3 * * *')
  async daily(): Promise<number> {
    try {
      const n = await this.transfer.purgeExpired();
      if (n > 0) this.logger.log(`Dados temporários de ${n} importação(ões) expirada(s) limpos`);
      return n;
    } catch (e) {
      this.logger.error(
        `Falha na limpeza de importações: ${e instanceof Error ? e.message : 'erro'}`,
      );
      return 0;
    }
  }
}
