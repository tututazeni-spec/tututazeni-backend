// src/administration/adm.constants.ts
// Módulo 20 — Administração da Plataforma Empresarial
// (docs/modulo-20-administracao-plataforma-empresarial.md).
// RBAC: o enum `Role` é fixo (não se criam papéis). Mapeamento dos perfis do documento (§3.1/§9):
//   Super Admin INNOVA  → ADMIN com `user.isSuperAdmin` (só ele vê 20.5, 20.11, 20.12 e gere empresas)
//   Admin da empresa    → ADMIN e RH (estrutura, formulários, campos, modelos, importação)
//   Direção / Auditor   → leitura da estrutura (DIRECTOR, AUDITOR)
//   restantes           → sem acesso (exceto leitura de catálogos geográficos e listas de apoio)
import { Role } from '../auth/enums/role.enum';

/** Gestão da própria empresa (§9: admin.*). */
export const ADM_MANAGE_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];
/** Ver o módulo e as estruturas. */
export const ADM_READ_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];
/** Só ADMIN (e dentro dele, só `isSuperAdmin` nas áreas de plataforma). */
export const ADM_PLATFORM_ROLES: readonly Role[] = [Role.ADMIN];
/** Listas de apoio (seletores país→cidade, formulários publicados): qualquer perfil autenticado. */
export const ADM_LOOKUP_ROLES: readonly Role[] = [
  Role.ADMIN,
  Role.RH,
  Role.DIRECTOR,
  Role.AUDITOR,
  Role.GESTOR,
  Role.LIDER,
  Role.COLABORADOR,
  Role.INSTRUCTOR,
];

/** Nomes de entidade gravados em AuditLog.entity (prefixo «Adm» → módulo «Administration»). */
export const ADM_AUDIT = {
  COMPANY: 'AdmCompany',
  UNIT: 'AdmOrgUnit',
  FACILITY: 'AdmFacility',
  GEO: 'AdmGeoCatalog',
  GLOBAL_SETTING: 'AdmPlatformSetting',
  MODULE_SETTING: 'AdmModuleSetting',
  MODULE_ACTIVATION: 'AdmModuleActivation',
  FORM: 'AdmFormDefinition',
  FORM_SUBMISSION: 'AdmFormSubmission',
  CUSTOM_FIELD: 'AdmCustomFieldDefinition',
  CUSTOM_FIELD_VALUE: 'AdmCustomFieldValue',
  TEMPLATE: 'AdmDocTemplate',
  TRANSFER: 'AdmDataTransferJob',
  RELEASE: 'AdmRelease',
  FEATURE_FLAG: 'AdmFeatureFlag',
} as const;

// ─── Catálogo de parâmetros globais (§20.5) ───────────────────────────────
// Só as chaves declaradas aqui podem ser gravadas (nunca segredos: API keys/SMTP vão para env).
export type SettingType = 'STRING' | 'NUMBER' | 'BOOLEAN' | 'ENUM';
export type SettingGroup = 'SECURITY' | 'EMAIL' | 'LOCALIZATION' | 'FILES' | 'AI' | 'MONITORING';

export interface SettingDef {
  key: string;
  group: SettingGroup;
  type: SettingType;
  label: string;
  description: string;
  default: string | number | boolean;
  min?: number;
  max?: number;
  options?: readonly string[];
  /** Regex a cumprir (STRING). */
  pattern?: string;
}

