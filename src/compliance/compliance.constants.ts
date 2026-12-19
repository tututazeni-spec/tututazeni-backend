// src/compliance/compliance.constants.ts
// Constantes partilhadas do módulo 17 — Conformidade, Auditoria e Governação
// (docs/modulo-17-conformidade-auditoria-governacao.md).
//
// RBAC: o projecto autoriza por papel (@Roles) e o enum `Role` é fixo — não existem
// «DPO», «Responsável de Conformidade» nem «Gestor de RH» como papéis próprios, e
// `PermissionSubject` não tem COMPLIANCE. As permissões `compliance.*` do documento
// mapeiam-se por isso para conjuntos de papéis (como o Recrutamento fez), e o frontend
// espelha-os em components/compliance/constants.ts:
//
//   Administrador da empresa / DPO → ADMIN
//   Gestor de RH                   → RH
//   Auditor (interno/externo)      → AUDITOR (acesso temporário via User.accessExpiresAt)
//   Colaborador                    → autenticado (ver/aceitar políticas, consentimentos, reportar)
import { Role } from '../auth/enums/role.enum';

/** compliance.view — ver o módulo (painel e abas de leitura). */
export const COMPLIANCE_READ_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.AUDITOR,
];

/** compliance.manage / compliance.publish_policy / compliance.retention.manage. */
export const COMPLIANCE_MANAGE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];

/** compliance.privacy / compliance.incident.manage — o DPO decide; RH só lê. */
export const COMPLIANCE_DPO_ROLES: readonly Role[] = [Role.ADMIN];

/** compliance.audit.read / compliance.audit.export (espelha AUDIT_GLOBAL_ROLES). */
export const COMPLIANCE_AUDIT_ROLES: readonly Role[] = [Role.ADMIN, Role.AUDITOR];

/** Documentação executável: permissão do documento → papéis que a têm. */
export const COMPLIANCE_PERMISSIONS: Readonly<Record<string, readonly Role[]>> = {
  'compliance.view': COMPLIANCE_READ_ROLES,
  'compliance.manage': COMPLIANCE_MANAGE_ROLES,
  'compliance.publish_policy': COMPLIANCE_MANAGE_ROLES,
  'compliance.privacy': COMPLIANCE_DPO_ROLES,
  'compliance.audit.read': COMPLIANCE_AUDIT_ROLES,
  'compliance.audit.export': COMPLIANCE_AUDIT_ROLES,
  'compliance.incident.manage': COMPLIANCE_DPO_ROLES,
  'compliance.retention.manage': COMPLIANCE_MANAGE_ROLES,
};

/**
 * Nomes de entidade gravados em AuditLog.entity. Todos começam por «Compliance» para o
 * resolvedor de módulos (`audit-modules.ts`) os agrupar em «Compliance».
 */
export const COMPLIANCE_AUDIT = {
  SETTINGS: 'ComplianceSettings',
  OBLIGATION: 'ComplianceObligation',
  OBLIGATION_EVIDENCE: 'ComplianceObligationEvidence',
  POLICY: 'CompliancePolicy',
  POLICY_VERSION: 'CompliancePolicyVersion',
  POLICY_ACCEPTANCE: 'CompliancePolicyAcceptance',
  LAW_ITEM: 'ComplianceLawItem',
  PRIVACY_ACTIVITY: 'CompliancePrivacyActivity',
  CONSENT_PURPOSE: 'ComplianceConsentPurpose',
  CONSENT: 'ComplianceConsent',
  RISK: 'ComplianceRisk',
  RETENTION_RULE: 'ComplianceRetentionRule',
  RETENTION_RUN: 'ComplianceRetentionRun',
  LEGAL_HOLD: 'ComplianceLegalHold',
  INCIDENT_ASSESSMENT: 'ComplianceIncidentAssessment',
  AUDITOR_ACCESS: 'ComplianceAuditorAccess',
} as const;

/** Tipos de origem de um risco criado a partir de outro registo. */
export const RISK_SOURCE = {
  FINDING: 'INTERNAL_AUDIT_FINDING',
  INCIDENT: 'SECURITY_INCIDENT',
  OBLIGATION: 'OBLIGATION',
} as const;

/** Matriz 5×5 (documento 17.8): pontuação = probabilidade × impacto. */
export const RISK_MATRIX_SIZE = 5;
