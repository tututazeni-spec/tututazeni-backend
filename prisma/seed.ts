import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { hashPassword } from '../src/common/security/password-hasher';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter } as any);

const IS_PROD = process.env.NODE_ENV === 'production';

/**
 * Em produção a senha do admin vem obrigatoriamente de SEED_ADMIN_PASSWORD (nunca de um
 * valor fixo no repositório). Fora de produção mantém-se o default usado pelos testes Bruno.
 */
function resolveAdminPassword(): string {
  const fromEnv = process.env.SEED_ADMIN_PASSWORD;
  if (IS_PROD) {
    if (!fromEnv || fromEnv.length < 12) {
      throw new Error(
        'NODE_ENV=production exige SEED_ADMIN_PASSWORD com pelo menos 12 caracteres.',
      );
    }
    return fromEnv;
  }
  return fromEnv || 'Admin@1234';
}

async function seedPayroll(prisma: PrismaClient) {
  const taxYear = new Date().getFullYear();

  // ⚠️ Tabela IRT / taxas provisórias — confirmar com AGT antes de produção.
  // Valores espelham PayrollEngineService.getDefaultAngolaConfig().
  const config = await prisma.countryConfig.upsert({
    where: { countryCode_taxYear: { countryCode: 'AO', taxYear } },
    update: {},
    create: {
      countryCode: 'AO',
      name: 'Angola',
      currency: 'AOA',
      locale: 'pt-AO',
      taxYear,
      minimumWage: 70000,
      defaultFoodAllowance: 25000,
      defaultTransportAllowance: 15000,
      socialSecurity: { employeeRate: 0.03, employerRate: 0.08, ceiling: null },
      healthInsuranceRate: 0.02,
      unionFeeRate: 0.01,
      guaranteeFundRate: 0.005,
      active: true,
    },
  });

  const brackets = [
    { min: 0, max: 70000, rate: 0, deduction: 0, order: 0 },
    { min: 70000, max: 100000, rate: 0.07, deduction: 0, order: 1 },
    { min: 100000, max: 150000, rate: 0.11, deduction: 4000, order: 2 },
    { min: 150000, max: 200000, rate: 0.14, deduction: 8500, order: 3 },
    { min: 200000, max: 300000, rate: 0.17, deduction: 14500, order: 4 },
    { min: 300000, max: 500000, rate: 0.21, deduction: 26500, order: 5 },
    { min: 500000, max: null, rate: 0.25, deduction: 46500, order: 6 },
  ];
  const existing = await prisma.irtBracket.count({ where: { configId: config.id } });
  if (existing === 0) {
    await prisma.irtBracket.createMany({
      data: brackets.map(b => ({ ...b, configId: config.id })),
    });
  }

  const components: Array<{
    code: string;
    name: string;
    type: 'EARNING' | 'DEDUCTION';
    calcType: 'FIXED' | 'PERCENT' | 'FORMULA' | 'TABLE';
    isTaxable: boolean;
    isMandatory: boolean;
    order: number;
  }> = [
    {
      code: 'BASE_SALARY',
      name: 'Salário Base',
      type: 'EARNING',
      calcType: 'FIXED',
      isTaxable: true,
      isMandatory: true,
      order: 0,
    },
    {
      code: 'ALLOWANCE_FOOD',
      name: 'Subsídio de Alimentação',
      type: 'EARNING',
      calcType: 'FIXED',
      isTaxable: false,
      isMandatory: false,
      order: 1,
    },
    {
      code: 'ALLOWANCE_TRANSPORT',
      name: 'Subsídio de Transporte',
      type: 'EARNING',
      calcType: 'FIXED',
      isTaxable: false,
      isMandatory: false,
      order: 2,
    },
    {
      code: 'OVERTIME',
      name: 'Horas Extras',
      type: 'EARNING',
      calcType: 'FORMULA',
      isTaxable: true,
      isMandatory: false,
      order: 3,
    },
    {
      code: 'BONUS',
      name: 'Bónus',
      type: 'EARNING',
      calcType: 'FIXED',
      isTaxable: true,
      isMandatory: false,
      order: 4,
    },
    {
      code: 'INSS_EMPLOYEE',
      name: 'INSS Colaborador',
      type: 'DEDUCTION',
      calcType: 'PERCENT',
      isTaxable: false,
      isMandatory: true,
      order: 5,
    },
    {
      code: 'IRT',
      name: 'IRT (Imposto Rendimento Trabalho)',
      type: 'DEDUCTION',
      calcType: 'TABLE',
      isTaxable: false,
      isMandatory: true,
      order: 6,
    },
    {
      code: 'HEALTH_INSURANCE',
      name: 'Seguro de Saúde',
      type: 'DEDUCTION',
      calcType: 'PERCENT',
      isTaxable: false,
      isMandatory: false,
      order: 7,
    },
    {
      code: 'UNION_FEE',
      name: 'Quota Sindical',
      type: 'DEDUCTION',
      calcType: 'PERCENT',
      isTaxable: false,
      isMandatory: false,
      order: 8,
    },
    {
      code: 'ADVANCE',
      name: 'Adiantamento',
      type: 'DEDUCTION',
      calcType: 'FIXED',
      isTaxable: false,
      isMandatory: false,
      order: 9,
    },
    {
      code: 'ABSENCE_DEDUCTION',
      name: 'Desconto por Faltas',
      type: 'DEDUCTION',
      calcType: 'FIXED',
      isTaxable: false,
      isMandatory: false,
      order: 10,
    },
  ];
  for (const c of components) {
    await prisma.salaryComponent.upsert({
      where: { code: c.code },
      update: {},
      create: { ...c, countryCode: 'AO' },
    });
  }

  console.log('✅ Payroll seed: CountryConfig AO', taxYear, '+ 7 escalões IRT + 11 componentes');
}

