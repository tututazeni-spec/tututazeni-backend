// src/administration/adm-audit.service.ts
// Invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256). Todas as escritas do
// módulo 20 passam por aqui. `meta` leva ids e campos alterados (antes/depois) — nunca valores
// de campos personalizados sensíveis nem conteúdo de importações.
import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/services/audit.service';

@Injectable()
export class AdmAuditService {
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
