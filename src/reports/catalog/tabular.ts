// Formato único dos relatórios da Central: KPIs + uma ou mais tabelas. Os
// serviços dos módulos devolvem formas diferentes; `toTabular` converte-as sem
// duplicar a lógica de cálculo de cada um.

export type Cell = string | number | null;

export interface TabularSection {
  title: string;
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, Cell>>;
}

export interface TabularReport {
  title: string;
  summary: Array<{ label: string; value: Cell }>;
  sections: TabularSection[];
  notes?: string[];
  generatedAt: Date;
}

export type TabularBody = Omit<TabularReport, 'title' | 'generatedAt'>;

/** Rótulos PT-PT das chaves devolvidas pelos serviços. */
const LABELS: Record<string, string> = {
  key: 'Grupo',
  id: 'ID',
  name: 'Nome',
  title: 'Título',
  label: 'Nome',
  count: 'Quantidade',
  total: 'Total',
  type: 'Tipo',
  status: 'Estado',
  month: 'Mês',
  period: 'Período',
  year: 'Ano',
  from: 'De',
  to: 'Até',
  department: 'Departamento',
  departmentName: 'Departamento',
  unit: 'Unidade',
  position: 'Cargo',
  category: 'Categoria',
  modality: 'Modalidade',
  instructor: 'Formador',
  source: 'Fonte',
  channel: 'Canal',
  cost: 'Custo',
  hours: 'Horas',
  rating: 'Avaliação',
  rate: 'Taxa (%)',
  level: 'Nível',
  gap: 'Lacuna',
  avgGap: 'Lacuna média',
  avgLevel: 'Nível médio',
  average: 'Média',
  required: 'Exigido',
  current: 'Atual',
  competency: 'Competência',
  competencyId: 'Competência',
  collaborator: 'Colaborador',
  employees: 'Colaboradores',
  participants: 'Participantes',
  present: 'Presentes',
  absent: 'Ausentes',
  late: 'Atrasos',
  completed: 'Concluídos',
  cancelled: 'Cancelados',
  enrolled: 'Inscritos',
  enrollments: 'Inscrições',
  completions: 'Conclusões',
  completionRate: 'Taxa de conclusão (%)',
  attendanceRate: 'Taxa de presença (%)',
  participationRate: 'Taxa de participação (%)',
  approvalRate: 'Taxa de aprovação (%)',
  abandonmentRate: 'Taxa de abandono (%)',
  turnoverRate: 'Rotatividade (%)',
  passRate: 'Taxa de aprovação (%)',
  avgScore: 'Pontuação média',
  avgProgress: 'Progresso médio (%)',
  avgRating: 'Avaliação média',
  avgRoi: 'ROI médio (%)',
  avg: 'Média',
  nps: 'NPS',
  responses: 'Respostas',
  pending: 'Pendentes',
  issued: 'Emitidos',
  acknowledged: 'Confirmados',
  disputed: 'Contestados',
  payslips: 'Recibos',
  totalGross: 'Total ilíquido',
  totalNet: 'Total líquido',
  totalDeductions: 'Total de descontos',
  totalEmployerCost: 'Custo para a empresa',
  totalInss: 'Segurança Social (INSS)',
  totalIrt: 'IRT',
  inss: 'INSS',
  irt: 'IRT',
  other: 'Outros',
  baseSalary: 'Salário base',
  allowances: 'Subsídios',
  overtime: 'Horas extra',
  bonuses: 'Bónus',
  totalEarnings: 'Total de proventos',
  variationPct: 'Variação (%)',
  planId: 'Plano',
  plannedBudget: 'Orçamento previsto',
  realizedBudget: 'Orçamento realizado',
  executionRatePercent: 'Execução (%)',
  variance: 'Desvio',
  initiativeType: 'Tipo de iniciativa',
  initiative: 'Iniciativa',
  roiPercent: 'ROI (%)',
  computedBenefit: 'Benefício',
  computedCost: 'Custo',
  timeToFillDays: 'Tempo de preenchimento (dias)',
  timeToHireDays: 'Tempo de contratação (dias)',
  costPerHire: 'Custo por contratação',
  totalCost: 'Custo total',
  offerAcceptanceRate: 'Aceitação de propostas (%)',
  retention90: 'Retenção aos 90 dias (%)',
  hires: 'Contratações',
  applications: 'Candidaturas',
  openVacancies: 'Vagas abertas',
  stage: 'Fase',
  trainings: 'Formações',
  planned: 'Planeadas',
  published: 'Publicadas',
  events: 'Eventos',
  draft: 'Rascunhos',
  live: 'A decorrer',
  ended: 'Terminados',
  registered: 'Inscritos',
  capacity: 'Capacidade',
  confirmed: 'Confirmados',
  absences: 'Faltas',
  checkedIn: 'Com check-in',
  budget: 'Orçamento',
  actualCost: 'Custo real',
  budgetExecutionRate: 'Execução do orçamento (%)',
  budgetPlanned: 'Orçamento previsto',
  perParticipant: 'Custo por participante',
  perHour: 'Custo por hora',
  notCompleted: 'Não concluídos',
  classes: 'Aulas',
  hoursDelivered: 'Horas ministradas',
  tasksCompleted: 'Tarefas concluídas',
  tasksOverdue: 'Tarefas em atraso',
  documentsPending: 'Documentos pendentes',
  avgFeedback: 'Feedback médio',
  avgDurationDays: 'Duração média (dias)',
  totalParticipants: 'Participantes',
  avgOverall: 'Média global',
  avgWeighted: 'Média ponderada',
  eligiblePromotion: 'Elegíveis a promoção',
  scoredParticipants: 'Participantes avaliados',
  competenciesDeveloped: 'Competências desenvolvidas',
  certificatesIssued: 'Certificados emitidos',
  totalLearningHours: 'Horas de aprendizagem',
  totalAttempts: 'Tentativas',
  avgYears: 'Antiguidade média (anos)',
  avgTenureYears: 'Antiguidade média (anos)',
  bucket: 'Intervalo',
  range: 'Intervalo',
  topCourses: 'Cursos com mais inscrições',
  bestCompletion: 'Melhor conclusão',
  worstCompletion: 'Pior conclusão',
  learnersByCourse: 'Formandos por curso',
  byDepartment: 'Por departamento',
  byUnit: 'Por unidade',
  byPosition: 'Por cargo',
  byCategory: 'Por categoria',
  byModality: 'Por modalidade',
  byInstructor: 'Por formador',
  byResponsible: 'Por responsável',
  byPeriod: 'Por período',
  byEvent: 'Por evento',
  byMonth: 'Por mês',
  byInitiativeType: 'Por tipo de iniciativa',
  bySource: 'Por fonte',
  courses: 'Cursos',
  items: 'Detalhe',
  buckets: 'Antiguidade',
  funnel: 'Funil',
  costByChannel: 'Custo por canal',
  vacanciesByStatus: 'Vagas por estado',
  vacanciesByDepartment: 'Vagas por departamento',
  vacanciesByRecruiter: 'Vagas por recrutador',
  topEventsByParticipants: 'Eventos com mais participantes',
  hoursByCollaborator: 'Horas por colaborador',
  mandatoryPending: 'Obrigatórios pendentes',
  evaluationResults: 'Avaliações',
  participation: 'Participação',
  registration: 'Inscrição',
  confirmation: 'Confirmação',
  sessionAttendance: 'Presença nas sessões',
  checkins: 'Check-ins',
  costs: 'Custos',
  satisfaction: 'Satisfação',
  speakers: 'Oradores',
  efficacy: 'Eficácia',
  planExecution: 'Execução do plano',
  attendance: 'Presenças',
  admissions: 'Admissões',
  exits: 'Saídas',
  seniority: 'Antiguidade',
  mapaGeral: 'Mapa geral',
  porDepartamento: 'Por departamento',
  porCargo: 'Por cargo',
  porUnidade: 'Por unidade',
  porNivelHierarquico: 'Por nível hierárquico',
  nivelMedioProficiencia: 'Nível médio de proficiência',
  gaps: 'Lacunas',
  gapsPorDepartamento: 'Lacunas por departamento',
  gapsPorCargo: 'Lacunas por cargo',
  competenciasCriticas: 'Competências críticas',
  maisDesenvolvidas: 'Mais desenvolvidas',
  maiorDefice: 'Maior défice',
  colaboradoresAbaixoDoEsperado: 'Abaixo do esperado',
  impactoFormacoes: 'Impacto das formações',
  competencyAverages: 'Média por competência',
  headcountByDepartment: 'Efetivo por departamento',
  headcountByUnit: 'Efetivo por unidade',
  headcountByPosition: 'Efetivo por cargo',
  positionsOccupiedVsVacant: 'Posições ocupadas e vagas',
  employeeDistribution: 'Distribuição de colaboradores',
  occupied: 'Ocupadas',
  cohort: 'Trimestre de admissão',
  hired: 'Admitidos',
  m6: 'Retidos aos 6 meses (%)',
  m12: 'Retidos aos 12 meses (%)',
  m24: 'Retidos aos 24 meses (%)',
  jurisdiction: 'Jurisdição',
  frequency: 'Periodicidade',
  dueDate: 'Prazo',
  fulfilledAt: 'Cumprida em',
  evidences: 'Comprovativos',
  vacant: 'Vagas',
  rows: 'Detalhe',
  plans: 'Planos',
  top: 'Melhores iniciativas',
  payments: 'Pagamentos',
  totalAmount: 'Valor total',
  paid: 'Pagos',
  failed: 'Falhados',
  bankName: 'Banco',
  employeeCount: 'N.º de colaboradores',
  expectedDate: 'Data prevista',
  effectiveDate: 'Data efetiva',
  reference: 'Referência',
  diversity: 'Diversidade',
  value: 'Valor',
  headcount: 'Efetivo',
  reactive: 'Indicadores reativos',
  preventive: 'Indicadores preventivos',
  accidentsTotal: 'Acidentes',
  lostTimeAccidents: 'Acidentes com baixa',
  lostDays: 'Dias perdidos',
  frequencyRate: 'Índice de frequência',
  severityRate: 'Índice de gravidade',
  incidenceRate: 'Índice de incidência',
  nearMisses: 'Quase-acidentes',
  inspectionsDone: 'Inspeções realizadas',
  inspectionsPlanned: 'Inspeções planeadas',
  inspectionsCompletionPct: 'Inspeções concluídas (%)',
  findingsClosedPct: 'Constatações encerradas (%)',
  actionsOnTimePct: 'Ações no prazo (%)',
  trainingCompliancePct: 'Formação obrigatória em dia (%)',
  examCompliancePct: 'Exames médicos em dia (%)',
  ppeCompliancePct: 'Conformidade de EPI (%)',
  policyAcceptancePct: 'Aceitação de políticas (%)',
  criticalRisksControlledPct: 'Riscos críticos controlados (%)',
  wellbeingParticipationPct: 'Participação em bem-estar (%)',
  totalPlannedBudget: 'Orçamento total previsto',
  totalRealizedBudget: 'Orçamento total realizado',
  overallExecutionRatePercent: 'Execução global (%)',
  headline: 'Principais indicadores',
  overallRoi: 'ROI global (%)',
  totalBenefit: 'Benefício total',
  costPerLearner: 'Custo por formando',
  costPerHour: 'Custo por hora',
  impactedEmployees: 'Colaboradores abrangidos',
  activeMeasuring: 'Medições ativas',
  positiveRoiInitiatives: 'Iniciativas com ROI positivo',
  negativeOrIndeterminateInitiatives: 'Iniciativas com ROI negativo ou indeterminado',
  narrative: 'Síntese',
  confidence: 'Confiança',
  roiEvolution: 'Evolução do ROI',
  topInitiatives: 'Melhores iniciativas',
  topInsights: 'Principais conclusões',
  alerts: 'Alertas',
  severity: 'Gravidade',
  message: 'Mensagem',
  attended: 'Presentes',
  executed: 'Executados',
  avgEvaluation: 'Avaliação média',
  totalCompetencies: 'Total de competências',
  critical: 'Críticas',
  strategic: 'Estratégicas',
  usersEligible: 'Colaboradores elegíveis',
  usersAssessed: 'Colaboradores avaliados',
  usersWithGap: 'Colaboradores com lacuna',
  totalGap: 'Lacuna total',
  gapsCount: 'N.º de lacunas',
  improved: 'Melhoraram',
  avgLevelIncrease: 'Subida média de nível',
  porCategoria: 'Por categoria',
  code: 'Código',
  actual: 'Atual',
  expected: 'Previsto',
  max: 'Máximo',
  vacancies: 'Vagas',
  active: 'Ativos',
  inactive: 'Inativos',
  byLocation: 'Por localização',
  byContractType: 'Por tipo de contrato',
};

