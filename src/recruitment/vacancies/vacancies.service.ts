// src/recruitment/vacancies/vacancies.service.ts
// Aba 2.2 — Gestão de vagas: criação a partir de requisição aprovada, publicação
// multicanal (registo de canal e custo), estados e pipeline por vaga.
import { platformCurrency } from '../../common/utils/money-format.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, RecruitmentVacancyStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { DEFAULT_PIPELINE, RECRUITMENT_AUDIT } from '../recruitment.constants';
import {
  assertCanWrite,
  canSeeAllRecruitment,
  isRecruitmentAdmin,
  pageParams,
} from '../recruitment-access';
import {
  UpdateStageDto,
  AddVacancyChannelDto,
  CreateVacancyDto,
  UpdateVacancyDto,
  VacancyQueryDto,
} from './vacancies.dto';

/** Transições de estado permitidas (spec 2.2: Rascunho · Publicada · Pausada · Fechada · Preenchida). */
const TRANSITIONS: Record<RecruitmentVacancyStatus, RecruitmentVacancyStatus[]> = {
  DRAFT: ['PUBLISHED'],
  PUBLISHED: ['PAUSED', 'CLOSED', 'FILLED'],
  PAUSED: ['PUBLISHED', 'CLOSED'],
  CLOSED: ['PUBLISHED'],
  FILLED: [],
};

const DAY_MS = 86_400_000;

type VacancyDetail = Prisma.VacancyGetPayload<{
  include: { channels: true; stages: true; _count: { select: { applications: true } } };
}>;