// Estrutura organizacional: catálogo de departamentos + 8 cargos (um por nível).
// Sem isto a tabela Position fica vazia e GET /career/positions devolve [] — o
// Simulador de Carreira (career/DashboardView) esconde o seletor e mostra
// "Sem cargos definidos", tornando a simulação impossível. Mesmo padrão do bug
// dos LeaveTypeConfig (sem seed → wizard preso no passo 1).
async function seedOrgStructure(prisma: PrismaClient) {
  // Department.code é @unique → upsert idempotente por code.
  const departments = [
    { code: 'ENG', name: 'Engenharia' },
    { code: 'RH', name: 'Recursos Humanos' },
    { code: 'COM', name: 'Comercial' },
    { code: 'OPS', name: 'Operações' },
    { code: 'ADM', name: 'Administração' },
    { code: 'FIN', name: 'Finanças e Contabilidade' },
    { code: 'AUD', name: 'Auditoria' },
    { code: 'JUR', name: 'Jurídico' },
    { code: 'TI', name: 'Tecnologias de Informação' },
    { code: 'MKT', name: 'Marketing' },
    { code: 'LOG', name: 'Logística' },
    { code: 'ADMV', name: 'Administrativo' },
    { code: 'RSC', name: 'Responsabilidade Social' },
    { code: 'CPL', name: 'Compliance' },
    { code: 'STK', name: 'Gestão de Stocks' },
    { code: 'PRD', name: 'Produção' },
    { code: 'ACAD', name: 'Academia Corporativa' },
  ];
  const deptMap: Record<string, { id: number }> = {};
  for (const d of departments) {
    const dept = await prisma.department.upsert({
      where: { code: d.code },
      update: {},
      create: d,
    });
    deptMap[d.code] = dept;
  }
  console.log('✅ Departamentos criados:', departments.map(d => d.code).join(', '));

  // Um cargo por PositionLevel. Salários em AOA (Angola) — bandas indicativas.
  const positions = [
    {
      code: 'P-INT',
      name: 'Estagiário',
      level: 'INTERN',
      dept: 'ENG',
      salaryMin: 150000,
      salaryMax: 250000,
    },
    {
      code: 'P-JR',
      name: 'Técnico Júnior',
      level: 'JUNIOR',
      dept: 'OPS',
      salaryMin: 300000,
      salaryMax: 450000,
    },
    {
      code: 'P-MID',
      name: 'Analista',
      level: 'MID',
      dept: 'COM',
      salaryMin: 500000,
      salaryMax: 750000,
    },
    {
      code: 'P-SR',
      name: 'Engenheiro Sénior',
      level: 'SENIOR',
      dept: 'ENG',
      salaryMin: 800000,
      salaryMax: 1200000,
    },
    {
      code: 'P-LEAD',
      name: 'Líder de Equipa',
      level: 'LEAD',
      dept: 'ENG',
      salaryMin: 1300000,
      salaryMax: 1800000,
    },
    {
      code: 'P-MGR',
      name: 'Gestor de Departamento',
      level: 'MANAGER',
      dept: 'OPS',
      salaryMin: 1900000,
      salaryMax: 2600000,
    },
    {
      code: 'P-DIR',
      name: 'Director',
      level: 'DIRECTOR',
      dept: 'RH',
      salaryMin: 2800000,
      salaryMax: 4000000,
    },
    {
      code: 'P-EXEC',
      name: 'Administrador Executivo',
      level: 'EXECUTIVE',
      dept: 'COM',
      salaryMin: 4500000,
      salaryMax: 7000000,
    },
  ] as const;

  // Position não tem campo @unique além do id — upsert por nome não é possível.
  // Cria só o que ainda não existir (idempotência por nome).
  for (const p of positions) {
    const existing = await prisma.position.findFirst({ where: { name: p.name } });
    if (existing) continue;
    await prisma.position.create({
      data: {
        code: p.code,
        name: p.name,
        level: p.level,
        departmentId: deptMap[p.dept].id,
        salaryMin: p.salaryMin,
        salaryMax: p.salaryMax,
        headcountPlanned: 1,
      },
    });
  }
  console.log('✅ Cargos criados:', positions.map(p => p.name).join(', '));
}