export const GLOBAL_SETTINGS_CATALOG: readonly SettingDef[] = [
  {
    key: 'auth.sessionMinutes',
    group: 'SECURITY',
    type: 'NUMBER',
    label: 'Duração da sessão (minutos)',
    description: 'Tempo máximo de inatividade antes de pedir novo início de sessão.',
    default: 480,
    min: 5,
    max: 1440,
  },
  {
    key: 'auth.passwordMinLength',
    group: 'SECURITY',
    type: 'NUMBER',
    label: 'Tamanho mínimo da palavra-passe',
    description: 'Número mínimo de caracteres exigido em novas palavras-passe.',
    default: 8,
    min: 6,
    max: 64,
  },
  {
    key: 'auth.maxLoginAttempts',
    group: 'SECURITY',
    type: 'NUMBER',
    label: 'Tentativas de início de sessão',
    description: 'Falhas consecutivas permitidas antes de bloquear a conta temporariamente.',
    default: 5,
    min: 3,
    max: 20,
  },
  {
    key: 'files.maxUploadMb',
    group: 'FILES',
    type: 'NUMBER',
    label: 'Tamanho máximo de ficheiro (MB)',
    description: 'Limite por ficheiro carregado na plataforma.',
    default: 25,
    min: 1,
    max: 500,
  },
  {
    key: 'files.allowedExtensions',
    group: 'FILES',
    type: 'STRING',
    label: 'Extensões permitidas',
    description: 'Lista separada por vírgulas (sem ponto), por exemplo: pdf,docx,xlsx,png,jpg.',
    default: 'pdf,docx,xlsx,pptx,png,jpg,jpeg,mp4',
    pattern: '^[a-z0-9]+(,[a-z0-9]+)*$',
  },
  {
    key: 'localization.defaultLocale',
    group: 'LOCALIZATION',
    type: 'ENUM',
    label: 'Idioma padrão',
    description: 'Idioma usado quando a empresa não define o seu.',
    default: 'pt',
    options: ['pt', 'en', 'fr'],
  },
  {
    key: 'localization.defaultTimezone',
    group: 'LOCALIZATION',
    type: 'STRING',
    label: 'Fuso horário padrão',
    description: 'Fuso IANA (por exemplo Africa/Luanda).',
    default: 'Africa/Luanda',
    pattern: '^[A-Za-z_]+(/[A-Za-z_+\\-0-9]+)+$',
  },
  {
    key: 'localization.defaultCurrency',
    group: 'LOCALIZATION',
    type: 'STRING',
    label: 'Moeda base padrão',
    description: 'Código ISO 4217 (por exemplo AOA).',
    default: 'AOA',
    pattern: '^[A-Z]{3}$',
  },
  {
    key: 'email.fromName',
    group: 'EMAIL',
    type: 'STRING',
    label: 'Nome do remetente',
    description: 'Nome mostrado nos e-mails enviados pela plataforma.',
    default: 'INNOVA',
    pattern: '^.{2,80}$',
  },
  {
    key: 'ai.isisEnabled',
    group: 'AI',
    type: 'BOOLEAN',
    label: 'Tutora Isis ativa',
    description: 'Liga ou desliga a Tutora Isis para toda a plataforma.',
    default: true,
  },
  {
    key: 'ai.voiceProvider',
    group: 'AI',
    type: 'ENUM',
    label: 'Fornecedor de voz da Isis',
    description: 'Serviço usado para a voz (as chaves ficam em variáveis de ambiente).',
    default: 'browser',
    options: ['browser', 'elevenlabs', 'voicestudio'],
  },
  {
    key: 'monitoring.errorRetentionDays',
    group: 'MONITORING',
    type: 'NUMBER',
    label: 'Retenção dos registos de erro (dias)',
    description: 'Durante quantos dias se guardam os registos técnicos de erro.',
    default: 90,
    min: 7,
    max: 365,
  },
];

export const SETTING_GROUP_LABEL: Record<SettingGroup, string> = {
  SECURITY: 'Segurança',
  EMAIL: 'E-mail',
  LOCALIZATION: 'Localização',
  FILES: 'Ficheiros',
  AI: 'Inteligência artificial',
  MONITORING: 'Monitorização',
};