const VALUES: Record<string, string> = {
  DRAFT: 'Rascunho',
  PUBLISHED: 'Publicado',
  COMPLETED: 'Concluído',
  CANCELLED: 'Cancelado',
  ACTIVE: 'Ativo',
  ARCHIVED: 'Arquivado',
  PENDING: 'Pendente',
  APPROVED: 'Aprovado',
  REJECTED: 'Rejeitado',
  OPEN: 'Aberto',
  CLOSED: 'Fechado',
  IN_PROGRESS: 'Em curso',
  RESOLVED: 'Resolvido',
  WAITING_CUSTOMER: 'A aguardar resposta',
  LIVE: 'A decorrer',
  ENDED: 'Terminado',
  ONLINE: 'Online',
  IN_PERSON: 'Presencial',
  PRESENCIAL: 'Presencial',
  PRESENTIAL: 'Presencial',
  HYBRID: 'Híbrido',
  FULFILLED: 'Cumprida',
  OVERDUE: 'Em atraso',
  LABOR: 'Laboral',
  TAX: 'Fiscal',
  PRIVACY: 'Privacidade',
  SAFETY: 'Segurança no trabalho',
  OTHER: 'Outro',
  ONCE: 'Única',
  MONTHLY: 'Mensal',
  QUARTERLY: 'Trimestral',
  YEARLY: 'Anual',
  LIGHT: 'Leve',
  SERIOUS: 'Grave',
  VERY_SERIOUS: 'Muito grave',
  REPORTED: 'Reportada',
  TRIAGE: 'Em triagem',
  MONITORING: 'Em acompanhamento',
  FORWARDED: 'Encaminhada',
  VOIDED: 'Anulada',
  PRELIMINARY: 'Averiguação preliminar',
  INSTRUCTION: 'Instrução',
  CHARGE_ISSUED: 'Nota de culpa emitida',
  DEFENSE: 'Defesa',
  DECISION: 'Em decisão',
  DECIDED: 'Decidido',
  APPEAL: 'Recurso',
  ACCESS: 'Acessos',
  BUG: 'Erro',
  QUESTION: 'Dúvida',
  REQUEST: 'Pedido',
  BILLING: 'Faturação',
  CRITICAL: 'Crítica',
  HIGH: 'Alta',
  NORMAL: 'Normal',
  LOW: 'Baixa',
  MEDIUM: 'Média',
  PAID: 'Pago',
  FAILED: 'Falhado',
  PREPARED: 'Preparado',
  SENT_TO_BANK: 'Enviado ao banco',
  PROCESSED: 'Processado',
  FILLED: 'Preenchida',
  MANUAL: 'Registo manual',
  PORTAL: 'Portal',
  REFERRAL: 'Indicação',
  HEADHUNTER: 'Caça-talentos',
  SOCIAL: 'Redes sociais',
  AGENCY: 'Agência',
  JOB_BOARD: 'Site de emprego',
  INTERNAL: 'Interna',
  SPONTANEOUS: 'Espontânea',
  ATTENDANCE: 'Assiduidade',
  CURSO: 'Curso',
  COURSE: 'Curso',
  TRAINING: 'Formação',
  DEVELOPMENT: 'Desenvolvimento',
  LEADERSHIP: 'Liderança',
  HARD_SKILL: 'Competência técnica',
  SOFT_SKILL: 'Competência comportamental',
  BEHAVIORAL: 'Comportamental',
  CULTURE: 'Cultura',
  VITALITY: 'Vitalidade',
  CUSTOM: 'Personalizado',
  INTERN: 'Estagiário',
  JUNIOR: 'Júnior',
  MID: 'Pleno',
  SENIOR: 'Sénior',
  LEAD: 'Chefe de equipa',
  MANAGER: 'Gestor',
  DIRECTOR: 'Diretor',
  EXECUTIVE: 'Executivo',
  SELF: 'Autoavaliação',
  PEER: 'Pares',
  R360: '360°',
  INDEFINITE: 'Sem termo',
  FIXED_TERM: 'Termo certo',
  UNCERTAIN_TERM: 'Termo incerto',
  APPRENTICESHIP: 'Aprendizagem',
  INTERNSHIP: 'Estágio',
  SERVICE_PROVISION: 'Prestação de serviços',
  TEMPORARY_PLACEMENT: 'Cedência temporária',
  PART_TIME: 'Tempo parcial',
  READY_NOW: 'Pronto agora',
  READY_SOON: 'Pronto em breve',
  READY_1_2_YEARS: 'Pronto em 1 a 2 anos',
  READY_2_3_YEARS: 'Pronto em 2 a 3 anos',
  NEEDS_DEVELOPMENT: 'Precisa de desenvolvimento',
  CLIMATE: 'Clima',
  PULSE: 'Pulso',
  ENPS: 'eNPS',
  ONBOARDING: 'Integração',
  OFFBOARDING: 'Saída',
  WELLBEING: 'Bem-estar',
  VIDEO: 'Vídeo',
  TEXT: 'Texto',
  AUDIO: 'Áudio',
  INFOGRAPHIC: 'Infografia',
  QUIZ: 'Questionário',
  VALIDADO: 'Validado',
  SEMIANNUAL: 'Semestral',
  ANNUAL: 'Anual',
  EXTRAORDINARY: 'Extraordinário',
  SUBMITTED: 'Submetido',
  ISSUED: 'Emitido',
  ACKNOWLEDGED: 'Confirmado',
  DISPUTED: 'Contestado',
  PAUSED: 'Suspensa',
  CAREERS_PORTAL: 'Portal de carreiras',
  // Saúde e Segurança: origem das horas trabalhadas
  ESTIMATED: 'Estimativa',
  NONE: 'Sem dados',
  // Competências
  LANGUAGE: 'Línguas',
  TOOL: 'Ferramentas',
  FUNCTIONAL: 'Competência funcional',
  BEGINNER: 'Iniciação',
  INTERMEDIATE: 'Intermédio',
  ADVANCED: 'Avançado',
  // Modalidade das formações
  VIRTUAL_ROOM: 'Sala virtual',
  ELEARNING: 'Formação em linha',
  WORKSHOP: 'Oficina',
  SEMINAR: 'Seminário',
  COACHING: 'Acompanhamento individual',
  MENTORING: 'Mentoria',
  // Tipos de conteúdo
  ARTICLE: 'Artigo',
  PODCAST: 'Programa de áudio',
  EBOOK: 'Livro digital',
  MICROLEARNING: 'Microformação',
  TEMPLATE: 'Modelo',
  PRESENTATION: 'Apresentação',
  WEBINAR: 'Seminário em linha',
  // ROI: iniciativas e estado das análises
  FORMACAO: 'Formação',
  PERCURSO: 'Percurso',
  MENTORIA: 'Mentoria',
  EVENTO: 'Evento',
  EM_PREPARACAO: 'Em preparação',
  EM_MEDICAO: 'Em medição',
  DADOS_INSUFICIENTES: 'Dados insuficientes',
  CALCULADO: 'Calculado',
  REVISTO: 'Revisto',
  ARQUIVADO: 'Arquivado',
};