// Catálogo de cargos do módulo career-plans (tabela CareerRole, distinta de
// Position). Sem isto GET /career-plans/roles devolve [] e o Simulador de
// Carreira desse módulo (career-plans/SimulateModal) fica com o <Select> de
// "Cargo Alvo" vazio — impossível simular. Mesmo padrão de Position/career.
// CareerRole não tem @unique além do id → idempotência por (name, department).
async function seedCareerRoles(prisma: PrismaClient) {
  const roles = [
    {
      name: 'Analista Júnior',
      department: 'Engenharia',
      seniority: 'JUNIOR',
      level: 1,
      salaryMin: 300000,
      salaryMax: 450000,
    },
    {
      name: 'Analista',
      department: 'Engenharia',
      seniority: 'MID',
      level: 2,
      salaryMin: 500000,
      salaryMax: 750000,
    },
    {
      name: 'Analista Sénior',
      department: 'Engenharia',
      seniority: 'SENIOR',
      level: 3,
      salaryMin: 800000,
      salaryMax: 1200000,
    },
    {
      name: 'Líder de Equipa',
      department: 'Engenharia',
      seniority: 'LEAD',
      level: 4,
      salaryMin: 1300000,
      salaryMax: 1800000,
    },
    {
      name: 'Gestor de Recursos Humanos',
      department: 'Recursos Humanos',
      seniority: 'MANAGER',
      level: 5,
      salaryMin: 1900000,
      salaryMax: 2600000,
    },
    {
      name: 'Gestor Comercial',
      department: 'Comercial',
      seniority: 'MANAGER',
      level: 5,
      salaryMin: 1900000,
      salaryMax: 2600000,
    },
    {
      name: 'Director de Operações',
      department: 'Operações',
      seniority: 'DIRECTOR',
      level: 6,
      salaryMin: 2800000,
      salaryMax: 4000000,
    },
    {
      name: 'Administrador Executivo',
      department: 'Comercial',
      seniority: 'C_LEVEL',
      level: 7,
      salaryMin: 4500000,
      salaryMax: 7000000,
    },
  ] as const;

  for (const r of roles) {
    const existing = await prisma.careerRole.findFirst({
      where: { name: r.name, department: r.department },
    });
    if (existing) continue;
    await prisma.careerRole.create({
      data: {
        name: r.name,
        department: r.department,
        seniority: r.seniority,
        level: r.level,
        salaryMin: r.salaryMin,
        salaryMax: r.salaryMax,
        active: true,
      },
    });
  }
  console.log('✅ CareerRoles criados:', roles.map(r => r.name).join(', '));
}

