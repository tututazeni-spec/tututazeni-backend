// prisma/seed-ai-smoke.ts
// Cenário completo para o smoke das abas de IA (módulo 16): 1 chefia + 8 colaboradores
// com competências, plano de carreira, avaliações, objectivos, feedback e matrículas.
// Só e-mails @innova-test.com. Idempotente. NÃO usar em produção.
// Correr: npx ts-node prisma/seed-ai-smoke.ts

import * as dotenv from 'dotenv';
dotenv.config({ path: '.env' });

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { hashPassword } from '../src/common/security/password-hasher';

if (process.env.NODE_ENV === 'production') {
  console.error('❌ Seed de teste: não pode correr com NODE_ENV=production.');
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg(new Pool({ connectionString: process.env.DATABASE_URL })),
} as never);

const PASSWORD = 'LoadTest@2024';
const SKILLS: Array<{ name: string; type: 'TECHNICAL' | 'BEHAVIORAL' | 'LEADERSHIP' | 'TOOL' }> = [
  { name: 'Excel Avançado', type: 'TOOL' },
  { name: 'SQL', type: 'TECHNICAL' },
  { name: 'Comunicação', type: 'BEHAVIORAL' },
  { name: 'Liderança de Equipas', type: 'LEADERSHIP' },
  { name: 'Gestão de Projectos', type: 'TECHNICAL' },
  { name: 'Python', type: 'TECHNICAL' },
];
// Funções de carreira existentes (Engenharia): 2 Analista → 3 Analista Sénior → 4 Líder de Equipa
const ROLE_CURRENT = 2;
const ROLE_TARGET = 3;
const ROLE_TARGET2 = 4;
// Requisitos por função: [skill, nível exigido, obrigatória]
const REQUIREMENTS: Record<number, Array<[string, number, boolean]>> = {
  [ROLE_TARGET]: [
    ['Excel Avançado', 4, true],
    ['SQL', 4, true],
    ['Comunicação', 3, false],
  ],
  [ROLE_TARGET2]: [
    ['Liderança de Equipas', 4, true],
    ['Gestão de Projectos', 3, true],
    ['Comunicação', 4, false],
  ],
};

