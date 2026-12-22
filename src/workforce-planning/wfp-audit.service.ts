// src/workforce-planning/wfp-audit.service.ts
// Invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256; não existe `WfpAuditLog`).
// `meta` leva só ids e campos alterados — nunca nomes de colaboradores, sucessores ou conteúdo de
// cenários restritos.
import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/services/audit.service';

@Injectable()
export class WfpAuditService {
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