// Banco fixo de competências de Avaliação 360º da INNOVA — os 8 critérios
// pedidos, escala 1-5 (Nunca..Sempre), cada um com os seus indicadores
// comportamentais. Idempotente (upsert por nome). Usado por
// evaluation360.service.ts#attachStandardCompetencies quando um ciclo é
// criado sem lista explícita de competências.
async function seedEvaluation360Competencies(prisma: PrismaClient) {
  const competencies = [
    {
      name: 'Liderança',
      category: 'LEADERSHIP',
      type: 'LEADERSHIP',
      indicators: ['Inspira a equipa', 'Dá feedback', 'Toma decisões', 'Desenvolve pessoas'],
    },
    {
      name: 'Comunicação',
      category: 'SOFT_SKILL',
      type: 'SOFT_SKILL',
      indicators: [
        'Comunica de forma clara',
        'Escuta activamente',
        'Adapta a comunicação ao público',
      ],
    },
    {
      name: 'Foco em Resultados',
      category: 'HARD_SKILL',
      type: 'HARD_SKILL',
      indicators: ['Cumpre objectivos', 'Assume responsabilidade', 'Procura melhoria contínua'],
    },
    {
      name: 'Trabalho em Equipa',
      category: 'SOFT_SKILL',
      type: 'SOFT_SKILL',
      indicators: ['Colabora com os colegas', 'Partilha informação', 'Resolve conflitos'],
    },
    {
      name: 'Pensamento Estratégico',
      category: 'HARD_SKILL',
      type: 'HARD_SKILL',
      indicators: [
        'Visão a médio e longo prazo',
        'Capacidade de antecipação',
        'Alinhamento com os objectivos da organização',
      ],
    },
    {
      name: 'Resiliência',
      category: 'SOFT_SKILL',
      type: 'SOFT_SKILL',
      indicators: [
        'Gestão de pressão',
        'Adaptação perante mudanças',
        'Capacidade de manter o foco',
      ],
    },
    {
      name: 'Inovação',
      category: 'HARD_SKILL',
      type: 'HARD_SKILL',
      indicators: ['Geração de novas ideias', 'Abertura a novas abordagens', 'Melhoria contínua'],
    },
    {
      name: 'Bem-estar e Disciplina',
      category: 'SOFT_SKILL',
      type: 'VITALITY',
      indicators: [
        'Gestão de stress',
        'Equilíbrio emocional',
        'Contributo para um ambiente de trabalho positivo',
        'Cumprimento de prazos',
        'Pontualidade',
        'Cumprimento de normas e procedimentos',
        'Responsabilidade',
      ],
    },
  ] as const;

  for (const c of competencies) {
    const competency = await prisma.competency.upsert({
      where: { name: c.name },
      update: {},
      create: {
        name: c.name,
        category: c.category as any,
        type: c.type as any,
        isGlobal: true,
        scaleMin: 1,
        scaleMax: 5,
      },
    });
    for (const [index, description] of c.indicators.entries()) {
      const existing = await prisma.competencyIndicator.findFirst({
        where: { competencyId: competency.id, description },
      });
      if (existing) continue;
      await prisma.competencyIndicator.create({
        data: { competencyId: competency.id, level: index + 1, description },
      });
    }
  }
  console.log(
    '✅ Competências de Avaliação 360º criadas:',
    competencies.map(c => c.name).join(', '),
  );
}

// Banco curado de competências para o selector "Competência" do modal
// "Dar Feedback" (Feedback Contínuo, separador Feedback da Avaliação 360º —
// ver GiveFeedbackModal.tsx). É um subconjunto diferente do banco formal de
// avaliação 360º (seedEvaluation360Competencies): reutiliza pelo nome as 3
// competências que já existem nos dois (Comunicação, Trabalho em Equipa,
// Liderança) e adiciona as restantes 6, todas marcadas com tags: ['FEEDBACK']
// para GET /evaluation360/competencies?tag=FEEDBACK as devolver sem misturar
// com o banco inteiro usado pelos ciclos formais.
async function seedFeedbackTagCompetencies(prisma: PrismaClient) {
  const names = [
    'Comunicação',
    'Trabalho em Equipa',
    'Liderança',
    'Orientação para resultados',
    'Orientação para o cliente',
    'Pensamento e resolução de problemas',
    'Adaptabilidade',
    'Profissionalismo',
    'Competências digitais',
  ];

  for (const name of names) {
    await prisma.competency.upsert({
      where: { name },
      update: { tags: { set: ['FEEDBACK'] } },
      create: {
        name,
        category: 'SOFT_SKILL',
        type: 'BEHAVIORAL',
        isGlobal: true,
        scaleMin: 1,
        scaleMax: 5,
        tags: ['FEEDBACK'],
      },
    });
  }
  console.log('✅ Banco de competências do Feedback Contínuo marcado:', names.join(', '));
}

