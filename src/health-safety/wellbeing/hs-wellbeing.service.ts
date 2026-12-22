// src/health-safety/wellbeing/hs-wellbeing.service.ts
// Aba 10.8 — Bem-estar. Regras éticas: participação VOLUNTÁRIA; nenhum dado individual de bem-estar
// ou saúde mental é visível ao gestor ou ao RH; inquéritos ANÓNIMOS (resposta sem utilizador) e
// resultados só AGREGADOS acima de um mínimo de respostas; pedidos de apoio cifrados, só para o
// profissional de saúde designado.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HrStatus,
  HsEnrollmentStatus,
  HsSurveyStatus,
  HsWellbeingStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AutomationService } from '../../automation/automation.service';
import { TriggerType } from '../../automation/automation.dto';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { decryptPii, encryptPii } from '../../common/security/pii-crypto';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { addMonths } from '../medical-exams/hs-exams.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CreateProgramDto,
  CreateSupportRequestDto,
  CreateSurveyDto,
  FeedbackDto,
  RespondSurveyDto,
  SurveyQuestionDto,
  UpdateProgramDto,
  UpdateSupportRequestDto,
} from './hs-wellbeing.dto';

interface Question {
  id: string;
  text: string;
  scaleMax: number;
}

/** Normaliza uma resposta para 0..100 (puro; testável). */
export function normalizeScore(value: number, scaleMax: number): number {
  if (scaleMax <= 1) return 0;
  return Math.round(((value - 1) / (scaleMax - 1)) * 100);
}

/** Média de pontuações normalizadas; `null` se não houver respostas. (puro) */
export function indexOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round(values.reduce((a, b) => a + b, 0) / values.length);
}