export function labelFor(key: string): string {
  return LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
}

export function cell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (typeof v === 'string') return VALUES[v] ?? v;
  // Prisma.Decimal
  if (typeof v === 'object' && 'toNumber' in v)
    return cell((v as { toNumber(): number }).toNumber());
  return null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date);

/** Achata um registo: `course: { title }` passa a ser a coluna "course" com o título. */
function flatRow(item: Record<string, unknown>): Record<string, Cell> {
  const row: Record<string, Cell> = {};
  for (const [k, v] of Object.entries(item)) {
    if (k === 'id' || k.endsWith('Id')) continue;
    if (Array.isArray(v)) continue;
    if (isRecord(v) && !('toNumber' in v)) {
      const named = v.fullName ?? v.name ?? v.title;
      if (named !== undefined) row[k] = cell(named);
      continue;
    }
    row[k] = cell(v);
  }
  return row;
}

export function section(title: string, items: unknown[]): TabularSection | null {
  // Listas de frases (ex.: conclusões) chegam com ícones à cabeça: na tabela não.
  const plain = (v: unknown): Cell =>
    cell(typeof v === 'string' ? v.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '') : v);
  const rows = items.map(i => (isRecord(i) ? flatRow(i) : { name: plain(i) }));
  const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
  if (!rows.length || !keys.length) return null;
  return { title, columns: keys.map(k => ({ key: k, label: labelFor(k) })), rows };
}

