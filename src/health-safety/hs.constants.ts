// src/health-safety/hs.constants.ts
// Módulo 10 — Saúde, Segurança e Bem-estar (docs/saude-seguranca-bem-estar.md).
// RBAC: o enum `Role` é fixo e NÃO se criam papéis novos. Médico, técnico de SST e membro da
// comissão são FUNÇÕES do módulo (HsStaff), nunca roles do sistema.
//
//   Admin / RH → configuração e gestão (SEM dados clínicos)
//   Médico (HsStaff) → único perfil com acesso aos dados clínicos
//   Técnico de SST (HsStaff) → riscos, inspeções, acidentes, EPI, formação, indicadores
//   Gestor/Líder → a sua equipa (aptidão genérica)   ·   Colaborador → só o que lhe diz respeito
import { Role } from '../auth/enums/role.enum';

/** Gestão administrativa (configuração, catálogos, atribuições). */
export const HS_MANAGE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];

/** Leitura transversal (indicadores, conformidade). */
export const HS_READ_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];

/** Chefias: veem a sua equipa. */
export const HS_MANAGER_ROLES: readonly Role[] = [Role.GESTOR, Role.LIDER];

/** Nomes de entidade gravados em AuditLog.entity (prefixo «Hs» para o resolvedor de módulos). */
export const HS_AUDIT = {
  SETTINGS: 'HsSettings',
  STAFF: 'HsStaff',
  PROVIDER: 'HsProvider',
  NOTIFIABLE_ENTITY: 'HsNotifiableEntity',
  OCCUPATIONAL_RECORD: 'HsOccupationalRecord',
  FITNESS_CERTIFICATE: 'HsFitnessCertificate',
  CLINICAL_CONSULTATION: 'HsClinicalConsultation',
  EXAM_TYPE: 'HsExamType',
  EXAM_SCHEDULE: 'HsExamSchedule',
  EXAM_RESULT: 'HsExamResult',
  POLICY: 'HsSafetyPolicy',
  POLICY_ACK: 'HsPolicyAcknowledgement',
  MEETING: 'HsSafetyMeeting',
  EMERGENCY_EQUIPMENT: 'HsEmergencyEquipment',
  INSPECTION: 'HsInspection',
  INCIDENT: 'HsIncident',
  INVESTIGATION: 'HsInvestigation',
  CORRECTIVE_ACTION: 'HsCorrectiveAction',
  INCIDENT_NOTIFICATION: 'HsIncidentNotification',
  RISK: 'HsRiskAssessment',
  HAZARD: 'HsHazard',
  RISK_MEASURE: 'HsRiskControlMeasure',
  PPE_TYPE: 'HsPpeType',
  PPE_STOCK: 'HsPpeStock',
  PPE_ASSIGNMENT: 'HsPpeAssignment',
  PPE_INSPECTION: 'HsPpeInspection',
  TRAINING_REQUIREMENT: 'HsTrainingRequirement',
  EXTERNAL_TRAINING: 'HsExternalTraining',
  WELLBEING_PROGRAM: 'HsWellbeingProgram',
  WELLBEING_SURVEY: 'HsWellbeingSurvey',
  SUPPORT_REQUEST: 'HsSupportRequest',
  KPI_SNAPSHOT: 'HsKpiSnapshot',
} as const;

/** Finalidades de upload (src/uploads/uploads.dto.ts) e tipo de dono ao reclamar o ficheiro. */
export const HS_UPLOAD = {
  CLINICAL: 'HS_CLINICAL_ATTACHMENT',
  EVIDENCE: 'HS_EVIDENCE',
  POLICY: 'HS_POLICY_ATTACHMENT',
} as const;

/** Código de finalidade de consentimento para dados de saúde (módulo 17.5). */
export const HS_CONSENT_PURPOSE = 'HEALTH_DATA';

/** Eventos de Automação emitidos por este módulo (src/automation/automation.dto.ts). */
export const HS_EVENTS = {
  EXAM_EXPIRING: 'hs.exam_expiring',
  PPE_EXPIRING: 'hs.ppe_expiring',
  PPE_LOW_STOCK: 'hs.ppe_low_stock',
  TRAINING_EXPIRING: 'hs.training_expiring',
  ACTION_OVERDUE: 'hs.action_overdue',
  INCIDENT_DEADLINE: 'hs.incident_deadline',
  KPI_BREACH: 'hs.kpi_breach',
} as const;