// Biblioteca base de critérios do módulo Avaliação (separador "Critérios" e
// selector "Critérios e pesos" do Novo Modelo). Idempotente por nome: não
// duplica nem sobrescreve critérios já criados/editados pelo RH.
async function seedEvaluationCriteria(prisma: PrismaClient, createdById: number) {
  const base: Array<[string, string, string, string]> = [
    ['Orientação para Resultados', 'Resultados', 'Cumpre metas e prazos e assume a responsabilidade pelos resultados.', 'RESULTADOS'],
    ['Qualidade do Trabalho', 'Critérios de desempenho', 'Entrega trabalho rigoroso, completo e com poucos erros.', 'QUALIDADE'],
    ['Produtividade', 'Critérios de desempenho', 'Gere bem o tempo e entrega o volume de trabalho esperado.', 'PRODUTIVIDADE'],
    ['Comunicação', 'Competências comportamentais', 'Comunica de forma clara, respeitosa e atempada.', 'COMUNICACAO'],
    ['Trabalho em Equipa', 'Competências comportamentais', 'Colabora ativamente e partilha conhecimento com os colegas.', 'EQUIPA'],
    ['Orientação para o Cliente', 'Competências comportamentais', 'Procura compreender e satisfazer as necessidades do cliente interno e externo.', 'CLIENTE'],
    ['Resolução de Problemas', 'Competências comportamentais', 'Analisa situações, propõe soluções e toma iniciativa.', 'PROBLEMAS'],
    ['Adaptabilidade', 'Competências comportamentais', 'Adapta-se a mudanças e novos contextos com facilidade.', 'ADAPTABILIDADE'],
    ['Conhecimento Técnico', 'Competências técnicas', 'Domina as ferramentas e os conhecimentos exigidos pela função.', 'TECNICO'],
    ['Competências Digitais', 'Competências técnicas', 'Usa com eficácia as ferramentas digitais do trabalho.', 'DIGITAL'],
    ['Profissionalismo e Valores', 'Valores', 'Atua com ética, assiduidade e de acordo com os valores da empresa.', 'VALORES'],
    ['Liderança', 'Liderança', 'Inspira, orienta e desenvolve as pessoas da equipa.', 'LIDERANCA'],
  ];
  for (const [name, category, description, code] of base) {
    const exists = await prisma.evaluationCriteria.findFirst({
      where: { name: { equals: name, mode: 'insensitive' }, deletedAt: null },
      select: { id: true },
    });
    if (exists) continue;
    await prisma.evaluationCriteria.create({
      data: { name, category, description, code, weight: 1, createdById },
    });
  }
  console.log('✅ Biblioteca base de critérios de avaliação garantida');
}

