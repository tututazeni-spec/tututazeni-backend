// src/integrations/int-audit.service.ts
// Invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256). `meta` leva ids e
// contagens — nunca segredos, IBAN completo nem conteúdo de ficheiros (§10).
import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/services/audit.service';

@Injectable()
export class IntAuditService {
  constructor(private readonly audit: AuditService) {}

  log(
    userId: number,
    action: string,
    entity: string,
    entityId: string,
    meta: object = {},
  ): Promise<void> {
    return this.audit.logEntity(userId, action, entity, entityId, meta);
  }
}
