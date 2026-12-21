// src/workforce-planning/wfp-approval.service.ts
// Histórico de decisões (submeter/validar/aprovar/devolver) partilhado por planos, orçamentos,
// necessidades e cenários. Só regista; a máquina de estados está em wfp-workflow.ts.
import { Injectable } from '@nestjs/common';
import { WfpApprovalDecision, WfpApprovalEntity } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { WorkflowAction } from './wfp-workflow';

const DECISION_OF: Record<WorkflowAction, WfpApprovalDecision> = {
  SUBMIT: 'SUBMITTED',
  VALIDATE: 'VALIDATED',
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  RETURN: 'RETURNED',
  ACTIVATE: 'APPROVED',
  ARCHIVE: 'RETURNED',
};

@Injectable()
export class WfpApprovalService {
  constructor(private readonly prisma: PrismaService) {}

  record(
    tenantId: string,
    entityType: WfpApprovalEntity,
    entityId: string,
    action: WorkflowAction,
    userId: number,
    role: string | null,
    comment?: string,
  ) {
    return this.prisma.wfpApproval.create({
      data: {
        tenantId,
        entityType,
        entityId,
        decision: DECISION_OF[action],
        role,
        userId,
        comment: comment ? `[${action}] ${comment}` : `[${action}]`,
      },
    });
  }

  history(tenantId: string, entityType: WfpApprovalEntity, entityId: string) {
    return this.prisma.wfpApproval.findMany({
      where: { tenantId, entityType, entityId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
