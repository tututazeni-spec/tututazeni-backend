// src/integrations/int.constants.ts
// Módulo 19 — Integrações e Gestão de API (docs/modulo-19-integracoes-gestao-api.md).
// RBAC: o enum `Role` é fixo; as permissões `integrations.*` do documento (§9) mapeiam-se assim:
//   integrations.view                         → INT_READ_ROLES (ADMIN, RH, DIRECTOR, AUDITOR)
//   api / connectors / email / calendar /
//   bi / sync .manage                         → INT_ADMIN_ROLES (ADMIN)
//   finance.manage / biometric.manage         → INT_HR_ROLES (ADMIN, RH)
//   bank.prepare                              → INT_HR_ROLES;  bank.approve → INT_APPROVE_ROLES (ADMIN)
//   O preparador de um lote NUNCA pode aprová-lo (verificado por utilizador no serviço).
import { Role } from '../auth/enums/role.enum';

export const INT_READ_ROLES: readonly Role[] = [Role.ADMIN, Role.RH, Role.DIRECTOR, Role.AUDITOR];
export const INT_ADMIN_ROLES: readonly Role[] = [Role.ADMIN];
export const INT_HR_ROLES: readonly Role[] = [Role.ADMIN, Role.RH];
export const INT_APPROVE_ROLES: readonly Role[] = [Role.ADMIN];

/** Nomes gravados em AuditLog.entity (prefixo «Int» → módulo «Integrations»). */
export const INT_AUDIT = {
  CONNECTOR: 'IntConnector',
  SYNC_JOB: 'IntSyncJob',
  SYNC_MAPPING: 'IntSyncMapping',
  PAYMENT_BATCH: 'IntPaymentBatch',
  BIOMETRIC_DEVICE: 'IntBiometricDevice',
  EMAIL: 'IntEmail',
  CALENDAR_FEED: 'IntCalendarFeed',
  LMS: 'IntLms',
  FINANCE: 'IntFinancePosting',
  BI: 'IntBiAccess',
  API: 'IntApi',
} as const;

export type ConnectorCategory = 'ERP' | 'BANK' | 'EMAIL' | 'CALENDAR' | 'LMS' | 'BI' | 'BIOMETRIC';

export const CONNECTOR_CATEGORIES: readonly ConnectorCategory[] = [
  'ERP',
  'BANK',
  'EMAIL',
  'CALENDAR',
  'LMS',
  'BI',
  'BIOMETRIC',
];

/** Só um conector ativo por categoria (§19.4: ex. um canal de e-mail principal). */
export const SINGLE_ACTIVE_CATEGORIES: readonly ConnectorCategory[] = ['EMAIL', 'BANK', 'ERP'];

export interface ConnectorField {
  key: string;
  label: string;
  type: 'text' | 'url' | 'number' | 'select' | 'boolean';
  secret?: boolean;
  required?: boolean;
  options?: readonly string[];
  help?: string;
}

export interface ConnectorCatalogEntry {
  code: string;
  category: ConnectorCategory;
  name: string;
  description: string;
  /** Nível de integração (§19.5/19.6): 1 = ficheiro, 2 = API/SFTP. */
  level: 1 | 2;
  /** false = previsto no roadmap mas ainda sem implementação (não finge funcionar). */
  available: boolean;
  /** O conector faz chamadas de rede a um destino configurado pela empresa (SSRF aplica-se). */
  network: boolean;
  fields: readonly ConnectorField[];
}

const DELIMITER: ConnectorField = {
  key: 'delimiter',
  label: 'Separador',
  type: 'select',
  options: [';', ',', '|', 'TAB'],
};

