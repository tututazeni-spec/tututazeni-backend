// src/uploads/uploads-cleanup.service.ts
// Remove ficheiros carregados que nunca foram associados a um registo (o utilizador desistiu ou o
// pedido seguinte falhou). Só apaga ficheiros NÃO reclamados e mais antigos que a carência; um
// ficheiro reclamado (prova, documento gerado) nunca é tocado aqui.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { UPLOAD_AUDIT } from './uploads.service';

/** Carência antes de apagar: dá tempo a quem está a preencher um formulário longo. */
export const ORPHAN_GRACE_HOURS = 24;
const BATCH = 500;

@Injectable()
export class UploadsCleanupService {
  private readonly logger = new Logger(UploadsCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Todos os dias às 04:30. */
  @Cron('30 4 * * *')
  async daily(): Promise<void> {
    try {
      await this.purgeOrphans();
    } catch (e) {
      this.logger.error({
        action: 'UPLOADS_PURGE_ORPHANS',
        err: { message: e instanceof Error ? e.message : 'erro desconhecido' },
        msg: 'Falha ao limpar ficheiros não associados',
      });
    }
  }

  /** Apaga em lotes e devolve quantos removeu. `actorId` regista a execução manual na auditoria. */
  async purgeOrphans(now = new Date(), actorId?: number): Promise<number> {
    const before = new Date(now.getTime() - ORPHAN_GRACE_HOURS * 3_600_000);
    let removed = 0;
    for (;;) {
      const rows = await this.prisma.storedFile.findMany({
        where: { claimedAt: null, createdAt: { lt: before } },
        select: { id: true },
        take: BATCH,
      });
      if (rows.length === 0) break;
      // `claimedAt: null` repetido: se alguém reclamar entre a leitura e o apagar, o ficheiro fica.
      const res = await this.prisma.storedFile.deleteMany({
        where: { id: { in: rows.map(r => r.id) }, claimedAt: null },
      });
      removed += res.count;
      if (rows.length < BATCH) break;
    }
    if (removed > 0 && actorId) {
      await this.audit.logEntity(actorId, 'DELETE', UPLOAD_AUDIT, 'orphans', { removed });
    }
    return removed;
  }
}
