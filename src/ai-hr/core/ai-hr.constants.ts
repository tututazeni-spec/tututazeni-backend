// src/ai-hr/core/ai-hr.constants.ts
// Módulo 16 — IA aplicada ao RH (docs/ia-aplicada-rh.md). Camada comum (AI Core).
//
// RBAC: o enum `Role` é fixo (sem «Analista de RH», «Recrutador», etc.), por isso as permissões
// do documento mapeiam-se para conjuntos de papéis, como no módulo 17.
//   Admin / RH (gestor de IA) → ADMIN, RH      Auditor → AUDITOR (só leitura)
//   Chefias → GESTOR, LIDER, DIRECTOR          Colaborador → qualquer autenticado
import { AiDataClass, AiFeature } from '@prisma/client';
import { Role, AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';

/** Governação: activar funcionalidades, fornecedores, prompts, quotas, interruptor. */
export const AI_ADMIN_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];
/** Leitura de registos, relatórios de enviesamento e configuração. */
export const AI_AUDIT_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.AUDITOR];
/** Quem pode usar a IA (a IA herda as permissões de quem a usa). */
export const AI_USER_ROLES: readonly Role[] = AUTHENTICATED_ROLES;
/** Chefias: sugestões sobre a sua equipa. */
export const AI_LEADER_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.GESTOR,
  Role.LIDER,
];

/** Entidades de auditoria (cadeia SHA-256 comum — regra 12). */
export const AI_AUDIT = {
  SETTINGS: 'AiSettings',
  FEATURE: 'AiFeatureConfig',
  PROVIDER: 'AiProviderConfig',
  PROMPT: 'AiPrompt',
  SUGGESTION: 'AiSuggestion',
  CONSENT: 'AiConsentNotice',
  KILL_SWITCH: 'AiKillSwitch',
  CAREER: 'AiCareerRecommendation',
  LEARNING: 'AiLearningRecommendation',
  SKILLS: 'AiSkillsIntelligence',
  DOCUMENTS: 'AiDocumentExtraction',
  RECRUITMENT: 'AiRecruitment',
  TALENT: 'AiTalentIntelligence',
} as const;

/** Ordem crescente de sensibilidade; um fornecedor/funcionalidade aceita até ao seu máximo. */
export const DATA_CLASS_RANK: Readonly<Record<AiDataClass, number>> = {
  PUBLIC: 0,
  AGGREGATED: 1,
  PSEUDONYMIZED: 2,
  PERSONAL: 3,
  SENSITIVE: 4,
};

/** SENSITIVE nunca sai para fornecedores externos, qualquer que seja a configuração (1.3.3). */
export const NEVER_EXTERNAL: AiDataClass = AiDataClass.SENSITIVE;

/**
 * Categorias de dados que nunca saem (clínicos, denúncias, disciplinar individual, filiação
 * sindical individual, credenciais, documentos de identificação completos).
 */
export const FORBIDDEN_CATEGORIES: readonly string[] = [
  'clinical',
  'whistleblowing',
  'disciplinary_individual',
  'union_membership',
  'credentials',
  'identity_document_full',
];

/** Atributos protegidos: nunca entram como critério de classificação/ordenação de pessoas (1.4). */
export const PROTECTED_ATTRIBUTES: readonly string[] = [
  'gender',
  'sex',
  'age',
  'birthDate',
  'ethnicity',
  'religion',
  'maritalStatus',
  'health',
  'disability',
  'unionMembership',
  'sexualOrientation',
  'nationality',
  'birthplace',
  'photo',
  'avatarUrl',
  'fullName',
  'name',
  'address',
];

/** Fornecedores e limites por omissão. */
/**
 * Funcionalidades activas por defeito num tenant sem configuração. Excepção deliberada ao opt-in
 * geral (1.4), decidida pelo cliente: 16.9 Documentos e Recrutamento já arrancam activas —
 * continuam sob o interruptor de emergência e o administrador pode desligá-las. As restantes
 * começam desactivadas.
 */
export const DEFAULT_ENABLED_FEATURES: ReadonlySet<AiFeature> = new Set([
  AiFeature.DOCUMENTS,
  AiFeature.RECRUITMENT,
]);

export const AI_DEFAULTS = {
  providerTimeoutMs: 30_000,
  maxRetries: 2,
  retryBaseMs: 300,
  breakerThreshold: 5,
  breakerCooldownMs: 60_000,
  cacheTtlMs: 5 * 60_000,
  cacheMaxEntries: 500,
  suggestionTtlDays: 30,
} as const;
