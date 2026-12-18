// src/recruitment/recruitment.constants.ts
// Constantes partilhadas do módulo Recrutamento (docs/recrutamento.md).
//
// Perfis: o enum `Role` é fixo (ver src/auth/enums/role.enum.ts) e NÃO existem papéis
// «Recrutador», «Aprovador» ou «Entrevistador». Os perfis do spec mapeiam-se assim:
//   Admin / RH           → ADMIN, RH        (gestão total, incluindo definições e analytics)
//   Recrutador           → RH               (o recrutador responsável é dado, não papel)
//   Gestor requisitante  → GESTOR, LIDER    (+ DIRECTOR)
//   Aprovador            → quem estiver na cadeia de aprovação (dado por requisição/proposta)
//   Entrevistador        → quem estiver nos participantes da entrevista (dado)
//   Candidato externo    → sem User: acede por link com token (portal, fase 4)
import { Role } from '../auth/enums/role.enum';

/** Gestão total do módulo: definições, vagas, candidatos, propostas, analytics globais. */
export const RECRUITMENT_ADMIN_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];

/** Podem criar requisições, ver as suas vagas e entrevistar/avaliar candidatos. */
export const RECRUITMENT_MANAGER_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.GESTOR,
  Role.LIDER,
  Role.DIRECTOR,
];

/** Só leitura (auditoria/conformidade). */
export const RECRUITMENT_READ_ROLES: readonly Role[] = [...RECRUITMENT_MANAGER_ROLES, Role.AUDITOR];

/**
 * Quem pode decidir cada passo da cadeia de aprovação. O passo só pode ser decidido pelo
 * `approverId` atribuído OU por ADMIN/RH — o serviço confirma sempre o ownership (regra 14).
 */
export const APPROVAL_STEP_ROLES: Readonly<Record<string, readonly Role[]>> = {
  MANAGER: [Role.ADMIN, Role.RH, Role.GESTOR, Role.LIDER],
  HR: [Role.ADMIN, Role.RH],
  FINANCE: [Role.ADMIN, Role.RH, Role.DIRECTOR],
  DIRECTION: [Role.ADMIN, Role.DIRECTOR],
};

/** Cadeia por omissão (spec 2.1): gestor → RH → finanças → direção. */
export const DEFAULT_REQUISITION_CHAIN = ['MANAGER', 'HR', 'FINANCE', 'DIRECTION'] as const;

/** Cadeia por omissão das propostas (spec 2.10): RH → finanças → direção. */
export const DEFAULT_OFFER_CHAIN = ['HR', 'FINANCE', 'DIRECTION'] as const;

/**
 * Nomes de entidade usados em AuditLog.entity. Todos começam por «Recruitment» para o
 * resolvedor de módulos (`audit-modules.ts`) os agrupar em «Recruitment».
 */
export const RECRUITMENT_AUDIT = {
  settings: 'RecruitmentSettings',
  requisition: 'RecruitmentRequisition',
  vacancy: 'RecruitmentVacancy',
  candidate: 'RecruitmentCandidate',
  application: 'RecruitmentApplication',
  interview: 'RecruitmentInterview',
  assessment: 'RecruitmentAssessment',
  talentPool: 'RecruitmentTalentPool',
  offer: 'RecruitmentOffer',
  referenceCheck: 'RecruitmentReferenceCheck',
  consent: 'RecruitmentConsent',
  cvScreening: 'RecruitmentCvScreening',
} as const;

/** Retenção por omissão de dados de candidatos sem consentimento renovado (2 anos). */
export const DEFAULT_RETENTION_DAYS = 730;

/** Pipeline por omissão de cada vaga (spec 1.3). As etapas são editáveis por vaga. */
export const DEFAULT_PIPELINE: ReadonlyArray<{
  key: string;
  name: string;
  kind: 'NEW' | 'SCREENING' | 'HR_INTERVIEW' | 'TEST' | 'MANAGER_INTERVIEW' | 'OFFER' | 'HIRED';
}> = [
  { key: 'new', name: 'Nova', kind: 'NEW' },
  { key: 'screening', name: 'Triagem', kind: 'SCREENING' },
  { key: 'hr-interview', name: 'Entrevista RH', kind: 'HR_INTERVIEW' },
  { key: 'test', name: 'Teste', kind: 'TEST' },
  { key: 'manager-interview', name: 'Entrevista Gestor', kind: 'MANAGER_INTERVIEW' },
  { key: 'offer', name: 'Proposta', kind: 'OFFER' },
  { key: 'hired', name: 'Contratado', kind: 'HIRED' },
];