// ─── Catálogo de parâmetros por módulo (§20.6) ────────────────────────────
// Cada módulo declara as suas chaves; os módulos antigos continuam a funcionar sem as ler
// (migração gradual: perguntam ao AdmConfigService só quando for conveniente).
export interface ModuleSettingsCatalogEntry {
  /** Código livre do módulo (chave em AdmModuleSetting.module). */
  module: string;
  /** PermissionSubject cujo interruptor (Licença e Módulos) liga/desliga este módulo. */
  subject: string;
  label: string;
  settings: readonly Omit<SettingDef, 'group'>[];
}

export const MODULE_SETTINGS_CATALOG: readonly ModuleSettingsCatalogEntry[] = [
  {
    module: 'LEAVE',
    subject: 'HR',
    label: 'Férias e licenças',
    settings: [
      {
        key: 'annualDays',
        type: 'NUMBER',
        label: 'Dias de férias por ano',
        description: 'Dias úteis de férias anuais por colaborador.',
        default: 22,
        min: 1,
        max: 60,
      },
      {
        key: 'requireManagerApproval',
        type: 'BOOLEAN',
        label: 'Aprovação do chefe direto',
        description: 'Exige aprovação da chefia antes do RH.',
        default: true,
      },
      {
        key: 'carryOverDays',
        type: 'NUMBER',
        label: 'Dias transitáveis para o ano seguinte',
        description: 'Máximo de dias de férias que passam para o ano seguinte.',
        default: 0,
        min: 0,
        max: 30,
      },
    ],
  },
  {
    module: 'ATTENDANCE',
    subject: 'HR',
    label: 'Assiduidade e horários',
    settings: [
      {
        key: 'toleranceMinutes',
        type: 'NUMBER',
        label: 'Tolerância de atraso (minutos)',
        description: 'Minutos de atraso que não contam como falta de pontualidade.',
        default: 10,
        min: 0,
        max: 120,
      },
      {
        key: 'requireGeolocation',
        type: 'BOOLEAN',
        label: 'Exigir localização no registo',
        description: 'Pede a localização ao registar a presença.',
        default: false,
      },
    ],
  },
  {
    module: 'COURSE',
    subject: 'LMS',
    label: 'Formação (LMS)',
    settings: [
      {
        key: 'minPassScore',
        type: 'NUMBER',
        label: 'Nota mínima de aprovação (%)',
        description: 'Nota mínima por omissão nas avaliações dos cursos.',
        default: 70,
        min: 0,
        max: 100,
      },
      {
        key: 'autoIssueCertificate',
        type: 'BOOLEAN',
        label: 'Emitir certificado automaticamente',
        description: 'Emite o certificado ao concluir o curso com aprovação.',
        default: true,
      },
    ],
  },
  {
    module: 'RECRUITMENT',
    subject: 'TALENT',
    label: 'Recrutamento',
    settings: [
      {
        key: 'offerValidityDays',
        type: 'NUMBER',
        label: 'Validade da proposta (dias)',
        description: 'Dias em que uma proposta de emprego fica válida.',
        default: 15,
        min: 1,
        max: 90,
      },
    ],
  },
  {
    module: 'ONBOARDING',
    subject: 'HR',
    label: 'Integração',
    settings: [
      {
        key: 'defaultDurationDays',
        type: 'NUMBER',
        label: 'Duração padrão do plano (dias)',
        description: 'Duração sugerida ao criar um plano de integração.',
        default: 30,
        min: 1,
        max: 365,
      },
    ],
  },
  {
    module: 'EVALUATION',
    subject: 'EVALUATION',
    label: 'Avaliação de desempenho',
    settings: [
      {
        key: 'ratingScale',
        type: 'NUMBER',
        label: 'Escala de avaliação',
        description: 'Número de níveis da escala de avaliação.',
        default: 5,
        min: 3,
        max: 10,
      },
    ],
  },
];

/** Entidades que aceitam campos personalizados (§20.8). */
export const CUSTOM_FIELD_ENTITIES = ['USER', 'COURSE', 'DEPARTMENT', 'UNIT', 'CONTRACT'] as const;
export type CustomFieldEntity = (typeof CUSTOM_FIELD_ENTITIES)[number];
export const CUSTOM_FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'LIST', 'BOOLEAN'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];
export const MAX_CUSTOM_FIELDS_PER_ENTITY = 30;