@Injectable()
export class VacanciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
  ) {}

  // ─── CRUD ────────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateVacancyDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const { requisitionId, knockoutQuestions, scorecardCriteria, ...fields } = dto;
    this.validateFields(fields);

    let base: Partial<Prisma.VacancyUncheckedCreateInput> = {};
    if (requisitionId) {
      base = await this.fromRequisition(user, tenantId, requisitionId, dto.headcount);
    } else if (!isRecruitmentAdmin(user)) {
      throw new BadRequestException('Crie a vaga a partir de uma requisição aprovada.');
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const { code, slug } = await this.nextCodeAndSlug(tenantId, dto.title);
      try {
        const created = await this.prisma.$transaction(async tx => {
          const vacancy = await tx.vacancy.create({
            data: {
              ...base,
              ...this.clean(fields),
              currency: fields.currency ?? base.currency ?? platformCurrency(),
              tenantId,
              code,
              slug,
              requisitionId: requisitionId ?? null,
              createdById: user.id,
              openingDate: fields.openingDate ? new Date(fields.openingDate) : undefined,
              closingDate: fields.closingDate ? new Date(fields.closingDate) : undefined,
              knockoutQuestions: knockoutQuestions
                ? (knockoutQuestions as unknown as Prisma.InputJsonValue)
                : undefined,
              scorecardCriteria: scorecardCriteria
                ? (scorecardCriteria as unknown as Prisma.InputJsonValue)
                : undefined,
            },
          });
          await tx.applicationStage.createMany({
            data: DEFAULT_PIPELINE.map((s, order) => ({
              tenantId,
              vacancyId: vacancy.id,
              key: s.key,
              name: s.name,
              kind: s.kind,
              order,
            })),
          });
          return vacancy;
        });
        await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.vacancy, created.id, {
          code,
          requisitionId,
        });
        return this.findOne(user, created.id);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException('Não foi possível gerar um código único. Tente novamente.');
  }

  async list(user: CurrentUserData, query: VacancyQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.VacancyWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.visibility) where.visibility = query.visibility;
    if (query.departmentId) where.departmentId = query.departmentId;
    if (query.recruiterId) where.recruiterId = query.recruiterId;
    if (query.q) {
      where.OR = [
        { code: { contains: query.q, mode: 'insensitive' } },
        { title: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    this.applyScope(where, user);

    const [rows, total] = await Promise.all([
      this.prisma.vacancy.findMany({
        where,
        include: { _count: { select: { applications: true } }, channels: true },
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.vacancy.count({ where }),
    ]);
    const data = rows.map(v => ({ ...v, daysOpen: this.daysOpen(v) }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const vacancy = await this.findOrThrow(id);
    this.assertCanAccess(user, vacancy);
    const byStage = await this.prisma.jobApplication.groupBy({
      by: ['stageId'],
      where: { tenantId: vacancy.tenantId, vacancyId: id, status: 'ACTIVE' },
      _count: { _all: true },
    });
    const counts = new Map(byStage.map(g => [g.stageId, g._count._all]));
    const stages = [...vacancy.stages]
      .sort((a, b) => a.order - b.order)
      .map(s => ({ ...s, applications: counts.get(s.id) ?? 0 }));
    return { ...vacancy, stages, daysOpen: this.daysOpen(vacancy) };
  }

  async update(user: CurrentUserData, id: string, dto: UpdateVacancyDto) {
    assertCanWrite(user);
    const vacancy = await this.findOrThrow(id);
    this.assertCanManage(user, vacancy);
    if (vacancy.status === 'FILLED') {
      throw new ConflictException('Uma vaga preenchida já não pode ser editada.');
    }
    const { requisitionId: _ignored, knockoutQuestions, scorecardCriteria, ...fields } = dto;
    this.validateFields({ ...vacancy, ...fields });
    await this.prisma.vacancy.update({
      where: { id },
      data: {
        ...this.clean(fields),
        openingDate: fields.openingDate ? new Date(fields.openingDate) : undefined,
        closingDate: fields.closingDate ? new Date(fields.closingDate) : undefined,
        knockoutQuestions: knockoutQuestions
          ? (knockoutQuestions as unknown as Prisma.InputJsonValue)
          : undefined,
        scorecardCriteria: scorecardCriteria
          ? (scorecardCriteria as unknown as Prisma.InputJsonValue)
          : undefined,
      },
    });
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.vacancy, id, {
      changed: Object.keys(dto),
    });
    return this.findOne(user, id);
  }

  // ─── Estado, duplicação, canais ──────────────────────────────────────────

  async changeStatus(user: CurrentUserData, id: string, status: RecruitmentVacancyStatus) {
    assertCanWrite(user);
    const vacancy = await this.findOrThrow(id);
    this.assertCanManage(user, vacancy);
    if (!TRANSITIONS[vacancy.status].includes(status)) {
      throw new ConflictException(`Não é possível passar de ${vacancy.status} para ${status}.`);
    }
    if (status === 'PUBLISHED') this.assertPublishable(vacancy);

    const now = new Date();
    const data: Prisma.VacancyUncheckedUpdateInput = { status };
    if (status === 'PUBLISHED') {
      data.publishedAt = vacancy.publishedAt ?? now;
      data.openingDate = vacancy.openingDate ?? now;
      data.closedAt = null;
    }
    if (status === 'CLOSED' || status === 'FILLED') data.closedAt = now;
    await this.prisma.vacancy.update({ where: { id }, data });
    await this.audit.log(user.id, 'STATUS', RECRUITMENT_AUDIT.vacancy, id, {
      from: vacancy.status,
      to: status,
    });
    return this.findOne(user, id);
  }

  async duplicate(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const source = await this.findOrThrow(id);
    this.assertCanManage(user, source);
    const tenantId = source.tenantId;
    const title = `${source.title} (cópia)`.slice(0, 200);

    for (let attempt = 0; attempt < 5; attempt++) {
      const { code, slug } = await this.nextCodeAndSlug(tenantId, title);
      try {
        const copy = await this.prisma.$transaction(async tx => {
          const created = await tx.vacancy.create({
            data: {
              tenantId,
              code,
              slug,
              title,
              description: source.description,
              mission: source.mission,
              responsibilities: source.responsibilities,
              mandatoryRequirements: this.json(source.mandatoryRequirements),
              desirableRequirements: this.json(source.desirableRequirements),
              technicalSkills: this.json(source.technicalSkills),
              behavioralSkills: this.json(source.behavioralSkills),
              languages: this.json(source.languages),
              education: source.education,
              experience: source.experience,
              benefits: source.benefits,
              professionalArea: source.professionalArea,
              professionalCategory: source.professionalCategory,
              educationField: source.educationField,
              minExperienceYears: source.minExperienceYears,
              desiredExperienceYears: source.desiredExperienceYears,
              summary: source.summary,
              dailyActivities: source.dailyActivities,
              expectedResults: source.expectedResults,
              challenges: source.challenges,
              teamInfo: source.teamInfo,
              companyOffer: source.companyOffer,
              careerProgression: source.careerProgression,
              preferredTechnicalSkills: this.json(source.preferredTechnicalSkills),
              preferredBehavioralSkills: this.json(source.preferredBehavioralSkills),
              preferredLanguages: this.json(source.preferredLanguages),
              certifications: this.json(source.certifications),
              preferredCertifications: this.json(source.preferredCertifications),
              subsidies: this.json(source.subsidies),
              additionalBenefits: this.json(source.additionalBenefits),
              hiringReason: source.hiringReason,
              priority: source.priority,
              country: source.country,
              province: source.province,
              municipality: source.municipality,
              workAddress: source.workAddress,
              workSchedule: source.workSchedule,
              workRegime: source.workRegime,
              travelAvailability: source.travelAvailability,
              commuteAvailability: source.commuteAvailability,
              relocationAvailability: source.relocationAvailability,
              salaryPeriod: source.salaryPeriod,
              salaryNegotiable: source.salaryNegotiable,
              compensationRegime: source.compensationRegime,
              specificKnowledge: this.json(source.specificKnowledge),
              salaryMin: source.salaryMin,
              salaryMax: source.salaryMax,
              salaryVisible: source.salaryVisible,
              currency: source.currency,
              location: source.location,
              workMode: source.workMode,
              contractType: source.contractType,
              departmentId: source.departmentId,
              positionId: source.positionId,
              recruiterId: source.recruiterId,
              hiringManagerId: source.hiringManagerId,
              headcount: source.headcount,
              visibility: source.visibility,
              knockoutQuestions: this.json(source.knockoutQuestions),
              scorecardCriteria: this.json(source.scorecardCriteria),
              createdById: user.id,
              // Sem requisitionId: a cópia não consome o número de vagas da requisição original.
            },
          });
          await tx.applicationStage.createMany({
            data: source.stages.map(s => ({
              tenantId,
              vacancyId: created.id,
              key: s.key,
              name: s.name,
              kind: s.kind,
              order: s.order,
              slaDays: s.slaDays,
              assessmentId: s.assessmentId,
            })),
          });
          return created;
        });
        await this.audit.log(user.id, 'DUPLICATE', RECRUITMENT_AUDIT.vacancy, copy.id, {
          sourceId: id,
        });
        return this.findOne(user, copy.id);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException('Não foi possível gerar um código único. Tente novamente.');
  }

  async addChannel(user: CurrentUserData, id: string, dto: AddVacancyChannelDto) {
    assertCanWrite(user);
    const vacancy = await this.findOrThrow(id);
    this.assertCanManage(user, vacancy);
    const channel = await this.prisma.vacancyChannel.create({
      data: {
        tenantId: vacancy.tenantId,
        vacancyId: id,
        type: dto.type,
        name: dto.name,
        url: dto.postUrl,
        cost: dto.cost ?? 0,
        currency: dto.currency ?? vacancy.currency,
        publishedAt: vacancy.status === 'PUBLISHED' ? new Date() : null,
      },
    });
    await this.audit.log(user.id, 'CHANNEL_ADD', RECRUITMENT_AUDIT.vacancy, id, {
      channelId: channel.id,
      type: dto.type,
      cost: dto.cost ?? 0,
    });
    return channel;
  }

  async removeChannel(user: CurrentUserData, id: string, channelId: string) {
    assertCanWrite(user);
    const vacancy = await this.findOrThrow(id);
    this.assertCanManage(user, vacancy);
    // O filtro por vacancyId + tenantId impede apagar canais de outra vaga/tenant (IDOR).
    const { count } = await this.prisma.vacancyChannel.deleteMany({
      where: { id: channelId, vacancyId: id, tenantId: vacancy.tenantId },
    });
    if (count === 0) throw new NotFoundException('Canal não encontrado.');
    await this.audit.log(user.id, 'CHANNEL_REMOVE', RECRUITMENT_AUDIT.vacancy, id, { channelId });
    return { removed: true };
  }

  /** Etapa do pipeline: nome, SLA e teste associado (envio automático ao entrar). */
  async updateStage(user: CurrentUserData, id: string, stageId: string, dto: UpdateStageDto) {
    assertCanWrite(user);
    const vacancy = await this.findOrThrow(id);
    this.assertCanManage(user, vacancy);
    const stage = vacancy.stages.find(s => s.id === stageId);
    if (!stage) throw new NotFoundException('Etapa não encontrada nesta vaga.');
    if (dto.assessmentId) {
      const ok = await this.prisma.recruitmentAssessment.count({
        where: { id: dto.assessmentId, tenantId: vacancy.tenantId, status: 'ACTIVE' },
      });
      if (ok === 0) throw new BadRequestException('Teste inexistente ou não ativo.');
    }
    await this.prisma.applicationStage.update({
      where: { id: stageId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.slaDays !== undefined ? { slaDays: dto.slaDays } : {}),
        ...(dto.assessmentId !== undefined ? { assessmentId: dto.assessmentId } : {}),
      },
    });
    await this.audit.log(user.id, 'STAGE_UPDATE', RECRUITMENT_AUDIT.vacancy, id, {
      stageId,
      changed: Object.keys(dto),
    });
    return this.findOne(user, id);
  }

  // ─── KPIs ────────────────────────────────────────────────────────────────

  async stats(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const scope: Prisma.VacancyWhereInput = { tenantId };
    this.applyScope(scope, user);
    const now = new Date();
    const soon = new Date(now.getTime() + 7 * DAY_MS);

    const [openRows, expiring, applications] = await Promise.all([
      this.prisma.vacancy.findMany({
        where: { ...scope, status: 'PUBLISHED' },
        select: { openingDate: true, publishedAt: true, createdAt: true },
      }),
      this.prisma.vacancy.count({
        where: { ...scope, status: 'PUBLISHED', closingDate: { gte: now, lte: soon } },
      }),
      this.prisma.jobApplication.count({ where: { tenantId, vacancy: scope } }),
    ]);
    const days = openRows.map(v => this.daysOpen(v));
    return {
      open: openRows.length,
      totalApplications: applications,
      avgDaysOpen: days.length ? Math.round(days.reduce((a, b) => a + b, 0) / days.length) : null,
      expiring,
    };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** Herda da requisição aprovada e valida a capacidade de vagas por criar. */
  private async fromRequisition(
    user: CurrentUserData,
    tenantId: string,
    requisitionId: string,
    headcount?: number,
  ): Promise<Partial<Prisma.VacancyUncheckedCreateInput>> {
    const req = await this.prisma.jobRequisition.findFirst({
      where: { id: requisitionId, tenantId },
    });
    if (!req) throw new NotFoundException('Requisição não encontrada.');
    if (req.status !== 'APPROVED') {
      throw new ConflictException('Só é possível criar vagas a partir de requisições aprovadas.');
    }
    if (!isRecruitmentAdmin(user) && req.requesterId !== user.id) {
      throw new ForbiddenException('Só o requerente ou o RH podem criar vagas desta requisição.');
    }
    const used = await this.prisma.vacancy.aggregate({
      where: { tenantId, requisitionId, status: { not: 'CLOSED' } },
      _sum: { headcount: true },
    });
    const wanted = headcount ?? req.headcount;
    if ((used._sum.headcount ?? 0) + wanted > req.headcount) {
      throw new ConflictException(
        `A requisição só autoriza ${req.headcount} posição(ões); já existem ${used._sum.headcount ?? 0} em vagas activas.`,
      );
    }
    return {
      title: req.title,
      departmentId: req.departmentId,
      location: req.location,
      contractType: req.contractType,
      workMode: req.workMode,
      salaryMin: req.salaryMin,
      salaryMax: req.salaryMax,
      currency: req.currency,
      headcount: wanted,
      closingDate: req.deadline,
      hiringManagerId: req.requesterId,
      hiringReason: req.reason,
      technicalSkills: req.desiredSkills ?? undefined,
      priority: req.priority,
    };
  }

  private assertPublishable(v: {
    title: string;
    description: string | null;
    closingDate: Date | null;
  }) {
    if (!v.description?.trim()) {
      throw new BadRequestException('Preencha a descrição da vaga antes de a publicar.');
    }
    if (v.closingDate && v.closingDate.getTime() < Date.now()) {
      throw new BadRequestException('A data de encerramento já passou.');
    }
  }

  private validateFields(f: {
    salaryMin?: unknown;
    salaryMax?: unknown;
    openingDate?: unknown;
    closingDate?: unknown;
  }): void {
    if (f.salaryMin != null && f.salaryMax != null && Number(f.salaryMin) > Number(f.salaryMax)) {
      throw new BadRequestException('A faixa salarial mínima não pode exceder a máxima.');
    }
    if (
      f.openingDate &&
      f.closingDate &&
      new Date(String(f.closingDate)) < new Date(String(f.openingDate))
    ) {
      throw new BadRequestException('A data de encerramento não pode ser anterior à de abertura.');
    }
  }

  /** Remove datas/JSON já tratados à parte, para o spread no Prisma. */
  private clean<T extends { openingDate?: string; closingDate?: string }>(f: T) {
    const { openingDate: _o, closingDate: _c, ...rest } = f;
    return rest;
  }

  private json(v: Prisma.JsonValue | null): Prisma.InputJsonValue | undefined {
    return v === null ? undefined : (v as Prisma.InputJsonValue);
  }

  private daysOpen(v: {
    openingDate?: Date | null;
    publishedAt?: Date | null;
    createdAt: Date;
  }): number {
    const from = v.openingDate ?? v.publishedAt ?? v.createdAt;
    return Math.max(0, Math.floor((Date.now() - from.getTime()) / DAY_MS));
  }

  /** Âmbito: admin/RH/direção/auditoria vêem tudo; gestores só as vagas que gerem ou criaram. */
  private applyScope(where: Prisma.VacancyWhereInput, user: CurrentUserData): void {
    if (canSeeAllRecruitment(user)) return;
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      { OR: [{ hiringManagerId: user.id }, { createdById: user.id }, { recruiterId: user.id }] },
    ];
  }

  private assertCanAccess(
    user: CurrentUserData,
    v: { hiringManagerId: number | null; createdById: number; recruiterId: number | null },
  ): void {
    if (canSeeAllRecruitment(user)) return;
    if ([v.hiringManagerId, v.createdById, v.recruiterId].includes(user.id)) return;
    throw new ForbiddenException('Sem acesso a esta vaga.');
  }

  private assertCanManage(user: CurrentUserData, v: { createdById: number }): void {
    if (isRecruitmentAdmin(user) || v.createdById === user.id) return;
    throw new ForbiddenException('Só o RH ou o criador da vaga a podem alterar.');
  }

  private async findOrThrow(id: string): Promise<VacancyDetail> {
    const tenantId = await this.settings.resolveTenantId();
    const v = await this.prisma.vacancy.findFirst({
      where: { id, tenantId },
      include: { channels: true, stages: true, _count: { select: { applications: true } } },
    });
    if (!v) throw new NotFoundException('Vaga não encontrada.');
    return v;
  }

  private async nextCodeAndSlug(tenantId: string, title: string) {
    const year = new Date().getUTCFullYear();
    const prefix = `VAG-${year}-`;
    const last = await this.prisma.vacancy.findFirst({
      where: { tenantId, code: { startsWith: prefix } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    const n = last ? parseInt(last.code.slice(prefix.length), 10) + 1 : 1;
    const seq = String(n).padStart(4, '0');
    const base = title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    return { code: `${prefix}${seq}`, slug: `${base || 'vaga'}-${year}-${seq}` };
  }
}