/** Converte o resultado de um serviço de módulo em KPIs + tabelas. */
export function toTabular(data: unknown, rootTitle = 'Detalhe'): TabularBody {
  const summary: TabularBody['summary'] = [];
  const sections: TabularSection[] = [];
  const skip = new Set([
    'filters',
    'period',
    'range',
    'generatedAt',
    'targets',
    'semaphore',
    'type',
  ]);

  const addSection = (title: string, items: unknown[]) => {
    const s = section(title, items);
    if (s) sections.push(s);
  };
  const walk = (value: Record<string, unknown>, prefix: string, depth: number) => {
    for (const [k, v] of Object.entries(value)) {
      if (depth === 0 && skip.has(k)) continue;
      const label = prefix ? `${prefix} — ${labelFor(k)}` : labelFor(k);
      if (Array.isArray(v)) addSection(label, v);
      else if (isRecord(v) && !('toNumber' in v)) {
        if (depth < 1) {
          // `kpis`/`totals`/`summary` são o resumo: não repetir o prefixo.
          walk(v, ['kpis', 'totals', 'summary'].includes(k) ? '' : labelFor(k), depth + 1);
        }
      } else if (v !== undefined) summary.push({ label, value: cell(v) });
    }
  };

  if (Array.isArray(data)) addSection(rootTitle, data);
  else if (isRecord(data)) walk(data, '', 0);
  return { summary, sections };
}

