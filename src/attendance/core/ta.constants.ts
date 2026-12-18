// src/attendance/core/ta.constants.ts
// Constantes do módulo Time & Attendance (docs/assiduidade-horarios.md).
//
// Perfis (o enum Role é fixo; não há papéis novos):
//   Admin / RH          → ADMIN, RH         (configuração, correcções, aprovações, fecho)
//   Gestor / chefia     → GESTOR, LIDER, DIRECTOR (equipa — o âmbito vem de leave-scope.helper)
//   Colaborador         → COLABORADOR       (próprio ponto, horário, saldo, pedidos)
//   Payroll / Finanças  → sem papel dedicado: ADMIN/RH exportam dados fechados
//   Auditor             → AUDITOR           (só leitura)
import { Role } from '../../auth/enums/role.enum';

export const TA_BASE = 'time-attendance';

/** Gestão total: configuração, correcções, fecho de período, ajustes de saldo. */
export const TA_ADMIN_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];

/** Chefia: vê e decide sobre a sua equipa (o âmbito é aplicado no serviço). */
export const TA_MANAGER_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.GESTOR,
  Role.LIDER,
  Role.DIRECTOR,
];

/** Só leitura (auditoria/conformidade) acrescentada à chefia. */
export const TA_READ_ROLES: readonly Role[] = [...TA_MANAGER_ROLES, Role.AUDITOR];

/** Qualquer utilizador autenticado (acções sobre si próprio). */
export const TA_SELF_ROLES: readonly Role[] = [...TA_READ_ROLES, Role.COLABORADOR, Role.INSTRUCTOR];

/**
 * Nomes de entidade gravados em AuditLog.entity. Começam por «Attendance» para o
 * resolvedor de módulos (`audit-modules.ts`) os agrupar em «Attendance».
 */
export const TA_AUDIT = {
  settings: 'AttendanceSettings',
  holiday: 'AttendanceHoliday',
  schedule: 'AttendanceSchedule',
  assignment: 'AttendanceScheduleAssignment',
  device: 'AttendanceClockDevice',
  entry: 'AttendanceTimeEntry',
  correction: 'AttendanceCorrection',
  day: 'AttendanceDay',
  justification: 'AttendanceJustificationRequest',
  justificationType: 'AttendanceJustificationType',
  periodClose: 'AttendancePeriodClose',
  shiftTemplate: 'AttendanceShiftTemplate',
  shiftRotation: 'AttendanceShiftRotation',
  shift: 'AttendanceShift',
  shiftSwap: 'AttendanceShiftSwap',
  overtime: 'AttendanceOvertime',
  timeBank: 'AttendanceTimeBank',
  compensation: 'AttendanceTimeBankCompensation',
  coverageRule: 'AttendanceCoverageRule',
  roster: 'AttendanceRoster',
  alert: 'AttendanceAlert',
} as const;

/** Majorações de partida se o tenant ainda não as configurou (valor editável em Definições). */
export const DEFAULT_OVERTIME_RATES: Readonly<Record<string, number>> = {
  WORKDAY: 1.5,
  REST_DAY: 2,
  HOLIDAY: 2,
  NIGHT: 1.25,
};

/** Tipos de justificação semeados na primeira leitura (editáveis; com/sem impacto remuneratório). */
export const DEFAULT_JUSTIFICATION_TYPES: ReadonlyArray<{
  code: string;
  name: string;
  paid: boolean;
  requiresAttachment: boolean;
}> = [
  { code: 'MEDICAL', name: 'Doença / consulta médica', paid: true, requiresAttachment: true },
  { code: 'FAMILY', name: 'Assistência a familiar', paid: true, requiresAttachment: true },
  { code: 'TRANSPORT', name: 'Falha de transporte', paid: true, requiresAttachment: false },
  {
    code: 'PERSONAL',
    name: 'Assunto pessoal (sem remuneração)',
    paid: false,
    requiresAttachment: false,
  },
  { code: 'OTHER', name: 'Outro motivo', paid: false, requiresAttachment: false },
];

/** Rótulos (PT) dos estados do apuramento diário. */
export const DAY_STATUS_LABEL: Readonly<Record<string, string>> = {
  PRESENT: 'Presente',
  LATE: 'Atraso',
  EARLY_LEAVE: 'Saída antecipada',
  JUSTIFIED_ABSENCE: 'Falta justificada',
  UNJUSTIFIED_ABSENCE: 'Falta injustificada',
  DAY_OFF: 'Folga',
  HOLIDAY: 'Feriado',
  LEAVE: 'Férias/Licença',
  INCOMPLETE: 'Incompleto',
};

/** Estados em que havia expectativa de trabalho (denominador das taxas de presença/absentismo). */
export const EXPECTED_WORK_STATUSES = [
  'PRESENT',
  'LATE',
  'EARLY_LEAVE',
  'JUSTIFIED_ABSENCE',
  'UNJUSTIFIED_ABSENCE',
  'INCOMPLETE',
] as const;

/** Marca nas linhas de `UserAttendance` criadas no fecho (para as remover na reabertura). */
export const PAYROLL_BRIDGE_PREFIX = 'ATT_CLOSE:';
