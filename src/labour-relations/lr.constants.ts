// src/labour-relations/lr.constants.ts
// Módulo 11 — Relações Laborais e Gestão Disciplinar (docs/relacoes-laborais-disciplinar.md).
// RBAC: o enum `Role` é fixo e NÃO se criam papéis novos. Instrutor, decisor, jurídico, gestor de
// canal e mediador são papéis DENTRO de cada caso (LrCaseAccess), nunca roles do sistema.
//
//   Admin / RH → configuração e gestão   ·   Direção / Auditor → leitura
//   Colaborador/chefias → só o que lhes diz respeito (por caso)
import { Role } from '../auth/enums/role.enum';

/** Ver o módulo (painel e abas de leitura). O conteúdo de cada caso continua a exigir acesso por caso. */
export const LR_READ_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];

/** Configurar e gerir (catálogos, definições, conceder acesso a casos). */
export const LR_MANAGE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];

/** Nomes de entidade gravados em AuditLog.entity (prefixo «Lr» para o resolvedor de módulos). */
export const LR_AUDIT = {
  SETTINGS: 'LrSettings',
  INFRACTION_TYPE: 'LrInfractionType',
  SANCTION_TYPE: 'LrSanctionType',
  CASE_ACCESS: 'LrCaseAccess',
  CASE_READ: 'LrCaseRead',
  OCCURRENCE: 'LrOccurrence',
  OCCURRENCE_TYPE: 'LrOccurrenceType',
  DISCIPLINARY: 'LrDisciplinaryCase',
  DOCUMENT_TEMPLATE: 'LrDocumentTemplate',
} as const;
