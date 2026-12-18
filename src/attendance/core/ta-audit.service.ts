// src/attendance/core/ta-audit.service.ts
// Invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256; o `AttendanceAuditLog`
// do spec não existe de propósito). Os ids do módulo são cuid (String) e AuditLog.entityId é Int?,
// por isso usa-se `logEntity`, que guarda o id em metadata.
import { Injectable } from '@nestjs/common';
import { AuditService } from '../../common/services/audit.service';

@Injectable()
export class TaAuditService {
  constructor(private readonly audit: AuditService) {}

  /** Regista uma acção sensível (correcção de ponto, aprovação, saldo, fecho…) com antes/depois. */
  async log(
    userId: number,
    action: string,
    entity: string,
    entityId: string,
    meta: object = {},
  ): Promise<void> {
    await this.audit.logEntity(userId, action, entity, entityId, meta);
  }
}