export const CONNECTOR_CATALOG: readonly ConnectorCatalogEntry[] = [
  {
    code: 'erp.file',
    category: 'ERP',
    name: 'ERP por ficheiro (CSV)',
    description:
      'Exporta os lançamentos contabilísticos num CSV configurável para importar em qualquer ERP (PHC, Primavera, SAP, Sage, Odoo…).',
    level: 1,
    available: true,
    network: false,
    fields: [
      DELIMITER,
      { key: 'decimalSeparator', label: 'Separador decimal', type: 'select', options: [',', '.'] },
      { key: 'journalCode', label: 'Código do diário', type: 'text' },
    ],
  },
  {
    code: 'erp.api',
    category: 'ERP',
    name: 'ERP por API (REST/JSON)',
    description:
      'Envia os lançamentos aprovados por HTTPS para o endpoint do ERP (autenticação por token Bearer).',
    level: 2,
    available: true,
    network: true,
    fields: [
      { key: 'baseUrl', label: 'URL do endpoint', type: 'url', required: true },
      { key: 'token', label: 'Token de acesso', type: 'text', secret: true, required: true },
      { key: 'journalCode', label: 'Código do diário', type: 'text' },
    ],
  },
  {
    code: 'bank.file',
    category: 'BANK',
    name: 'Ficheiro de transferências (CSV)',
    description:
      'Gera o ficheiro do lote de pagamentos de salários para carregar no portal empresarial do banco.',
    level: 1,
    available: true,
    network: false,
    fields: [
      { key: 'bankName', label: 'Banco', type: 'text', required: true },
      { key: 'debitIban', label: 'IBAN da conta ordenante', type: 'text', required: true },
      DELIMITER,
    ],
  },
  {
    code: 'email.smtp',
    category: 'EMAIL',
    name: 'SMTP',
    description: 'Servidor SMTP próprio da empresa.',
    level: 2,
    available: true,
    network: true,
    fields: [
      { key: 'host', label: 'Servidor', type: 'text', required: true },
      { key: 'port', label: 'Porta', type: 'number', required: true },
      { key: 'secure', label: 'TLS direto (porta 465)', type: 'boolean' },
      { key: 'user', label: 'Utilizador', type: 'text' },
      { key: 'password', label: 'Palavra-passe', type: 'text', secret: true },
      { key: 'from', label: 'Remetente', type: 'text', required: true },
      { key: 'dailyLimit', label: 'Limite diário de envios', type: 'number' },
    ],
  },
  {
    code: 'email.resend',
    category: 'EMAIL',
    name: 'Resend',
    description: 'Envio de e-mail pela API do Resend.',
    level: 2,
    available: true,
    network: true,
    fields: [
      { key: 'apiKey', label: 'Chave da API', type: 'text', secret: true, required: true },
      { key: 'from', label: 'Remetente', type: 'text', required: true },
      { key: 'dailyLimit', label: 'Limite diário de envios', type: 'number' },
    ],
  },
  {
    code: 'email.sendgrid',
    category: 'EMAIL',
    name: 'SendGrid',
    description: 'Envio de e-mail pela API do SendGrid.',
    level: 2,
    available: true,
    network: true,
    fields: [
      { key: 'apiKey', label: 'Chave da API', type: 'text', secret: true, required: true },
      { key: 'from', label: 'Remetente', type: 'text', required: true },
      { key: 'dailyLimit', label: 'Limite diário de envios', type: 'number' },
    ],
  },
  {
    code: 'email.graph',
    category: 'EMAIL',
    name: 'Microsoft Graph / Gmail API',
    description: 'Envio por OAuth2 (Microsoft 365 ou Google Workspace).',
    level: 2,
    available: false,
    network: true,
    fields: [],
  },
  {
    code: 'calendar.ics',
    category: 'CALENDAR',
    name: 'Feed de calendário (ICS)',
    description:
      'Subscrição por URL privado em Google Calendar, Outlook ou Apple Calendar (sincronização unidirecional INNOVA → calendário).',
    level: 1,
    available: true,
    network: false,
    fields: [],
  },
  {
    code: 'calendar.google',
    category: 'CALENDAR',
    name: 'Google Calendar (OAuth2)',
    description: 'Sincronização por conta Google.',
    level: 2,
    available: false,
    network: true,
    fields: [],
  },
  {
    code: 'calendar.outlook',
    category: 'CALENDAR',
    name: 'Microsoft Outlook / 365 (OAuth2)',
    description: 'Sincronização por conta Microsoft.',
    level: 2,
    available: false,
    network: true,
    fields: [],
  },
  {
    code: 'lms.results',
    category: 'LMS',
    name: 'Resultados de LMS externo (REST/xAPI)',
    description:
      'Recebe conclusões e notas de plataformas externas (Moodle, conteúdos de bibliotecas) por REST ou declarações xAPI.',
    level: 1,
    available: true,
    network: false,
    fields: [
      {
        key: 'autoApply',
        label: 'Aplicar conclusões às inscrições automaticamente',
        type: 'boolean',
      },
    ],
  },
  {
    code: 'bi.rest',
    category: 'BI',
    name: 'Datasets REST (Power BI / Tableau)',
    description:
      'Conjuntos de dados agregados, em JSON ou CSV, lidos com uma chave de API (scope de leitura).',
    level: 1,
    available: true,
    network: false,
    fields: [],
  },
  {
    code: 'biometric.push',
    category: 'BIOMETRIC',
    name: 'Relógios de ponto (PUSH / agente local)',
    description:
      'Receção de marcações por HTTPS com token por dispositivo (ZKTeco, Hikvision, Suprema ou agente local).',
    level: 1,
    available: true,
    network: false,
    fields: [],
  },
];

export const catalogEntry = (code: string): ConnectorCatalogEntry | undefined =>
  CONNECTOR_CATALOG.find(c => c.code === code);

export const SECRET_MASK = '••••••';

/** Âmbitos documentados da API pública (informativo — a validação continua em api-key-limits). */
export const API_SCOPE_DOCS: readonly { scope: string; description: string }[] = [
  { scope: 'read', description: 'Leitura de colaboradores, cursos, inscrições e datasets de BI' },
  { scope: 'write', description: 'Inclui leitura; permite inscrever colaboradores em cursos' },
  { scope: 'admin', description: 'Acesso total (evitar; usar o mínimo necessário)' },
];