// Valores em dinheiro: colunas de orçamento/ROI valem em qualquer relatório; as
// salariais só nos recibos (noutros, «overtime» são horas).
const MONEY_KEYS = new Set([
  'plannedBudget',
  'realizedBudget',
  'variance',
  'computedBenefit',
  'computedCost',
  'totalBenefit',
  'totalCost',
  'budget',
  'actualCost',
  'cost',
]);
const PAYROLL_KEYS = new Set([
  'totalGross',
  'totalDeductions',
  'totalNet',
  'totalEmployerCost',
  'baseSalary',
  'allowances',
  'overtime',
  'bonuses',
  'totalEarnings',
  'inss',
  'irt',
  'other',
  'totalAmount',
]);
const MONEY_LABELS = new Set([
  'Indicadores reativos — Custo',
  'Orçamento total previsto',
  'Orçamento total realizado',
  'Principais indicadores — Benefício total',
  'Principais indicadores — Custo total',
  'Principais indicadores — Custo por formando',
  'Principais indicadores — Custo por hora',
  'Custos — Total',
  'Custos — Custo por participante',
  'Custos — Custo por hora',
  'Custos — Orçamento previsto',
  'Custos — Orçamento',
  'Custos — Custo real',
  'Custo por contratação',
  'Custo total',
]);
const PAYROLL_LABELS = new Set([...PAYROLL_KEYS].map(labelFor));

