// src/health-safety/hs-audit.service.ts
// Invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256; não existe `HsAuditLog`).
// Dados de saúde: regista leitura e escrita; `meta` leva só ids e campos alterados, NUNCA conteúdo
// clínico, diagnósticos nem notas.
import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/services/audit.service';

@Injectable()
export class HsAuditService {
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