async function main(): Promise<void> {
  const tenant = await prisma.aiSettings.findFirst({ select: { tenantId: true } });
  if (!tenant) throw new Error('Sem AiSettings: abra primeiro /ai-hr/settings para criar o tenant.');
  const tenantId = tenant.tenantId;
  const hash = await hashPassword(PASSWORD);

  const roleOf = async (name: string) =>
    prisma.role.upsert({ where: { name }, update: {}, create: { name, description: name } });
  const lider = await roleOf('LIDER');
  const colab = await roleOf('COLABORADOR');

  const dept = await prisma.department.upsert({
    where: { code: 'DEPT-AI-SMOKE' },
    update: {},
    create: { code: 'DEPT-AI-SMOKE', name: 'Departamento Smoke IA' },
  });

  const hire = new Date();
  hire.setFullYear(hire.getFullYear() - 3);

  const mkUser = async (email: string, fullName: string, roleId: number, managerId?: number) =>
    prisma.user.upsert({
      where: { email },
      update: { password: hash, roleId, departmentId: dept.id, managerId: managerId ?? null },
      create: {
        email,
        fullName,
        password: hash,
        roleId,
        departmentId: dept.id,
        managerId: managerId ?? null,
        hireDate: hire,
        active: true,
        accountStatus: 'ACTIVE',
      },
    });

  const boss = await mkUser('ai.smoke.lider@innova-test.com', 'Chefia Smoke IA', lider.id);
  const people = [];
  for (let i = 1; i <= 8; i++) {
    people.push(
      await mkUser(`ai.smoke.colab${i}@innova-test.com`, `Colaborador Smoke IA ${i}`, colab.id, boss.id),
    );
  }
  console.log(`✅ Chefia ${boss.id} e ${people.length} colaboradores`);

  // Competências
  const skillId: Record<string, number> = {};
  for (const s of SKILLS) {
    const row = await prisma.skill.upsert({
      where: { name: s.name },
      update: { active: true },
      create: { name: s.name, type: s.type, active: true },
    });
    skillId[s.name] = row.id;
  }

  // Requisitos por função (matriz própria por função)
  for (const [roleIdStr, reqs] of Object.entries(REQUIREMENTS)) {
    const roleId = Number(roleIdStr);
    const matrix = await prisma.roleSkillMatrix.upsert({
      where: { roleCode: `AISMOKE-ROLE-${roleId}` },
      update: {},
      create: { roleCode: `AISMOKE-ROLE-${roleId}`, department: 'Engenharia' },
    });
    for (const [name, level, mandatory] of reqs) {
      await prisma.roleSkillRequirement.upsert({
        where: { matrixId_skillId: { matrixId: matrix.id, skillId: skillId[name] } },
        update: { careerRoleId: roleId, requiredLevel: level, mandatory },
        create: {
          matrixId: matrix.id,
          skillId: skillId[name],
          careerRoleId: roleId,
          requiredLevel: level,
          mandatory,
        },
      });
    }
  }
  for (const [from, to] of [
    [ROLE_CURRENT, ROLE_TARGET],
    [ROLE_TARGET, ROLE_TARGET2],
  ]) {
    await prisma.progressionRule.upsert({
      where: { fromRoleId_toRoleId: { fromRoleId: from, toRoleId: to } },
      update: { active: true },
      create: { fromRoleId: from, toRoleId: to, minMonthsInRole: 12, active: true },
    });
  }

  // Ciclos de avaliação
  const cycles = [];
  for (const [name, y] of [['Avaliação anual 2024 (smoke IA)', 2024], ['Avaliação anual 2025 (smoke IA)', 2025]] as const) {
    const found = await prisma.performanceCycle.findFirst({ where: { name } });
    cycles.push(
      found ??
        (await prisma.performanceCycle.create({
          data: { name, type: 'ANNUAL', status: 'CLOSED', startDate: new Date(y, 0, 1), endDate: new Date(y, 11, 31) },
        })),
    );
  }

  const courses = await prisma.course.findMany({ select: { id: true }, orderBy: { id: 'asc' }, take: 3 });

  // Dados por colaborador
  let n = 0;
  for (const p of people) {
    n++;
    const base = 2.6 + (n % 5) * 0.4; // 2.6 … 4.2
    // Competências (4 por pessoa, níveis variados)
    const levels: Array<[string, number]> = [
      ['Excel Avançado', 2 + (n % 3)],
      ['SQL', 2 + ((n + 1) % 3)],
      ['Comunicação', 3 + (n % 2)],
      ['Gestão de Projectos', 1 + (n % 3)],
    ];
    for (const [name, lvl] of levels) {
      await prisma.legacyEmployeeSkill.upsert({
        where: { userId_skillId: { userId: p.id, skillId: skillId[name] } },
        update: { currentLevel: lvl },
        create: { userId: p.id, skillId: skillId[name], currentLevel: lvl, source: 'MANAGER', assessedAt: new Date() },
      });
    }
    // Plano de carreira
    const plan = await prisma.userCareerPlan.findFirst({ where: { userId: p.id, title: 'Plano smoke IA' } });
    if (!plan) {
      await prisma.userCareerPlan.create({
        data: {
          userId: p.id,
          title: 'Plano smoke IA',
          status: 'ACTIVE',
          currentRoleId: ROLE_CURRENT,
          targetRoleId: ROLE_TARGET,
          activatedAt: new Date(),
        },
      });
    }
    // Opt-in de IA para carreira e talento (os 4 primeiros partilham com a chefia)
    await prisma.aiCareerPreference.upsert({
      where: { tenantId_userId: { tenantId, userId: p.id } },
      update: { optedIn: true, shareWithManager: n <= 4 },
      create: {
        tenantId,
        userId: p.id,
        optedIn: true,
        optedInAt: new Date(),
        shareWithManager: n <= 4,
        sharedAt: n <= 4 ? new Date() : null,
      },
    });
    // Avaliações: 2 ciclos × (SELF + MANAGER), pontuações a subir
    for (let c = 0; c < cycles.length; c++) {
      for (const type of ['SELF', 'MANAGER'] as const) {
        const score = Math.min(5, Math.round((base + c * 0.3 + (type === 'SELF' ? 0.2 : 0)) * 10) / 10);
        await prisma.performanceReview.upsert({
          where: { userId_cycleId_type: { userId: p.id, cycleId: cycles[c].id, type } },
          update: {},
          create: {
            userId: p.id,
            cycleId: cycles[c].id,
            reviewerId: type === 'MANAGER' ? boss.id : p.id,
            type,
            status: 'FINALIZED',
            score,
            potentialScore: 2 + (n % 3),
            feedback: 'Avaliação de teste (smoke IA).',
            submittedAt: new Date(),
          },
        });
      }
      const hasGoals = await prisma.performanceGoal.count({ where: { userId: p.id, cycleId: cycles[c].id } });
      if (!hasGoals) {
        await prisma.performanceGoal.createMany({
          data: [
            { userId: p.id, cycleId: cycles[c].id, title: 'Reduzir tempo de resposta', targetValue: 100, currentValue: 60 + n * 5, progress: 60 + n * 5, weight: 50 },
            { userId: p.id, cycleId: cycles[c].id, title: 'Concluir formação anual', targetValue: 100, currentValue: 90, progress: 90, weight: 50 },
          ],
        });
      }
    }
    const hasFb = await prisma.continuousFeedback.count({ where: { userId: p.id, giverId: boss.id } });
    if (!hasFb) {
      await prisma.continuousFeedback.create({
        data: { giverId: boss.id, userId: p.id, cycleId: cycles[1].id, type: 'PRAISE', message: 'Bom trabalho em equipa e boa comunicação.' },
      });
    }
    // Matrículas concluídas
    for (const c of courses) {
      await prisma.enrollment.upsert({
        where: { courseId_userId: { courseId: c.id, userId: p.id } },
        update: {},
        create: { courseId: c.id, userId: p.id, status: 'COMPLETED', completedAt: new Date() },
      });
    }
  }
  console.log('✅ Competências, planos, opt-in, avaliações, objectivos, feedback e matrículas criados');

  // Recrutamento: vaga + etapas + candidato + candidatura + entrevista com notas
  // (necessário para exercitar /ai-hr/recruitment/message-draft e /interview-summary)
  const vacancy = await prisma.vacancy.upsert({
    where: { tenantId_code: { tenantId, code: 'AISMOKE-VAC-1' } },
    update: {},
    create: {
      tenantId,
      code: 'AISMOKE-VAC-1',
      title: 'Analista de Dados (smoke IA)',
      description: 'Vaga de teste para o smoke das abas de IA.',
      status: 'PUBLISHED',
      publishedAt: new Date(),
      createdById: boss.id,
    },
  });
  const stageDefs: Array<[string, string, number, 'NEW' | 'HR_INTERVIEW']> = [
    ['new', 'Novas candidaturas', 1, 'NEW'],
    ['hr_interview', 'Entrevista RH', 2, 'HR_INTERVIEW'],
  ];
  const stages = [];
  for (const [key, name, order, kind] of stageDefs) {
    stages.push(
      await prisma.applicationStage.upsert({
        where: { tenantId_vacancyId_key: { tenantId, vacancyId: vacancy.id, key } },
        update: {},
        create: { tenantId, vacancyId: vacancy.id, key, name, order, kind },
      }),
    );
  }
  const candidate = await prisma.candidate.upsert({
    where: { tenantId_email: { tenantId, email: 'ai.smoke.candidato@innova-test.com' } },
    update: {},
    create: {
      tenantId,
      fullName: 'Candidato Smoke IA',
      email: 'ai.smoke.candidato@innova-test.com',
      headline: 'Analista de dados',
      skills: ['SQL', 'Excel Avançado'],
      source: 'MANUAL',
    },
  });
  const application = await prisma.jobApplication.upsert({
    where: { vacancyId_candidateId: { vacancyId: vacancy.id, candidateId: candidate.id } },
    update: { stageId: stages[1].id },
    create: { tenantId, vacancyId: vacancy.id, candidateId: candidate.id, stageId: stages[1].id },
  });
  let interview = await prisma.recruitmentInterview.findFirst({
    where: { applicationId: application.id },
  });
  if (!interview) {
    interview = await prisma.recruitmentInterview.create({
      data: {
        tenantId,
        applicationId: application.id,
        type: 'HR',
        mode: 'PHONE',
        scheduledAt: new Date(),
        status: 'COMPLETED',
        createdById: boss.id,
        notes:
          'O candidato mostrou boa comunicação e domínio de SQL. Tem dois anos de experiência em análise de dados e disponibilidade imediata. Pouca experiência a liderar equipas.',
      },
    });
  }
  console.log(`✅ Recrutamento: vaga ${vacancy.id}, candidatura ${application.id}, entrevista ${interview.id}`);

  console.log(
    JSON.stringify({
      bossId: boss.id,
      peopleIds: people.map(x => x.id),
      cycleIds: cycles.map(c => c.id),
      skillId,
      recruitment: { vacancyId: vacancy.id, applicationId: application.id, interviewId: interview.id },
    }),
  );
}

main()
  .catch(e => {
    console.error('❌ Erro no seed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