/**
 * Todas as tabelas num só conjunto de linhas, para CSV/XLSX. `money` diz, por
 * linha, que colunas são dinheiro (o valor fica numérico).
 */
export function toRows(
  report: TabularReport,
  payroll = false,
): {
  headers: string[];
  rows: Array<Record<string, Cell>>;
  money: Array<Set<string>>;
} {
  const all: TabularSection[] = [...report.sections];
  if (report.summary.length) {
    all.unshift({
      title: 'Resumo',
      columns: [
        { key: 'label', label: 'Indicador' },
        { key: 'value', label: 'Valor' },
      ],
      rows: report.summary.map(s => ({ label: s.label, value: s.value })),
    });
  }
  const headers = ['Secção', ...new Set(all.flatMap(s => s.columns.map(c => c.label)))];
  const money: Array<Set<string>> = [];
  const isMoneyKey = (key: string) => MONEY_KEYS.has(key) || (payroll && PAYROLL_KEYS.has(key));
  const rows = all.flatMap(s =>
    s.rows.map(r => {
      const out: Record<string, Cell> = { Secção: s.title };
      const moneyHeaders = new Set<string>();
      for (const c of s.columns) {
        let v = r[c.key] ?? null;
        const label = String(r.label);
        const summaryMoney =
          c.key === 'value' && (MONEY_LABELS.has(label) || (payroll && PAYROLL_LABELS.has(label)));
        if ((summaryMoney || isMoneyKey(c.key)) && v !== null && Number.isFinite(Number(v))) {
          v = Number(v);
          moneyHeaders.add(c.label);
        }
        out[c.label] = v;
      }
      money.push(moneyHeaders);
      return out;
    }),
  );
  return { headers, rows, money };
}