export const FORM_MODULES = [
  'RECRUITMENT',
  'ONBOARDING',
  'EVALUATION',
  'INCIDENTS',
  'INTERNAL_REQUESTS',
  'SURVEYS',
] as const;
export const FORM_FIELD_TYPES = ['TEXT', 'LONG_TEXT', 'NUMBER', 'DATE', 'LIST', 'BOOLEAN'] as const;

export const TEMPLATE_KINDS = ['DOCUMENT', 'EMAIL', 'CERTIFICATE'] as const;
export const TEMPLATE_LOCALES = ['pt', 'en', 'fr'] as const;

/** Variáveis permitidas nos modelos (§20.9: nada fora desta lista é renderizado). */
export const TEMPLATE_VARIABLES: Readonly<Record<string, { label: string; sample: string }>> = {
  'user.fullName': { label: 'Nome do colaborador', sample: 'Maria da Silva' },
  'user.email': { label: 'E-mail do colaborador', sample: 'maria.silva@empresa.ao' },
  'user.department': { label: 'Departamento', sample: 'Recursos Humanos' },
  'user.position': { label: 'Cargo', sample: 'Técnica de RH' },
  'company.name': { label: 'Nome da empresa', sample: 'Empresa Exemplo, Lda.' },
  'company.nif': { label: 'NIF da empresa', sample: '5000000000' },
  'course.title': { label: 'Título do curso', sample: 'Segurança no Trabalho' },
  'course.completedAt': { label: 'Data de conclusão', sample: '15/03/2027' },
  'certificate.code': { label: 'Código do certificado', sample: 'CERT-2027-000123' },
  'certificate.verifyUrl': {
    label: 'Ligação de verificação',
    sample: 'https://app.exemplo.ao/verify/CERT-2027-000123',
  },
  'date.today': { label: 'Data de hoje', sample: '01/01/2027' },
};

export const TRANSFER_ENTITIES = ['DEPARTMENTS', 'UNITS', 'FACILITIES', 'USERS'] as const;
export type TransferEntity = (typeof TRANSFER_ENTITIES)[number];
export const MAX_IMPORT_ROWS = 5000;
export const TRANSFER_RETENTION_DAYS = 30;

/**
 * Módulos que cada plano NÃO pode ativar (20.6). Só bloqueia ligar; desligar é sempre permitido.
 * ENTERPRISE e CUSTOM não têm restrições (CUSTOM é negociado caso a caso).
 */
export const PLAN_BLOCKED_SUBJECTS: Record<string, readonly string[]> = {
  STARTER: ['AVATAR_TRAINING', 'ROI_IMPACT', 'PAYROLL', 'TALENT', 'SENSITIVE_DATA'],
  GROWTH: ['AVATAR_TRAINING', 'ROI_IMPACT'],
  ENTERPRISE: [],
  CUSTOM: [],
};

/**
 * Os limites só se aplicam com ADM_ENFORCE_PLAN_LIMITS=true: o plano por omissão de uma empresa
 * é STARTER mesmo em instalações completas, por isso só se ativa quando a faturação (planos)
 * estiver ligada. Sem a variável, nenhum módulo fica bloqueado.
 */
export function planBlockedSubjects(
  plan: string,
  enforced: string | undefined = process.env.ADM_ENFORCE_PLAN_LIMITS,
): readonly string[] {
  return enforced === 'true' ? (PLAN_BLOCKED_SUBJECTS[plan] ?? []) : [];
}

/** Pedidos por minuto e por utilizador nas rotas pesadas de importação/exportação. */
export function transferThrottleLimit(env: string | undefined = process.env.NODE_ENV): number {
  return env === 'test' ? 10000 : 10;
}
