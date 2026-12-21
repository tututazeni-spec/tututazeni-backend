// src/workforce-planning/wfp-workflow.ts
// Máquina de estados partilhada por versões de plano, orçamentos, necessidades e cenários
// (documento 1.3: rascunho → revisão → [validação] → aprovado → vigente → arquivado). Pura.
import { BadRequestException } from '@nestjs/common';

export type WorkflowKind = 'PLAN' | 'BUDGET';
export type WorkflowAction =
  'SUBMIT' | 'VALIDATE' | 'APPROVE' | 'REJECT' | 'RETURN' | 'ACTIVATE' | 'ARCHIVE';
export type WorkflowStatus =
  'DRAFT' | 'IN_REVIEW' | 'VALIDATED' | 'APPROVED' | 'ACTIVE' | 'ARCHIVED' | 'REJECTED';

/** Quem pode executar cada ação: 'MANAGE' (ADMIN/RH) ou 'APPROVE' (DIRECTOR/ADMIN). */
export const ACTION_AUTHORITY: Record<WorkflowAction, 'MANAGE' | 'APPROVE'> = {
  SUBMIT: 'MANAGE',
  VALIDATE: 'MANAGE',
  APPROVE: 'APPROVE',
  REJECT: 'APPROVE',
  RETURN: 'MANAGE',
  ACTIVATE: 'MANAGE',
  ARCHIVE: 'MANAGE',
};

export function nextStatus(
  kind: WorkflowKind,
  current: WorkflowStatus,
  action: WorkflowAction,
): WorkflowStatus {
  const approveFrom: WorkflowStatus = kind === 'BUDGET' ? 'VALIDATED' : 'IN_REVIEW';
  const fail = (): never => {
    throw new BadRequestException(`A ação «${action}» não é possível no estado «${current}».`);
  };
  switch (action) {
    case 'SUBMIT':
      return current === 'DRAFT' || current === 'REJECTED' ? 'IN_REVIEW' : fail();
    case 'VALIDATE':
      return kind === 'BUDGET' && current === 'IN_REVIEW' ? 'VALIDATED' : fail();
    case 'APPROVE':
      return current === approveFrom ? 'APPROVED' : fail();
    case 'REJECT':
      return current === 'IN_REVIEW' || current === 'VALIDATED' ? 'REJECTED' : fail();
    case 'RETURN':
      return current === 'IN_REVIEW' || current === 'VALIDATED' ? 'DRAFT' : fail();
    case 'ACTIVATE':
      return current === 'APPROVED' ? 'ACTIVE' : fail();
    case 'ARCHIVE':
      return current !== 'ARCHIVED' ? 'ARCHIVED' : fail();
  }
}

/** Só rascunhos (e devolvidos) são editáveis; versões fechadas são imutáveis. */
export function isEditable(status: WorkflowStatus): boolean {
  return status === 'DRAFT' || status === 'REJECTED';
}