@Injectable()
export class HsWellbeingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly automation: AutomationService,
  ) {}

  // ─── Programas ─────────────────────────────────────────────────────────────

  async listPrograms(user: CurrentUserData, page?: number, limit?: number) {
    const tenantId = await this.settings.resolveTenantId();
    const { page: pg, limit: lm, skip, take } = pageParams(page, limit);
    const where: Prisma.HsWellbeingProgramWhereInput = {
      tenantId,
      status: { not: HsWellbeingStatus.CANCELLED },
    };
    const [rows, total, mine] = await Promise.all([
      this.prisma.hsWellbeingProgram.findMany({
        where,
        include: { _count: { select: { enrollments: true } } },
        orderBy: { startsAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.hsWellbeingProgram.count({ where }),
      this.prisma.hsWellbeingEnrollment.findMany({
        where: { tenantId, userId: user.id },
        select: { programId: true, status: true },
      }),
    ]);
    const myBy = new Map(mine.map(m => [m.programId, m.status]));
    const data = rows.map(({ _count, budget, ...r }) => ({
      ...r,
      // O orçamento é informação de gestão; não se mostra a colaboradores comuns.
      budget: budget?.toFixed(2) ?? null,
      enrolled: _count.enrollments,
      myStatus: myBy.get(r.id) ?? null,
    }));
    const p = await this.access.profile(user);
    const canSeeBudget = p.isAdmin || p.isTechnician || p.isReader;
    return buildPaginatedResponse(
      data.map(d => (canSeeBudget ? d : { ...d, budget: null })),
      total,
      pg,
      lm,
    );
  }

  async createProgram(user: CurrentUserData, dto: CreateProgramDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const { budget, ...rest } = dto;
    const row = await this.prisma.hsWellbeingProgram.create({
      data: {
        tenantId,
        ...rest,
        budget: budget !== undefined ? new Prisma.Decimal(budget) : null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.WELLBEING_PROGRAM, row.id, {
      title: row.title,
    });
    return { ...row, budget: row.budget?.toFixed(2) ?? null };
  }

  async updateProgram(user: CurrentUserData, id: string, dto: UpdateProgramDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsWellbeingProgram.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Programa não encontrado.');
    const { budget, ...rest } = dto;
    const row = await this.prisma.hsWellbeingProgram.update({
      where: { id },
      data: { ...rest, ...(budget !== undefined ? { budget: new Prisma.Decimal(budget) } : {}) },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.WELLBEING_PROGRAM, id, {
      changed: Object.keys(dto),
    });
    return { ...row, budget: row.budget?.toFixed(2) ?? null };
  }

  /** Comunica uma campanha de saúde via Automação (as regras decidem canal e destinatários). */
  async announce(user: CurrentUserData, id: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const prog = await this.prisma.hsWellbeingProgram.findFirst({ where: { id, tenantId } });
    if (!prog) throw new NotFoundException('Programa não encontrado.');
    await this.automation.triggerEvent({
      event: TriggerType.HS_WELLBEING_CAMPAIGN,
      module: 'HEALTH_SAFETY',
      recordType: 'HsWellbeingProgram',
      recordId: prog.id,
      eventId: `hs.wellbeing.${prog.id}:${Date.now()}`,
      payload: {
        title: prog.title,
        category: prog.category,
        startsAt: prog.startsAt.toISOString(),
        isCampaign: prog.isCampaign,
      },
    });
    await this.audit.log(user.id, 'ANNOUNCE', HS_AUDIT.WELLBEING_PROGRAM, id, {});
    return { ok: true };
  }

  // ─── Participação voluntária ───────────────────────────────────────────────

  async enroll(user: CurrentUserData, programId: string) {
    const tenantId = await this.settings.resolveTenantId();
    const prog = await this.prisma.hsWellbeingProgram.findFirst({
      where: {
        id: programId,
        tenantId,
        status: { in: [HsWellbeingStatus.PLANNED, HsWellbeingStatus.ACTIVE] },
      },
    });
    if (!prog) throw new NotFoundException('Programa não encontrado.');
    if (prog.capacity) {
      const n = await this.prisma.hsWellbeingEnrollment.count({
        where: { programId, status: { not: HsEnrollmentStatus.CANCELLED } },
      });
      if (n >= prog.capacity) throw new BadRequestException('O programa não tem vagas.');
    }
    const existing = await this.prisma.hsWellbeingEnrollment.findUnique({
      where: { programId_userId: { programId, userId: user.id } },
    });
    if (existing && existing.status !== HsEnrollmentStatus.CANCELLED) {
      throw new ConflictException('Já está inscrito neste programa.');
    }
    const row = existing
      ? await this.prisma.hsWellbeingEnrollment.update({
          where: { id: existing.id },
          data: { status: HsEnrollmentStatus.ENROLLED },
        })
      : await this.prisma.hsWellbeingEnrollment.create({
          data: { tenantId, programId, userId: user.id },
        });
    return { id: row.id, status: row.status };
  }

  async cancelEnrollment(user: CurrentUserData, programId: string) {
    const res = await this.prisma.hsWellbeingEnrollment.updateMany({
      where: { programId, userId: user.id, status: HsEnrollmentStatus.ENROLLED },
      data: { status: HsEnrollmentStatus.CANCELLED },
    });
    if (res.count === 0) throw new NotFoundException('Inscrição não encontrada.');
    return { ok: true };
  }

  /** O próprio participante confirma a presença (RH/gestor nunca marcam presenças individuais). */
  async checkIn(user: CurrentUserData, programId: string) {
    const res = await this.prisma.hsWellbeingEnrollment.updateMany({
      where: { programId, userId: user.id, status: HsEnrollmentStatus.ENROLLED },
      data: { status: HsEnrollmentStatus.ATTENDED },
    });
    if (res.count === 0) throw new NotFoundException('Inscrição não encontrada.');
    return { ok: true };
  }

  async feedback(user: CurrentUserData, programId: string, dto: FeedbackDto) {
    const res = await this.prisma.hsWellbeingEnrollment.updateMany({
      where: { programId, userId: user.id, status: HsEnrollmentStatus.ATTENDED },
      data: { feedbackScore: dto.score, feedbackText: dto.text },
    });
    if (res.count === 0) throw new BadRequestException('Só quem participou pode dar feedback.');
    return { ok: true };
  }

  // ─── Inquéritos anónimos ───────────────────────────────────────────────────

  async listSurveys(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const p = await this.access.profile(user);
    const manage = p.isAdmin || p.isTechnician || p.isReader;
    const rows = await this.prisma.hsWellbeingSurvey.findMany({
      where: { tenantId, ...(manage ? {} : { status: HsSurveyStatus.OPEN }) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const done = await this.prisma.hsSurveyParticipation.findMany({
      where: { userId: user.id, surveyId: { in: rows.map(r => r.id) } },
      select: { surveyId: true },
    });
    const mine = new Set(done.map(d => d.surveyId));
    const counts = manage
      ? await this.prisma.hsSurveyResponse.groupBy({
          by: ['surveyId'],
          where: { surveyId: { in: rows.map(r => r.id) } },
          _count: { _all: true },
        })
      : [];
    const n = new Map(counts.map(c => [c.surveyId, c._count._all]));
    return rows.map(r => ({
      ...r,
      answered: mine.has(r.id),
      responses: manage ? (n.get(r.id) ?? 0) : undefined,
    }));
  }

  async createSurvey(user: CurrentUserData, dto: CreateSurveyDto) {
    this.access.assertManage(await this.access.profile(user));
    const ids = new Set(dto.questions.map(q => q.id));
    if (ids.size !== dto.questions.length)
      throw new BadRequestException('Perguntas com ids repetidos.');
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsWellbeingSurvey.create({
      data: {
        tenantId,
        title: dto.title,
        questions: dto.questions as unknown as Prisma.InputJsonValue,
        opensAt: dto.opensAt,
        closesAt: dto.closesAt,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.WELLBEING_SURVEY, row.id, {
      title: row.title,
    });
    return row;
  }

  async setSurveyStatus(user: CurrentUserData, id: string, status: HsSurveyStatus) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsWellbeingSurvey.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Inquérito não encontrado.');
    const row = await this.prisma.hsWellbeingSurvey.update({ where: { id }, data: { status } });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.WELLBEING_SURVEY, id, { status });
    return row;
  }

  /** Resposta anónima: a participação (quem) e a resposta (o quê) ficam em tabelas SEM ligação. */
  async respond(user: CurrentUserData, id: string, dto: RespondSurveyDto) {
    const tenantId = await this.settings.resolveTenantId();
    const survey = await this.prisma.hsWellbeingSurvey.findFirst({
      where: { id, tenantId, status: HsSurveyStatus.OPEN },
    });
    const now = new Date();
    if (
      !survey ||
      (survey.closesAt && survey.closesAt < now) ||
      (survey.opensAt && survey.opensAt > now)
    ) {
      throw new NotFoundException('Inquérito indisponível.');
    }
    const questions = survey.questions as unknown as Question[];
    const clean: Record<string, number> = {};
    for (const q of questions) {
      const v = dto.answers[q.id];
      if (v === undefined) continue;
      if (!Number.isInteger(v) || v < 1 || v > q.scaleMax) {
        throw new BadRequestException(`Resposta inválida em «${q.text}».`);
      }
      clean[q.id] = v;
    }
    if (Object.keys(clean).length === 0) throw new BadRequestException('Sem respostas.');
    const me = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { departmentId: true },
    });
    try {
      await this.prisma.$transaction([
        this.prisma.hsSurveyParticipation.create({ data: { surveyId: id, userId: user.id } }),
        this.prisma.hsSurveyResponse.create({
          data: { surveyId: id, departmentId: me?.departmentId ?? null, answers: clean },
        }),
      ]);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já respondeu a este inquérito.');
      }
      throw e;
    }
    return { ok: true };
  }

  /** Resultados agregados; abaixo do mínimo de respostas nada é mostrado. */
  async results(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isReader)) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const survey = await this.prisma.hsWellbeingSurvey.findFirst({ where: { id, tenantId } });
    if (!survey) throw new NotFoundException('Inquérito não encontrado.');
    const questions = survey.questions as unknown as Question[];
    const responses = await this.prisma.hsSurveyResponse.findMany({
      where: { surveyId: id },
      select: { departmentId: true, answers: true },
    });
    const min = cfg.wellbeingMinGroupSize;
    if (responses.length < min) {
      return { responses: responses.length, minGroupSize: min, sufficient: false as const };
    }
    const scoreOf = (rs: typeof responses) =>
      questions.map(q => {
        const vals = rs.flatMap(r => {
          const v = (r.answers as Record<string, number>)[q.id];
          return typeof v === 'number' ? [normalizeScore(v, q.scaleMax)] : [];
        });
        return { id: q.id, text: q.text, score: vals.length >= min ? indexOf(vals) : null };
      });
    const byDept = new Map<number | null, typeof responses>();
    for (const r of responses)
      byDept.set(r.departmentId, [...(byDept.get(r.departmentId) ?? []), r]);
    const small: typeof responses = [];
    const groups: {
      departmentId: number | null;
      responses: number;
      questions: ReturnType<typeof scoreOf>;
    }[] = [];
    for (const [dep, rs] of byDept) {
      if (dep !== null && rs.length >= min) {
        groups.push({ departmentId: dep, responses: rs.length, questions: scoreOf(rs) });
      } else small.push(...rs);
    }
    if (small.length >= min) {
      groups.push({ departmentId: null, responses: small.length, questions: scoreOf(small) });
    }
    const depts = await this.prisma.department.findMany({
      where: { id: { in: groups.flatMap(g => (g.departmentId ? [g.departmentId] : [])) } },
      select: { id: true, name: true },
    });
    const name = new Map(depts.map(d => [d.id, d.name]));
    const overall = scoreOf(responses);
    return {
      sufficient: true as const,
      responses: responses.length,
      minGroupSize: min,
      index: indexOf(overall.flatMap(o => (o.score === null ? [] : [o.score]))),
      questions: overall,
      byDepartment: groups.map(g => ({
        department: g.departmentId ? (name.get(g.departmentId) ?? '—') : 'Outros (grupos pequenos)',
        responses: g.responses,
        index: indexOf(g.questions.flatMap(o => (o.score === null ? [] : [o.score]))),
      })),
    };
  }

  // ─── Apoio psicológico (confidencial) ──────────────────────────────────────

  async createSupportRequest(user: CurrentUserData, dto: CreateSupportRequestDto) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsSupportRequest.create({
      data: { tenantId, userId: user.id, messageEnc: encryptPii(dto.message) ?? '' },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.SUPPORT_REQUEST, row.id, {});
    return { id: row.id, status: row.status };
  }

  async mySupportRequests(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsSupportRequest.findMany({
      where: { tenantId, userId: user.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, status: true, createdAt: true },
    });
    return rows;
  }

  /** Só o profissional de saúde designado lê o conteúdo; RH/gestor não (nem a identidade). */
  async listSupportRequests(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsSupportRequest.findMany({
      where: { tenantId, status: { not: 'CLOSED' } },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    await this.audit.log(user.id, 'READ', HS_AUDIT.SUPPORT_REQUEST, 'list', { count: rows.length });
    return rows.map(r => ({
      id: r.id,
      userId: r.userId,
      status: r.status,
      assignedToId: r.assignedToId,
      createdAt: r.createdAt,
      message: decryptPii(r.messageEnc),
    }));
  }

  async updateSupportRequest(user: CurrentUserData, id: string, dto: UpdateSupportRequestDto) {
    const p = await this.access.profile(user);
    this.access.assertDoctor(p);
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsSupportRequest.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Pedido não encontrado.');
    const row = await this.prisma.hsSupportRequest.update({
      where: { id },
      data: { status: dto.status, ...(dto.assignToMe ? { assignedToId: user.id } : {}) },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.SUPPORT_REQUEST, id, { status: row.status });
    return { id: row.id, status: row.status };
  }

  /** O RH/técnico só vê CONTAGENS de pedidos de apoio, nunca quem nem o quê. */
  async supportCounts(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isDoctor)) throw new ForbiddenException('Sem acesso.');
    const tenantId = await this.settings.resolveTenantId();
    const [open, inProgress] = await Promise.all([
      this.prisma.hsSupportRequest.count({ where: { tenantId, status: 'OPEN' } }),
      this.prisma.hsSupportRequest.count({ where: { tenantId, status: 'IN_PROGRESS' } }),
    ]);
    return { open, inProgress };
  }

  // ─── Indicadores e impacto (apenas agregados) ──────────────────────────────

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isReader)) this.access.assertManage(p);
    return this.kpisForTenant(await this.settings.resolveTenantId());
  }

  async kpisForTenant(tenantId: string) {
    const cfg = await this.settings.get(tenantId);
    const since = addMonths(new Date(), -12);
    const [active, enrolledUsers, feedback, programsActive, latestSurvey] = await Promise.all([
      this.prisma.user.count({ where: { hrStatus: HrStatus.ACTIVE } }),
      this.prisma.hsWellbeingEnrollment.groupBy({
        by: ['userId'],
        where: {
          tenantId,
          createdAt: { gte: since },
          status: { not: HsEnrollmentStatus.CANCELLED },
        },
      }),
      this.prisma.hsWellbeingEnrollment.aggregate({
        where: { tenantId, feedbackScore: { not: null } },
        _avg: { feedbackScore: true },
        _count: { feedbackScore: true },
      }),
      this.prisma.hsWellbeingProgram.count({
        where: { tenantId, status: { in: [HsWellbeingStatus.PLANNED, HsWellbeingStatus.ACTIVE] } },
      }),
      this.prisma.hsWellbeingSurvey.findFirst({
        where: { tenantId, status: { in: [HsSurveyStatus.OPEN, HsSurveyStatus.CLOSED] } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, questions: true, _count: { select: { responses: true } } },
      }),
    ]);
    let index: number | null = null;
    if (latestSurvey && latestSurvey._count.responses >= cfg.wellbeingMinGroupSize) {
      const qs = latestSurvey.questions as unknown as SurveyQuestionDto[];
      const rs = await this.prisma.hsSurveyResponse.findMany({
        where: { surveyId: latestSurvey.id },
        select: { answers: true },
      });
      const vals = rs.flatMap(r =>
        qs.flatMap(q => {
          const v = (r.answers as Record<string, number>)[q.id];
          return typeof v === 'number' ? [normalizeScore(v, q.scaleMax)] : [];
        }),
      );
      index = indexOf(vals);
    }
    return {
      participationPct: active === 0 ? null : Math.round((enrolledUsers.length / active) * 100),
      wellbeingIndex: index,
      programsActive,
      satisfaction:
        feedback._count.feedbackScore >= cfg.wellbeingMinGroupSize &&
        feedback._avg.feedbackScore !== null
          ? Math.round(feedback._avg.feedbackScore * 10) / 10
          : null,
    };
  }

  /** Participação vs. absentismo por departamento — só agregado e acima do mínimo de pessoas. */
  async impact(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isReader)) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const since = addMonths(new Date(), -12);
    const users = await this.prisma.user.findMany({
      where: { hrStatus: HrStatus.ACTIVE, departmentId: { not: null } },
      select: { id: true, departmentId: true },
    });
    const [enrolled, absences, depts] = await Promise.all([
      this.prisma.hsWellbeingEnrollment.groupBy({
        by: ['userId'],
        where: {
          tenantId,
          createdAt: { gte: since },
          status: { not: HsEnrollmentStatus.CANCELLED },
        },
      }),
      this.prisma.absenceRecord.groupBy({
        by: ['userId'],
        where: { date: { gte: since } },
        _sum: { durationDays: true },
      }),
      this.prisma.department.findMany({ select: { id: true, name: true } }),
    ]);
    const enr = new Set(enrolled.map(e => e.userId));
    const abs = new Map(absences.map(a => [a.userId, a._sum.durationDays ?? 0]));
    const name = new Map(depts.map(d => [d.id, d.name]));
    const groups = new Map<number, { n: number; enrolled: number; absence: number }>();
    for (const u of users) {
      const g = groups.get(u.departmentId as number) ?? { n: 0, enrolled: 0, absence: 0 };
      g.n++;
      if (enr.has(u.id)) g.enrolled++;
      g.absence += abs.get(u.id) ?? 0;
      groups.set(u.departmentId as number, g);
    }
    return [...groups.entries()]
      .filter(([, g]) => g.n >= cfg.wellbeingMinGroupSize)
      .map(([id, g]) => ({
        department: name.get(id) ?? '—',
        headcount: g.n,
        participationPct: Math.round((g.enrolled / g.n) * 100),
        absenceDaysPerPerson: Math.round((g.absence / g.n) * 10) / 10,
      }));
  }
}
