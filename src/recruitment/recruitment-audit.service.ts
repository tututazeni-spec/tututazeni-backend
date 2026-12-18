// src/recruitment/recruitment-audit.service.ts
// Fino invólucro sobre o AuditService comum (regra 12: uma só cadeia SHA-256; o
// `RecruitmentAuditLog` do spec não existe de propósito). Os ids do módulo são cuid
// (String) e AuditLog.entityId é Int?, por isso usa-se `logEntity`, que guarda o id em metadata.
import { Injectable } from '@nestjs/common';
import { AuditService } from '../common/services/audit.service';

@Injectable()
export class RecruitmentAuditService {
  constructor(private readonly audit: AuditService) {}

  /**
   * Regista uma acção sensível (estado, pontuação, proposta, dados pessoais…).
   * `meta` leva o antes/depois quando relevante — nunca dados pessoais em claro
   * (BI, cadastro criminal): usar apenas ids e campos alterados.
   */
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
