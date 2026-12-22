// src/workforce-planning/wfp-workflow.spec.ts
import { BadRequestException } from '@nestjs/common';
import { ACTION_AUTHORITY, isEditable, nextStatus } from './wfp-workflow';

describe('nextStatus — planos', () => {
  it('rascunho → revisão → aprovado → vigente → arquivado', () => {
    expect(nextStatus('PLAN', 'DRAFT', 'SUBMIT')).toBe('IN_REVIEW');
    expect(nextStatus('PLAN', 'IN_REVIEW', 'APPROVE')).toBe('APPROVED');
    expect(nextStatus('PLAN', 'APPROVED', 'ACTIVATE')).toBe('ACTIVE');
    expect(nextStatus('PLAN', 'ACTIVE', 'ARCHIVE')).toBe('ARCHIVED');
  });

  it('planos não têm passo de validação', () => {
    expect(() => nextStatus('PLAN', 'IN_REVIEW', 'VALIDATE')).toThrow(BadRequestException);
  });

  it('devolver reabre o rascunho e rejeitar permite voltar a submeter', () => {
    expect(nextStatus('PLAN', 'IN_REVIEW', 'RETURN')).toBe('DRAFT');
    expect(nextStatus('PLAN', 'IN_REVIEW', 'REJECT')).toBe('REJECTED');
    expect(nextStatus('PLAN', 'REJECTED', 'SUBMIT')).toBe('IN_REVIEW');
  });

  it('não salta etapas', () => {
    expect(() => nextStatus('PLAN', 'DRAFT', 'APPROVE')).toThrow(BadRequestException);
    expect(() => nextStatus('PLAN', 'DRAFT', 'ACTIVATE')).toThrow(BadRequestException);
    expect(() => nextStatus('PLAN', 'ACTIVE', 'SUBMIT')).toThrow(BadRequestException);
    expect(() => nextStatus('PLAN', 'ARCHIVED', 'ARCHIVE')).toThrow(BadRequestException);
  });
});

describe('nextStatus — orçamentos', () => {
  it('exige validação (Finanças) antes da aprovação (Direção)', () => {
    expect(nextStatus('BUDGET', 'IN_REVIEW', 'VALIDATE')).toBe('VALIDATED');
    expect(nextStatus('BUDGET', 'VALIDATED', 'APPROVE')).toBe('APPROVED');
    expect(() => nextStatus('BUDGET', 'IN_REVIEW', 'APPROVE')).toThrow(BadRequestException);
  });

  it('pode rejeitar ou devolver depois de validado', () => {
    expect(nextStatus('BUDGET', 'VALIDATED', 'REJECT')).toBe('REJECTED');
    expect(nextStatus('BUDGET', 'VALIDATED', 'RETURN')).toBe('DRAFT');
  });
});

describe('autoridade e edição', () => {
  it('direção aprova e rejeita; RH submete, valida, ativa', () => {
    expect(ACTION_AUTHORITY.APPROVE).toBe('APPROVE');
    expect(ACTION_AUTHORITY.REJECT).toBe('APPROVE');
    expect(ACTION_AUTHORITY.SUBMIT).toBe('MANAGE');
    expect(ACTION_AUTHORITY.VALIDATE).toBe('MANAGE');
    expect(ACTION_AUTHORITY.ACTIVATE).toBe('MANAGE');
  });

  it('só rascunhos e rejeitados são editáveis', () => {
    expect(isEditable('DRAFT')).toBe(true);
    expect(isEditable('REJECTED')).toBe(true);
    for (const s of ['IN_REVIEW', 'VALIDATED', 'APPROVED', 'ACTIVE', 'ARCHIVED'] as const) {
      expect(isEditable(s)).toBe(false);
    }
  });
});
