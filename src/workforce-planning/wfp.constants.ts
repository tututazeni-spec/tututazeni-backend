// src/workforce-planning/wfp.constants.ts
// Módulo 12 — Planeamento Estratégico da Força de Trabalho (docs/planeamento-forca-de-trabalho.md).
// RBAC: o enum `Role` é fixo e NÃO se criam papéis novos (regra do repositório). Mapeamento dos
// perfis do documento (1.1):
//   Admin / RH / «Planeador de RH» → ADMIN, RH (gestão e planeamento)
//   Gestor / chefia                → GESTOR, LIDER (propõem e veem a sua área)
//   Finanças                       → passo de validação executado por ADMIN/RH (não há role Finanças)
//   Direção                        → DIRECTOR (aprova planos, orçamentos e cenários)
//   Auditor                        → AUDITOR (leitura; nunca conteúdo de cenários restritos)
//   Colaborador                    → sem acesso
import { Role } from '../auth/enums/role.enum';

export const WFP_MANAGE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];
/** Ver o módulo (chefias só veem a sua área, ver WfpAccessService). */
export const WFP_READ_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.AUDITOR,
  Role.GESTOR,
  Role.LIDER,
];
/** Propor necessidades e requisitos de competências da sua área. */
export const WFP_PROPOSE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.GESTOR, Role.LIDER];
/** Aprovar (direção). ADMIN mantém-se como contingência. */
export const WFP_APPROVE_ROLES: readonly Role[] = [Role.DIRECTOR, Role.ADMIN];
/** Conteúdo sensível (sucessão): sem chefias de linha fora da sua área. */
export const WFP_SENSITIVE_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.AUDITOR,
  Role.GESTOR,
  Role.LIDER,
];
/** Cenários: só RH/direção (acesso por cenário via lista explícita). */
export const WFP_SCENARIO_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR];

/** Nomes de entidade gravados em AuditLog.entity (prefixo «Wfp» → módulo «Workforce Planning»). */
export const WFP_AUDIT = {
  SETTINGS: 'WfpSettings',
  PLAN: 'WfpPlan',
  PLAN_VERSION: 'WfpPlanVersion',
  POSITION_PLAN: 'WfpPositionPlan',
  MOVEMENT: 'WfpHeadcountMovement',
  SNAPSHOT: 'WfpHeadcountSnapshot',
  EXCEPTION: 'WfpHeadcountException',
  NEED: 'WfpHiringNeed',
  SKILL_REQUIREMENT: 'WfpSkillRequirement',
  GAP_ANALYSIS: 'WfpSkillGapAnalysis',
  GAP_ITEM: 'WfpSkillGapItem',
  BUDGET: 'WfpHrBudget',
  ASSUMPTION: 'WfpCostAssumption',
  SUCCESSION_READ: 'WfpSuccessionRead',
  CONTINGENCY: 'WfpContingencyPlan',
  SCENARIO: 'WfpScenario',
  SCENARIO_READ: 'WfpScenarioRead',
  METRIC: 'WfpProductivityMetric',
  METRIC_POINT: 'WfpProductivityPoint',
  EXPORT: 'WfpExport',
} as const;

/** Categorias de rubrica de custo (rótulos PT na UI). */
export const BUDGET_CATEGORIES = [
  'BASE_SALARY',
  'ALLOWANCES',
  'OVERTIME',
  'BONUS',
  'SOCIAL_CHARGES',
  'BENEFITS',
  'TRAINING',
  'RECRUITMENT',
  'HEALTH_SAFETY',
  'SEVERANCE',
  'OTHER',
] as const;

/** Chaves de pressupostos de cenário aceites (validação no DTO/serviço). */
export const SCENARIO_ASSUMPTION_KEYS = [
  'VOLUME_GROWTH_PCT',
  'TURNOVER_PCT',
  'HIRING_FREEZE',
  'EXTRA_HEADCOUNT',
  'REDUCTION_HEADCOUNT',
  'SALARY_ADJUST_PCT',
  'INFLATION_PCT',
  'FX_RATE',
  'AUTOMATION_SAVING_PCT',
  'RAMP_MONTHS',
] as const;
export type ScenarioAssumptionKey = (typeof SCENARIO_ASSUMPTION_KEYS)[number];

/** Custos de pessoal são confidenciais: chefias de linha não veem orçamentos. */
export const WFP_BUDGET_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];
