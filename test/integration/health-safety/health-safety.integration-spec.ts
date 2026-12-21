// Módulo 10 — Saúde, Segurança e Bem-estar contra Postgres real: separação clínica/administrativa
// (Admin/RH nunca leem dados clínicos; o médico designado sim, cifrados em repouso), riscos com
// níveis calculados, exames → aptidão, fluxo de acidentes com pré-condições, políticas com aceitação,
// inquéritos anónimos e acesso por perfil. Só o que precisa de BD real (regra 11).
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../../../src/app.module';
import { getToken } from '../helpers/auth.helper';
import { resolveDefaultTenantId } from '../../../src/common/helpers/tenant.helper';

const TEST_DB_URL = 'postgresql://postgres:postgres@127.0.0.1:5432/innova_test';
const TAG = 'INT-HS-10';

describe('Saúde, Segurança e Bem-estar (módulo 10) Integration', () => {
  let app: INestApplication;
  let adminToken: string;
  let employeeToken: string;
  let managerToken: string;
  let auditorToken: string;
  let doctorToken = '';
  const pool = new Pool({ connectionString: TEST_DB_URL });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) } as any);
  let tenantId = '';
  let employeeId = 0;
  let doctorId = 0;
  const created = {
    risks: [] as string[],
    exams: [] as string[],
    examTypeCodes: [] as string[],
    incidents: [] as string[],
    policies: [] as string[],
    surveys: [] as string[],
    lrOccurrences: [] as string[],
    events: [] as number[],
    ppeTypes: [] as string[],
    positions: [] as number[],
  };

  const call = (
    method: 'get' | 'post' | 'patch' | 'put',
    path: string,
    token: string,
  ): request.Test =>
    request(app.getHttpServer())
      [method](`/health-safety${path}`)
      .set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    adminToken = await getToken(app.getHttpServer(), 'admin');
    employeeToken = await getToken(app.getHttpServer(), 'employee');
    managerToken = await getToken(app.getHttpServer(), 'manager');
    auditorToken = await getToken(app.getHttpServer(), 'auditor');

    tenantId = await resolveDefaultTenantId(prisma as never);
    employeeId = (
      await prisma.user.findFirstOrThrow({ where: { email: 'int.employee@innova-test.com' } })
    ).id;

    // Médico do trabalho: colaborador comum a quem o módulo atribui a função clínica.
    const colab = await prisma.role.findFirstOrThrow({ where: { name: 'COLABORADOR' } });
    const email = `${TAG.toLowerCase()}.doctor@innova-test.com`;
    const doctor = await prisma.user.create({
      data: {
        email,
        fullName: `${TAG} Médico`,
        password: await bcrypt.hash('Test@1234', 10),
        roleId: colab.id,
        active: true,
        hireDate: new Date('2020-01-01'),
      },
    });
    doctorId = doctor.id;
    await prisma.hsStaff.create({
      data: { tenantId, userId: doctorId, role: 'OCCUPATIONAL_DOCTOR', createdById: doctorId },
    });
    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: 'Test@1234' })
      .expect(201);
    doctorToken = login.body.accessToken as string;
  });

  afterAll(async () => {
    // filhos antes de pais (regra 13); cada passo engole o erro (convenção do teardown)
    const quiet = (p: Promise<unknown>): Promise<unknown> => p.catch((): undefined => undefined);
    await quiet(prisma.lrOccurrence.deleteMany({ where: { id: { in: created.lrOccurrences } } }));
    await quiet(prisma.hsIncident.deleteMany({ where: { id: { in: created.incidents } } }));
    await quiet(prisma.hsExamSchedule.deleteMany({ where: { id: { in: created.exams } } }));
    await quiet(
      prisma.hsFitnessCertificate.deleteMany({ where: { userId: { in: [employeeId, doctorId] } } }),
    );
    await quiet(
      prisma.hsOccupationalRecord.deleteMany({ where: { userId: { in: [employeeId, doctorId] } } }),
    );
    await quiet(
      prisma.hsClinicalConsultation.deleteMany({
        where: { userId: { in: [employeeId, doctorId] } },
      }),
    );
    await quiet(prisma.hsExamType.deleteMany({ where: { code: { in: created.examTypeCodes } } }));
    await quiet(prisma.hsRiskAssessment.deleteMany({ where: { id: { in: created.risks } } }));
    await quiet(prisma.hsPpeAssignment.deleteMany({ where: { typeId: { in: created.ppeTypes } } }));
    await quiet(prisma.hsPpeStock.deleteMany({ where: { typeId: { in: created.ppeTypes } } }));
    await quiet(prisma.hsPpeType.deleteMany({ where: { id: { in: created.ppeTypes } } }));
    await quiet(prisma.hsKpiSnapshot.deleteMany({ where: { period: '2020-01' } }));
    await quiet(prisma.hsSafetyPolicy.deleteMany({ where: { id: { in: created.policies } } }));
    await quiet(prisma.eventParticipant.deleteMany({ where: { eventId: { in: created.events } } }));
    await quiet(prisma.event.deleteMany({ where: { id: { in: created.events } } }));
    await quiet(prisma.position.deleteMany({ where: { id: { in: created.positions } } }));
    await quiet(prisma.hsWellbeingSurvey.deleteMany({ where: { id: { in: created.surveys } } }));
    await quiet(prisma.hsStaff.deleteMany({ where: { userId: doctorId } }));
    await prisma.user.delete({ where: { id: doctorId } }).catch(() =>
      prisma.user
        .update({
          where: { id: doctorId },
          data: { active: false, email: `old.${TAG.toLowerCase()}.${doctorId}@innova-test.com` },
        })
        .catch((): undefined => undefined),
    );
    await prisma.$disconnect();
    await pool.end();
    await app.close();
  });

  // ─── Perfis e definições ───────────────────────────────────────────────────

  it('devolve as funções efetivas de cada utilizador no módulo', async () => {
    const admin = await call('get', '/settings/me', adminToken).expect(200);
    expect(admin.body).toMatchObject({ isAdmin: true, isDoctor: false });
    const doc = await call('get', '/settings/me', doctorToken).expect(200);
    expect(doc.body).toMatchObject({ isDoctor: true, isAdmin: false });
    const emp = await call('get', '/settings/me', employeeToken).expect(200);
    expect(emp.body).toMatchObject({ isAdmin: false, isDoctor: false, isManager: false });
  });

  it('só Admin/RH alteram as definições; o auditor e o colaborador não', async () => {
    await call('patch', '/settings', adminToken)
      .send({ expiryAlertDays: [30, 15, 7] })
      .expect(200);
    await call('patch', '/settings', employeeToken)
      .send({ expiryAlertDays: [1] })
      .expect(403);
    await call('patch', '/settings', auditorToken)
      .send({ expiryAlertDays: [1] })
      .expect(403);
  });

  // ─── 10.5 Riscos ───────────────────────────────────────────────────────────

  it('calcula os níveis inerente e residual a partir da escala configurada', async () => {
    const res = await call('post', '/risks', adminToken)
      .send({
        title: `Risco ${TAG}`,
        hazards: [
          {
            description: 'Trabalho em altura',
            category: 'PHYSICAL',
            inherentProb: 5,
            inherentSev: 5,
            residualProb: 2,
            residualSev: 2,
          },
        ],
      })
      .expect(201);
    created.risks.push(res.body.id as string);
    const hz = res.body.hazards[0] as {
      inherentLevel: string;
      residualLevel: string;
      inherentScore: number;
    };
    expect(hz.inherentScore).toBe(25);
    expect(hz.inherentLevel).toBe('CRITICAL');
    expect(hz.residualLevel).toBe('LOW');
  });

  it('rejeita valores fora da escala e bloqueia o auditor e o colaborador', async () => {
    const body = {
      title: `Fora ${TAG}`,
      hazards: [{ description: 'x', category: 'PHYSICAL', inherentProb: 9, inherentSev: 3 }],
    };
    await call('post', '/risks', adminToken).send(body).expect(400);
    await call('post', '/risks', auditorToken).send(body).expect(403);
    await call('post', '/risks', employeeToken).send(body).expect(403);
  });

  it('o colaborador comum não vê a gestão de riscos', async () => {
    await call('get', '/risks', employeeToken).expect(403);
    await call('get', '/risks', adminToken).expect(200);
  });

  // ─── 10.1 / 10.2 Exames e saúde ocupacional ────────────────────────────────

  it('exame agendado → só o médico regista o resultado → aptidão visível na ficha administrativa', async () => {
    const code = `AUD_${Date.now().toString(36).toUpperCase()}`;
    created.examTypeCodes.push(code);
    const type = await call('post', '/exams/types', adminToken)
      .send({ code, name: `Audiometria ${TAG}`, kind: 'PERIODIC', periodicityMonths: 12 })
      .expect(201);
    const sched = await call('post', '/exams', adminToken)
      .send({
        userId: employeeId,
        examTypeId: type.body.id,
        scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
        location: 'Clínica',
      })
      .expect(201);
    created.exams.push(sched.body.id as string);

    // duplicado do mesmo tipo em aberto
    await call('post', '/exams', adminToken)
      .send({
        userId: employeeId,
        examTypeId: type.body.id,
        scheduledAt: new Date(Date.now() + 2 * 86_400_000).toISOString(),
      })
      .expect(409);

    // Admin/RH não registam resultados clínicos
    await call('post', `/exams/${sched.body.id}/complete`, adminToken)
      .send({ fitness: 'FIT_WITH_RESTRICTIONS', clinicalSummary: 'diagnóstico secreto' })
      .expect(403);

    await call('post', `/exams/${sched.body.id}/complete`, doctorToken)
      .send({
        fitness: 'FIT_WITH_RESTRICTIONS',
        genericRestrictions: 'Evitar ruído elevado',
        clinicalSummary: 'diagnóstico secreto',
      })
      .expect(201);

    const detail = await call('get', `/occupational/${employeeId}`, adminToken).expect(200);
    expect(detail.body.record.fitness).toBe('FIT_WITH_RESTRICTIONS');
    expect(detail.body.record.genericRestrictions).toBe('Evitar ruído elevado');
    expect(detail.body.certificates).toHaveLength(1);
    expect(JSON.stringify(detail.body)).not.toContain('diagnóstico secreto');

    // o resumo clínico está cifrado em repouso
    const stored = await prisma.hsExamResult.findFirstOrThrow({
      where: { scheduleId: sched.body.id },
    });
    expect(stored.summaryEnc).toMatch(/^pii:v1:/);
    expect(stored.summaryEnc).not.toContain('diagnóstico secreto');
  });

  it('consultas clínicas: cifradas, só o médico lê e Admin/RH são bloqueados', async () => {
    await call('post', '/occupational/consultations', adminToken)
      .send({ userId: employeeId, consultedAt: new Date().toISOString(), notes: 'nota clínica' })
      .expect(403);
    await call('post', '/occupational/consultations', doctorToken)
      .send({
        userId: employeeId,
        consultedAt: new Date().toISOString(),
        notes: 'nota clínica confidencial',
      })
      .expect(201);
    const stored = await prisma.hsClinicalConsultation.findFirstOrThrow({
      where: { userId: employeeId },
    });
    expect(stored.notesEnc).toMatch(/^pii:v1:/);
    expect(stored.notesEnc).not.toContain('confidencial');

    await call('get', `/occupational/consultations/${employeeId}`, adminToken).expect(403);
    await call('get', `/occupational/consultations/${employeeId}`, employeeToken).expect(403);
    const read = await call('get', `/occupational/consultations/${employeeId}`, doctorToken).expect(
      200,
    );
    expect(read.body[0].notes).toBe('nota clínica confidencial');
  });

  it('o colaborador vê a sua aptidão mas não a de outra pessoa', async () => {
    await call('get', '/occupational/mine', employeeToken).expect(200);
    await call('get', `/occupational/${doctorId}`, employeeToken).expect(403);
  });

  // ─── 10.4 Acidentes ────────────────────────────────────────────────────────

  it('qualquer colaborador reporta; o fluxo respeita as pré-condições de encerramento', async () => {
    const rep = await call('post', '/incidents', employeeToken)
      .send({
        kind: 'LOST_TIME_ACCIDENT',
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
        location: 'Armazém',
        description: 'Queda de uma escada durante a arrumação.',
        severity: 'HIGH',
        people: [{ role: 'INJURED', userId: employeeId }],
      })
      .expect(201);
    const id = rep.body.id as string;
    created.incidents.push(id);

    // o colaborador vê o seu caso, sem lesão nem custo
    const mine = await call('get', `/incidents/${id}`, employeeToken).expect(200);
    expect(mine.body.canManage).toBe(false);
    expect(mine.body).not.toHaveProperty('cost');
    expect(mine.body).not.toHaveProperty('injuryNature');

    // só a gestão avança, e um passo de cada vez
    await call('post', `/incidents/${id}/advance`, employeeToken)
      .send({ status: 'UNDER_ANALYSIS' })
      .expect(403);
    await call('post', `/incidents/${id}/advance`, adminToken)
      .send({ status: 'INVESTIGATING' })
      .expect(400);
    await call('post', `/incidents/${id}/advance`, adminToken)
      .send({ status: 'UNDER_ANALYSIS' })
      .expect(201);

    // acidente com baixa não encerra sem investigação concluída
    await call('post', `/incidents/${id}/advance`, adminToken)
      .send({ status: 'CLOSED' })
      .expect(400);

    // ação por concluir também impede o encerramento
    await call('post', '/incidents/actions', adminToken)
      .send({
        incidentId: id,
        title: 'Instalar guarda-corpos',
        responsibleId: employeeId,
        dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      })
      .expect(201);
  });

  it('quase-acidente encerra sem investigação formal e a comunicação é registada', async () => {
    const rep = await call('post', '/incidents', employeeToken)
      .send({
        kind: 'NEAR_MISS',
        occurredAt: new Date().toISOString(),
        description: 'Pallet caiu perto de uma pessoa, sem feridos.',
      })
      .expect(201);
    const id = rep.body.id as string;
    created.incidents.push(id);
    await call('post', `/incidents/${id}/advance`, adminToken)
      .send({ status: 'CLOSED' })
      .expect(201);
    const row = await prisma.hsIncident.findUniqueOrThrow({ where: { id } });
    expect(row.status).toBe('CLOSED');
    expect(row.closedAt).not.toBeNull();
  });

  // ─── 10.3 Políticas ────────────────────────────────────────────────────────

  it('política: rascunho → revisão → publicada (só Admin/RH) → o colaborador aceita a versão', async () => {
    const code = `POL-${Date.now().toString(36).toUpperCase()}`;
    const pol = await call('post', '/safety/policies', adminToken)
      .send({ code, title: `Política ${TAG}`, kind: 'POLICY', content: 'Usar sempre o capacete.' })
      .expect(201);
    const id = pol.body.id as string;
    created.policies.push(id);

    // o colaborador não vê rascunhos
    await call('get', `/safety/policies/${id}`, employeeToken).expect(404);
    await call('post', `/safety/policies/${id}/publish`, adminToken).expect(400); // DRAFT não salta a revisão
    await call('post', `/safety/policies/${id}/review`, adminToken).expect(201);
    await call('post', `/safety/policies/${id}/publish`, adminToken).expect(201);

    const pending = await call('get', '/safety/policies/pending', employeeToken).expect(200);
    expect((pending.body as { id: string }[]).some(p => p.id === id)).toBe(true);
    await call('post', `/safety/policies/${id}/acknowledge`, employeeToken).expect(201);
    await call('post', `/safety/policies/${id}/acknowledge`, employeeToken).expect(201); // idempotente

    const report = await call('get', `/safety/policies/${id}/acknowledgements`, adminToken).expect(
      200,
    );
    expect(report.body.acknowledged).toBeGreaterThanOrEqual(1);
    const pendingAfter = await call('get', '/safety/policies/pending', employeeToken).expect(200);
    expect((pendingAfter.body as { id: string }[]).some(p => p.id === id)).toBe(false);
  });

  // ─── 10.8 Bem-estar ────────────────────────────────────────────────────────

  it('inquérito anónimo: resposta sem utilizador, uma por pessoa e resultados só acima do mínimo', async () => {
    const survey = await call('post', '/wellbeing/surveys', adminToken)
      .send({
        title: `Inquérito ${TAG}`,
        questions: [{ id: 'q1', text: 'Sinto-me bem no trabalho', scaleMax: 5 }],
      })
      .expect(201);
    const id = survey.body.id as string;
    created.surveys.push(id);
    await call('post', `/wellbeing/surveys/${id}/open`, adminToken).expect(201);

    await call('post', `/wellbeing/surveys/${id}/respond`, employeeToken)
      .send({ answers: { q1: 4 } })
      .expect(201);
    await call('post', `/wellbeing/surveys/${id}/respond`, employeeToken)
      .send({ answers: { q1: 5 } })
      .expect(409);
    await call('post', `/wellbeing/surveys/${id}/respond`, managerToken)
      .send({ answers: { q1: 9 } })
      .expect(400);

    // a resposta guardada não tem qualquer ligação ao utilizador
    const stored = await prisma.hsSurveyResponse.findFirstOrThrow({ where: { surveyId: id } });
    expect(Object.keys(stored)).not.toContain('userId');

    // só 1 resposta: abaixo do mínimo para anonimato
    const res = await call('get', `/wellbeing/surveys/${id}/results`, adminToken).expect(200);
    expect(res.body.sufficient).toBe(false);
  });

  it('pedidos de apoio são confidenciais: RH só vê contagens, só o médico lê o conteúdo', async () => {
    await call('post', '/wellbeing/support', employeeToken)
      .send({ message: 'preciso de falar com alguém' })
      .expect(201);
    await call('get', '/wellbeing/support', adminToken).expect(403);
    const counts = await call('get', '/wellbeing/support/counts', adminToken).expect(200);
    expect(counts.body.open).toBeGreaterThanOrEqual(1);
    const list = await call('get', '/wellbeing/support', doctorToken).expect(200);
    expect(
      (list.body as { message: string }[]).some(r => r.message === 'preciso de falar com alguém'),
    ).toBe(true);
    const stored = await prisma.hsSupportRequest.findFirstOrThrow({
      where: { userId: employeeId },
    });
    expect(stored.messageEnc).toMatch(/^pii:v1:/);
    await prisma.hsSupportRequest.deleteMany({ where: { userId: employeeId } });
  });

  // ─── Integrações e anexos ──────────────────────────────────────────────────

  it('fotos: o colaborador envia, reporta com o anexo e só quem pode vê-lo descarrega', async () => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const up = await request(app.getHttpServer())
      .post('/uploads')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({ fileName: 'foto.png', dataUrl: png, policy: 'ATTACHMENT', purpose: 'HS_EVIDENCE' })
      .expect(201);
    const rep = await call('post', '/incidents', employeeToken)
      .send({
        kind: 'HAZARD',
        occurredAt: new Date().toISOString(),
        description: 'Cabo elétrico solto junto à entrada.',
        photoFileIds: [up.body.id],
      })
      .expect(201);
    created.incidents.push(rep.body.id as string);
    await call('get', `/incidents/${rep.body.id}/photos/${up.body.id}`, employeeToken).expect(200);
    await call('get', `/incidents/${rep.body.id}/photos/${up.body.id}`, adminToken).expect(200);
    await call('get', `/incidents/${rep.body.id}/photos/${up.body.id}`, managerToken).expect(404);
    // o mesmo ficheiro não se reutiliza noutro registo
    await call('post', '/incidents', employeeToken)
      .send({
        kind: 'HAZARD',
        occurredAt: new Date().toISOString(),
        description: 'Segundo reporte com a mesma foto.',
        photoFileIds: [up.body.id],
      })
      .expect(409);
  });

  it('triagem «Segurança» das Relações Laborais abre a ocorrência de SST e liga as duas (uma só vez)', async () => {
    const types = await request(app.getHttpServer())
      .get('/labour-relations/occurrences/types')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const occ = await request(app.getHttpServer())
      .post('/labour-relations/occurrences')
      .set('Authorization', `Bearer ${employeeToken}`)
      .send({
        typeId: types.body[0].id,
        occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
        location: 'Cais de carga',
        severity: 'SERIOUS',
        description: 'Empilhadora a circular sem sinalização no cais.',
      })
      .expect(201);
    created.lrOccurrences.push(occ.body.id as string);
    const triage = () =>
      request(app.getHttpServer())
        .post(`/labour-relations/occurrences/${occ.body.id}/triage`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ decision: 'SAFETY', notes: 'Questão de segurança, não disciplinar.' });
    await triage().expect(201);

    const links = await prisma.lrOccurrenceLink.findMany({
      where: { occurrenceId: occ.body.id, targetType: 'HS_INCIDENT' },
    });
    expect(links).toHaveLength(1);
    const incident = await prisma.hsIncident.findUniqueOrThrow({
      where: { id: links[0].targetId },
    });
    created.incidents.push(incident.id);
    expect(incident.kind).toBe('HAZARD');
    expect(incident.severity).toBe('MEDIUM');
    expect(incident.location).toBe('Cais de carga');
  });

  it('checklist de integração: o próprio e a gestão veem; outro colaborador não', async () => {
    const mine = await call('get', `/onboarding/${employeeId}`, employeeToken).expect(200);
    expect(Array.isArray(mine.body)).toBe(true);
    await call('get', `/onboarding/${employeeId}`, adminToken).expect(200);
    await call('get', `/onboarding/${doctorId}`, employeeToken).expect(403);
  });

  it('resumo pessoal para telemóvel: só dados do próprio, sem conteúdo clínico', async () => {
    const res = await call('get', '/me/summary', employeeToken).expect(200);
    expect(res.body).toHaveProperty('upcomingExams');
    expect(res.body).toHaveProperty('policiesToRead');
    expect(JSON.stringify(res.body)).not.toContain('diagnóstico');
  });

  // ─── 10.9 Indicadores ──────────────────────────────────────────────────────

  it('indicadores: painel para Admin/RH e auditor; fechado ao colaborador', async () => {
    const q = { from: '2020-01-01', to: new Date().toISOString().slice(0, 10) };
    const dash = await call('get', '/indicators/dashboard', adminToken).query(q).expect(200);
    expect(dash.body).toHaveProperty('reactive.lostTimeAccidents');
    expect(dash.body).toHaveProperty('semaphore');
    expect(dash.body.reactive.lostTimeAccidents).toBeGreaterThanOrEqual(1);
    await call('get', '/indicators/dashboard', auditorToken).query(q).expect(200);
    await call('get', '/indicators/dashboard', employeeToken).query(q).expect(403);
    const pyramid = await call('get', '/indicators/pyramid', adminToken).query(q).expect(200);
    expect(pyramid.body).toHaveLength(4);
  });

  it('regras por cargo: o tipo de exame, o EPI e a formação definidos com cargo/risco aparecem no perfil do cargo', async () => {
    const position = await prisma.position.create({ data: { name: `${TAG} Soldador` } });
    created.positions.push(position.id);
    const code = `RULE_${Date.now().toString(36).toUpperCase()}`;
    created.examTypeCodes.push(code);
    await call('post', '/exams/types', adminToken)
      .send({
        code,
        name: `Exame ${TAG}`,
        kind: 'PERIODIC',
        periodicityMonths: 12,
        positionIds: [position.id],
        riskCategories: ['CHEMICAL'],
      })
      .expect(201);
    const ppeCode = `PPE_${Date.now().toString(36).toUpperCase()}`;
    const ppe = await call('post', '/ppe/types', adminToken)
      .send({
        code: ppeCode,
        name: `Máscara ${TAG}`,
        category: 'RESPIRATORY',
        positionIds: [position.id],
      })
      .expect(201);
    const req = await call('post', '/training/requirements', adminToken)
      .send({ name: `Formação ${TAG}`, positionIds: [position.id], blocksAssignment: true })
      .expect(201);

    const profile = await call(
      'get',
      `/occupational/position-profile/${position.id}`,
      adminToken,
    ).expect(200);
    const body = profile.body as {
      examTypes: { name: string }[];
      ppeTypes: { id: string }[];
      trainingRequirements: { id: string }[];
    };
    expect(body.examTypes.some(e => e.name === `Exame ${TAG}`)).toBe(true);
    expect(body.ppeTypes.some(e => e.id === ppe.body.id)).toBe(true);
    expect(body.trainingRequirements.some(e => e.id === req.body.id)).toBe(true);

    await prisma.hsTrainingRequirement
      .delete({ where: { id: req.body.id as string } })
      .catch((): undefined => undefined);
    await prisma.hsPpeType
      .delete({ where: { id: ppe.body.id as string } })
      .catch((): undefined => undefined);
  });

  it('plano de emergência: brigada, ponto de encontro, contacto e simulacro ligado a um Evento', async () => {
    const code = `EMG-${Date.now().toString(36).toUpperCase()}`;
    const plan = await call('post', '/safety/policies', adminToken)
      .send({
        code,
        title: `Plano ${TAG}`,
        kind: 'EMERGENCY_PLAN',
        content: 'Evacuar pelas saídas assinaladas.',
      })
      .expect(201);
    const planId = plan.body.id as string;
    created.policies.push(planId);

    // o colaborador não vê o plano em rascunho nem escreve
    await call('get', `/safety/emergency/plans/${planId}`, employeeToken).expect(403);
    await call('post', `/safety/emergency/plans/${planId}/brigade`, employeeToken)
      .send({ userId: employeeId, role: 'EVACUATION' })
      .expect(403);

    // não há simulacro de um plano por publicar
    await call('post', `/safety/emergency/plans/${planId}/drills`, adminToken)
      .send({ title: 'Cedo demais', plannedAt: new Date(Date.now() + 86_400_000).toISOString() })
      .expect(400);

    await call('post', `/safety/policies/${planId}/review`, adminToken).expect(201);
    await call('post', `/safety/policies/${planId}/publish`, adminToken).expect(201);

    await call('post', `/safety/emergency/plans/${planId}/brigade`, adminToken)
      .send({ userId: employeeId, role: 'EVACUATION' })
      .expect(201);
    await call('post', `/safety/emergency/plans/${planId}/brigade`, adminToken)
      .send({ userId: employeeId, role: 'EVACUATION' })
      .expect(400); // função repetida
    await call('post', `/safety/emergency/plans/${planId}/points`, adminToken)
      .send({ name: 'Ponto A', location: 'Parque norte', capacity: 200 })
      .expect(201);
    await call('post', `/safety/emergency/plans/${planId}/contacts`, adminToken)
      .send({ name: 'Bombeiros', phone: '115' })
      .expect(201);

    const drill = await call('post', `/safety/emergency/plans/${planId}/drills`, adminToken)
      .send({
        title: `Evacuação ${TAG}`,
        plannedAt: new Date(Date.now() + 86_400_000).toISOString(),
        durationMin: 30,
      })
      .expect(201);
    const eventId = drill.body.eventId as number;
    created.events.push(eventId);
    expect(typeof eventId).toBe('number');
    const part = await prisma.eventParticipant.findUnique({
      where: { eventId_userId: { eventId, userId: employeeId } },
    });
    expect(part?.status).toBe('CONFIRMED');

    // agora, publicado, o colaborador lê o plano (brigada, ponto e contacto) mas não o gere
    const view = await call('get', `/safety/emergency/plans/${planId}`, employeeToken).expect(200);
    expect(view.body.canManage).toBe(false);
    expect(view.body.brigade).toHaveLength(1);
    expect(view.body.points).toHaveLength(1);
    expect(view.body.contacts).toHaveLength(1);
    expect(view.body.missingRoles).toEqual(
      expect.arrayContaining(['COORDINATOR', 'FIRE', 'FIRST_AID']),
    );
    await call('get', '/safety/emergency/drills', employeeToken).expect(403);

    const done = await call(
      'post',
      `/safety/emergency/drills/${drill.body.id as string}/complete`,
      adminToken,
    )
      .send({ evacuationSeconds: 240, observations: 'Sem incidentes.' })
      .expect(201);
    expect(done.body).toMatchObject({ status: 'DONE', evacuationSeconds: 240, expectedCount: 1 });
    await call(
      'post',
      `/safety/emergency/drills/${drill.body.id as string}/cancel`,
      adminToken,
    ).expect(400);
  });

  it('inspeção periódica de EPI: regista o resultado e só a gestão inspeciona', async () => {
    const code = `INS_${Date.now().toString(36).toUpperCase()}`;
    const type = await call('post', '/ppe/types', adminToken)
      .send({ code, name: `Capacete ${TAG}`, category: 'HEAD', lifeMonths: 24 })
      .expect(201);
    const typeId = type.body.id as string;
    created.ppeTypes.push(typeId);
    const as = await call('post', '/ppe/assignments', adminToken)
      .send({ userId: employeeId, typeId })
      .expect(201);
    const id = as.body.id as string;
    await call('post', `/ppe/assignments/${id}/inspect`, employeeToken)
      .send({ result: 'OK' })
      .expect(403);
    await call('post', `/ppe/assignments/${id}/inspect`, adminToken)
      .send({ result: 'REPLACE', note: 'Fissura na casca.' })
      .expect(201);
    const rows = await prisma.hsPpeInspection.findMany({ where: { assignmentId: id } });
    expect(rows).toHaveLength(1);
    expect(rows[0].result).toBe('REPLACE');
  });

  it('ação corretiva: concluir exige evidência e verificar exige a descrição da eficácia', async () => {
    const rep = await call('post', '/incidents', employeeToken)
      .send({
        kind: 'NEAR_MISS',
        occurredAt: new Date().toISOString(),
        description: `Cabo solto no corredor ${TAG}.`,
      })
      .expect(201);
    const incidentId = rep.body.id as string;
    created.incidents.push(incidentId);
    const act = await call('post', '/incidents/actions', adminToken)
      .send({
        incidentId,
        title: 'Fixar os cabos',
        responsibleId: employeeId,
        dueAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      })
      .expect(201);
    const id = act.body.id as string;
    await call('patch', `/incidents/actions/${id}`, adminToken)
      .send({ status: 'DONE' })
      .expect(400); // sem evidência
    await call('patch', `/incidents/actions/${id}`, adminToken)
      .send({ status: 'DONE', evidenceNote: 'Cabos fixados com calhas.' })
      .expect(200);
    await call('patch', `/incidents/actions/${id}`, adminToken)
      .send({ status: 'VERIFIED' })
      .expect(400); // sem verificação de eficácia
    await call('patch', `/incidents/actions/${id}`, adminToken)
      .send({ status: 'VERIFIED', effectivenessNote: 'Sem recorrência em 30 dias.' })
      .expect(200);
  });

  it('fecho mensal: guarda o mês, não se reescreve e aparece na lista; Payroll só para Admin/RH', async () => {
    await call('post', '/indicators/snapshots', adminToken).send({ period: '2020-01' }).expect(201);
    await call('post', '/indicators/snapshots', adminToken).send({ period: '2020-01' }).expect(409);
    const list = await call('get', '/indicators/snapshots', adminToken).expect(200);
    expect((list.body as { period: string }[]).some(r => r.period === '2020-01')).toBe(true);
    await call('post', '/indicators/snapshots', employeeToken)
      .send({ period: '2020-02' })
      .expect(403);

    const csv = await call('get', '/incidents/payroll-export', adminToken).expect(200);
    expect(String(csv.headers['content-type'])).toContain('text/csv');
    await call('get', '/incidents/payroll-export', employeeToken).expect(403);
  });

  it('bloqueio de posto de risco: o estado de formação do colaborador é consultável pela gestão', async () => {
    const res = await call('get', `/training/check/${employeeId}`, adminToken).expect(200);
    expect(res.body).toEqual(
      expect.objectContaining({
        ok: expect.any(Boolean),
        blocking: expect.any(Boolean),
        missing: expect.any(Array),
      }),
    );
  });

  it('auditoria: as escritas de saúde ficam na cadeia partilhada', async () => {
    const rows = await prisma.auditLog.count({ where: { entity: { startsWith: 'Hs' } } });
    expect(rows).toBeGreaterThan(0);
  });
});