async function main() {
  console.log('🌱 A iniciar seed...');

  // 1. Criar roles necessárias
  // Todos os papéis referenciados em @Roles(...) têm de existir aqui, senão os
  // endpoints protegidos por eles ficam inacessíveis (ninguém os tem na BD).
  const roleNames = [
    'ADMIN',
    'RH',
    'GESTOR',
    'COLABORADOR',
    'LIDER',
    'DIRECTOR',
    'AUDITOR',
    'INSTRUCTOR',
    'INSTRUCTOR_EXTERNO',
  ];
  const roleMap: Record<string, any> = {};

  for (const name of roleNames) {
    const role = await prisma.role.upsert({
      where: { name },
      update: { code: name },
      create: { name, code: name },
    });
    roleMap[name] = role;
  }
  console.log('✅ Roles criadas:', roleNames.join(', '));

  // 2. Criar / actualizar utilizador admin com role ADMIN
  const adminPassword = await hashPassword(resolveAdminPassword());
  const admin = await prisma.user.upsert({
    where: { email: 'admin@innova.com' },
    update: { roleId: roleMap['ADMIN'].id },
    create: {
      fullName: 'Administrador',
      email: 'admin@innova.com',
      password: adminPassword,
      active: true,
      roleId: roleMap['ADMIN'].id,
      accountStatus: 'PENDING', // A2-8: força troca de senha no 1º login
    },
  });
  console.log('✅ Admin criado/actualizado:', admin.email, '→ role ADMIN');

  // 3. Criar utilizador employee para testes Bruno
  if (!IS_PROD) {
    const employeePassword = await hashPassword('Employee@1234');
    const employee = await prisma.user.upsert({
      where: { email: 'test.employee@innova-test.com' },
      update: { roleId: roleMap['COLABORADOR'].id },
      create: {
        fullName: 'Test Employee',
        email: 'test.employee@innova-test.com',
        password: employeePassword,
        active: true,
        roleId: roleMap['COLABORADOR'].id,
        accountStatus: 'PENDING', // A2-8: força troca de senha no 1º login
      },
    });
    console.log('✅ Employee criado/actualizado:', employee.email, '→ role COLABORADOR');
  }

  // 4. Criar tipos de licença (LeaveTypeConfig) — catálogo de configuração do
  // módulo de Gestão de Ausências. Sem isto GET /leave/types devolve [] e o
  // wizard "Solicitar Licença" (NewLeaveModal) fica preso no Passo 1: não há
  // nada para seleccionar e o botão "Continuar" nunca deixa de estar
  // desactivado (disabled={step === 1 && !form.leaveTypeCode}).
  const leaveTypes = [
    {
      code: 'VACATION',
      name: 'Férias',
      description: 'Férias anuais remuneradas',
      category: 'STATUTORY',
      color: '#3B82F6',
      icon: 'Umbrella',
      isPaid: true,
      annualLimit: 22,
      allowCarryOver: true,
      carryOverLimit: null, // todos os dias não gozados transitam (gozo até 31/03)
      minNoticeDays: 0,
    },
    {
      code: 'SICK',
      name: 'Baixa Médica',
      description: 'Ausência por doença, com justificação médica',
      category: 'MEDICAL',
      color: '#EF4444',
      icon: 'Stethoscope',
      isPaid: true,
      requiresDocument: true,
      isSensitive: true,
      requiresPayrollValidation: true,
      minNoticeDays: 0,
    },
    {
      code: 'MATERNITY',
      name: 'Licença de Maternidade',
      description: 'Licença parental inicial da mãe',
      category: 'FAMILY',
      color: '#EC4899',
      icon: 'Baby',
      isPaid: true,
      annualLimit: 120,
      requiresDocument: true,
      isSensitive: true,
      requiresPayrollValidation: true,
      minNoticeDays: 0,
    },
    {
      code: 'PATERNITY',
      name: 'Licença de Paternidade',
      description: 'Licença parental inicial do pai',
      category: 'FAMILY',
      color: '#8B5CF6',
      icon: 'Baby',
      isPaid: true,
      annualLimit: 28,
      requiresDocument: true,
      isSensitive: true,
      requiresPayrollValidation: true,
      minNoticeDays: 0,
    },
    {
      code: 'BEREAVEMENT',
      name: 'Luto',
      description: 'Falecimento de familiar',
      category: 'FAMILY',
      color: '#6B7280',
      icon: 'HeartCrack',
      isPaid: true,
      annualLimit: 5,
      requiresDocument: true,
      minNoticeDays: 0,
    },
    {
      code: 'JUSTIFIED_ABSENCE',
      name: 'Ausência Justificada',
      description:
        'Ausência justificada não coberta por outro tipo (ex: consulta médica, assuntos pessoais pontuais)',
      category: 'OTHER',
      color: '#0EA5E9',
      icon: 'FileCheck',
      isPaid: true,
      annualLimit: 6,
      minNoticeDays: 0,
    },
    {
      code: 'UNJUSTIFIED_ABSENCE',
      name: 'Ausência Injustificada',
      description:
        'Ausência registada sem justificação — impacto disciplinar/salarial a tratar caso a caso',
      category: 'DISCIPLINARY',
      color: '#DC2626',
      icon: 'AlertTriangle',
      isPaid: false,
      requiresPayrollValidation: true,
      minNoticeDays: 0,
    },
    {
      code: 'PUBLIC_DUTY',
      name: 'Dever Cívico',
      description: 'Convocatória oficial (júri, eleições, testemunho em tribunal, serviço militar)',
      category: 'OTHER',
      color: '#7C3AED',
      icon: 'Landmark',
      isPaid: true,
      minNoticeDays: 3,
    },
    {
      code: 'TRAINING',
      name: 'Formação',
      description: 'Ausência para formação/certificação profissional',
      category: 'TRAINING',
      color: '#F59E0B',
      icon: 'GraduationCap',
      isPaid: true,
      minNoticeDays: 5,
    },
    {
      code: 'UNPAID',
      name: 'Licença sem Vencimento',
      description: 'Ausência não remunerada, sujeita a aprovação',
      category: 'UNPAID',
      color: '#94A3B8',
      icon: 'CalendarOff',
      isPaid: false,
      requiresPayrollValidation: true,
      minNoticeDays: 15,
    },
    {
      code: 'OTHER',
      name: 'Outra',
      description: 'Outro tipo de ausência não coberto acima',
      category: 'OTHER',
      color: '#64748B',
      icon: 'MoreHorizontal',
      isPaid: false,
      requiresPayrollValidation: true,
      minNoticeDays: 0,
    },
  ];

  for (const lt of leaveTypes) {
    await prisma.leaveTypeConfig.upsert({
      where: { code: lt.code },
      update: {},
      create: lt,
    });
  }
  console.log('✅ Tipos de licença criados:', leaveTypes.map(l => l.code).join(', '));

  await seedOrgStructure(prisma);

  await seedCareerRoles(prisma);

  await seedPayroll(prisma);

  await seedEvaluation360Competencies(prisma);

  await seedFeedbackTagCompetencies(prisma);

  await seedEvaluationCriteria(prisma, admin.id);

  // docs/roi-impact.md §4 — modelo de avaliação por omissão do sistema
  // (Kirkpatrick 4 níveis + extensão Phillips). Sem @@unique em
  // RoiEvaluationModel.name (não é um campo de negócio único, só o modelo
  // "de sistema" que aqui se semeia é), por isso findFirst+create em vez de
  // upsert — reexecutar o seed não deve duplicar nem apagar edições do RH.
  const defaultRoiModel = await prisma.roiEvaluationModel.findFirst({
    where: { name: 'Kirkpatrick + Phillips (padrão)' },
  });
  if (!defaultRoiModel) {
    await prisma.roiEvaluationModel.create({
      data: {
        name: 'Kirkpatrick + Phillips (padrão)',
        description:
          'Modelo de 5 níveis recomendado pelo spec: Reação/Aprendizagem/Comportamento ' +
          'obrigatórios para todas as formações; Resultados/ROI só acima do limiar de ' +
          'custo/criticidade (ver Configurações).',
        levels: [
          { level: 1, name: 'Reação', mandatory: true, weight: 10 },
          { level: 2, name: 'Aprendizagem', mandatory: true, weight: 20 },
          { level: 3, name: 'Comportamento', mandatory: true, weight: 25 },
          { level: 4, name: 'Resultados', mandatory: false, weight: 25 },
          { level: 5, name: 'ROI', mandatory: false, weight: 20 },
        ],
        createdById: admin.id,
      },
    });
    console.log('✅ Modelo de avaliação padrão criado: Kirkpatrick + Phillips');
  }

  // Modelo Phillips ROI autónomo — oferecido na lista "Modelo de avaliação"
  // da Nova Análise de ROI. Mesmo padrão findFirst+create (sem @@unique).
  const phillipsRoiModel = await prisma.roiEvaluationModel.findFirst({
    where: { name: 'Phillips ROI' },
  });
  if (!phillipsRoiModel) {
    await prisma.roiEvaluationModel.create({
      data: {
        name: 'Phillips ROI',
        description:
          'Metodologia Phillips: converte os resultados em valor monetário, isola o ' +
          'efeito da iniciativa e compara benefícios líquidos com custos totais (ROI %, BCR, payback).',
        levels: [
          { level: 1, name: 'Reação', mandatory: true, weight: 10 },
          { level: 2, name: 'Aprendizagem', mandatory: true, weight: 15 },
          { level: 3, name: 'Aplicação', mandatory: true, weight: 20 },
          { level: 4, name: 'Impacto no negócio', mandatory: true, weight: 25 },
          { level: 5, name: 'ROI', mandatory: true, weight: 30 },
        ],
        createdById: admin.id,
      },
    });
    console.log('✅ Modelo de avaliação criado: Phillips ROI');
  }

  // docs/roi-impact.md §6 — biblioteca central de KPIs, exemplos do spec.
  // `code` é @unique, por isso upsert directo (reexecutar o seed não deve
  // duplicar nem apagar edições do RH nos campos não semeados aqui).
  const defaultKpis = [
    {
      code: 'TURNOVER_VOLUNTARIO',
      name: 'Taxa de rotatividade voluntária',
      category: 'PESSOAS' as const,
      unit: '%',
      formula: '(Saídas voluntárias ÷ Efetivo médio) × 100',
      frequency: 'MENSAL' as const,
      description: 'Percentagem de colaboradores que saem da empresa por iniciativa própria.',
    },
    {
      code: 'CUSTO_SUBSTITUICAO_SAIDA',
      name: 'Custo de substituição por saída',
      category: 'FINANCEIRO' as const,
      unit: 'AOA',
      formula: 'Custo de recrutamento + integração + perda de produtividade até substituição',
      frequency: 'TRIMESTRAL' as const,
      description: 'Custo médio de substituir um colaborador que saiu.',
    },
    {
      code: 'PRODUTIVIDADE_COLABORADOR',
      name: 'Produtividade por colaborador',
      category: 'PRODUTIVIDADE' as const,
      unit: 'output/colaborador',
      formula: 'Output total ÷ Nº de colaboradores',
      frequency: 'MENSAL' as const,
      description: 'Output médio gerado por colaborador no período.',
    },
    {
      code: 'TAXA_PROMOCAO_INTERNA',
      name: 'Taxa de promoção interna',
      category: 'PESSOAS' as const,
      unit: '%',
      formula: '(Promoções internas ÷ Vagas preenchidas) × 100',
      frequency: 'TRIMESTRAL' as const,
      description: 'Percentagem de vagas preenchidas por promoção interna vs. contratação externa.',
    },
    {
      code: 'TEMPO_PRODUTIVIDADE_PLENA',
      name: 'Tempo médio até produtividade plena (onboarding)',
      category: 'PRODUTIVIDADE' as const,
      unit: 'dias',
      formula: 'Média de dias entre admissão e produtividade plena',
      frequency: 'MENSAL' as const,
      dataSource: 'Onboarding',
      description: 'Tempo médio até um novo colaborador atingir produtividade plena.',
    },
    {
      code: 'CONCLUSAO_FORMACAO_OBRIGATORIA',
      name: 'Taxa de conclusão de formação obrigatória',
      category: 'QUALIDADE' as const,
      unit: '%',
      formula: '(Formações obrigatórias concluídas ÷ Formações obrigatórias atribuídas) × 100',
      frequency: 'MENSAL' as const,
      dataSource: 'Formações e cursos',
      description: 'Conformidade com formações de carácter obrigatório.',
    },
    {
      code: 'CUSTO_HORA_FORMACAO',
      name: 'Custo por hora de formação',
      category: 'FINANCEIRO' as const,
      unit: 'AOA/hora',
      formula: 'Custo total da formação ÷ Total de horas de formação',
      frequency: 'MENSAL' as const,
      dataSource: 'Custos e investimento',
      description: 'Custo médio de cada hora de formação ministrada.',
    },
    {
      code: 'NPS_INTERNO',
      name: 'NPS interno',
      category: 'CLIENTE' as const,
      unit: 'pontos',
      formula: '% Promotores − % Detratores',
      frequency: 'SEMESTRAL' as const,
      description: 'Net Promoter Score interno (satisfação/engagement do colaborador).',
    },
    {
      code: 'TAXA_ABSENTISMO',
      name: 'Taxa de absentismo',
      category: 'PESSOAS' as const,
      unit: '%',
      formula: '(Dias de ausência ÷ Dias úteis totais) × 100',
      frequency: 'MENSAL' as const,
      dataSource: 'Assiduidade',
      description: 'Percentagem de dias úteis perdidos por ausência.',
    },
    {
      code: 'TAXA_ACIDENTES_TRABALHO',
      name: 'Taxa de acidentes de trabalho',
      category: 'SEGURANCA' as const,
      unit: 'acidentes/1000 colaboradores',
      formula: '(Nº de acidentes ÷ Efetivo) × 1000',
      frequency: 'TRIMESTRAL' as const,
      description: 'Frequência de acidentes de trabalho por 1000 colaboradores.',
    },
  ];

  for (const kpi of defaultKpis) {
    await prisma.kpiDefinition.upsert({
      where: { code: kpi.code },
      update: {},
      create: { ...kpi, createdById: admin.id },
    });
  }
  console.log('✅ Biblioteca de KPIs padrão criada:', defaultKpis.map(k => k.code).join(', '));

  console.log('🎉 Seed concluído!');
}

main()
  .catch(e => {
    console.error('❌ Erro:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
