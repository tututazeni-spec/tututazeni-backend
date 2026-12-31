// src/recruitment/offers/offers.service.ts
// Aba 2.10 — Propostas de emprego: rascunho → aprovação interna (cadeia configurável) → envio
// por link → negociação → aceite/recusada/expirada. Ao aceitar, a candidatura passa a
// «Contratado» e os dados seguem para o Core HR (utilizador convidado) e Onboarding (plano
// automático por cargo) sem recadastro. A aceitação é do candidato; a decisão de contratar,
// da empresa (aprovações) — nada é automático antes da aprovação.
import { formatAmount, platformCurrency } from '../../common/utils/money-format.util';
import { createHash, randomBytes } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ContractType, Prisma, RecruitmentApprovalRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { PdfService } from '../../pdf/pdf.service';
import { UsersService } from '../../users/users.service';
import { CreateUserDto, InviteUserDto } from '../../users/users.dto';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { decryptPii } from '../../common/security/pii-crypto';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import { ReferencesService } from '../references/references.service';
import { TalentPoolService } from '../talent-pool/talent-pool.service';
import { APPROVAL_STEP_ROLES, RECRUITMENT_AUDIT } from '../recruitment.constants';
import { assertCanWrite, isRecruitmentAdmin, pageParams, roleNameOf } from '../recruitment-access';
import {
  AcceptOfferDto,
  CounterOfferDto,
  CreateOfferDto,
  DeclineOfferDto,
  NegotiateDto,
  OfferQueryDto,
  UpdateOfferDto,
} from './offers.dto';

const INCLUDE = {
  approvals: { orderBy: { step: 'asc' as const } },
  negotiations: { orderBy: { createdAt: 'asc' as const } },
  application: {
    select: {
      id: true,
      status: true,
      candidateId: true,
      vacancyId: true,
      candidate: { select: { id: true, fullName: true, email: true, photoUrl: true } },
      vacancy: {
        select: {
          id: true,
          code: true,
          title: true,
          headcount: true,
          positionId: true,
          departmentId: true,
          requisition: { select: { salaryMax: true, approvedBudget: true } },
        },
      },
    },
  },
} satisfies Prisma.JobOfferInclude;

type OfferRow = Prisma.JobOfferGetPayload<{ include: typeof INCLUDE }>;
/** Como o contrato aparece escrito na carta PDF. */
const CONTRACT_PHRASE: Record<ContractType, string> = {
  INDEFINITE: 'contrato por tempo indeterminado',
  FIXED_TERM: 'contrato por prazo certo',
  UNCERTAIN_TERM: 'contrato por prazo incerto',
  APPRENTICESHIP: 'contrato de aprendizagem',
  INTERNSHIP: 'contrato de estágio',
  SERVICE_PROVISION: 'contrato de prestação de serviços',
  TEMPORARY_PLACEMENT: 'contrato de trabalho temporário',
  PART_TIME: 'contrato a tempo parcial',
};
const EDITABLE: readonly string[] = ['DRAFT', 'NEGOTIATING'];
const LIVE: readonly string[] = ['SENT', 'NEGOTIATING'];

@Injectable()
export class OffersService {
  private readonly logger = new Logger(OffersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly pdf: PdfService,
    private readonly users: UsersService,
    private readonly references: ReferencesService,
    private readonly talentPool: TalentPoolService,
  ) {}

  // ─── CRUD ────────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateOfferDto) {
    this.assertAdmin(user);
    const tenantId = await this.settings.resolveTenantId();
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: dto.applicationId, tenantId },
      include: { vacancy: { include: { requisition: true } } },
    });
    if (!app) throw new NotFoundException('Candidatura não encontrada.');
    if (app.status !== 'ACTIVE') throw new ConflictException('A candidatura não está activa.');
    const open = await this.prisma.jobOffer.count({
      where: {
        tenantId,
        applicationId: dto.applicationId,
        status: { in: ['DRAFT', 'IN_APPROVAL', 'APPROVED', 'SENT', 'NEGOTIATING'] },
      },
    });
    if (open > 0)
      throw new ConflictException('Já existe uma proposta em curso para esta candidatura.');
    this.validateAgainstRequisition(dto.salary, app.vacancy?.requisition ?? null);

    const { allowances, benefits, startDate, validUntil, ...rest } = dto;
    const offer = await this.prisma.jobOffer.create({
      data: {
        ...rest,
        currency: rest.currency ?? platformCurrency(),
        tenantId,
        allowances: allowances ? (allowances as unknown as Prisma.InputJsonValue) : undefined,
        benefits: benefits ? (benefits as unknown as Prisma.InputJsonValue) : undefined,
        startDate: startDate ? new Date(startDate) : undefined,
        validUntil: validUntil ? new Date(validUntil) : undefined,
        departmentId: dto.departmentId ?? app.vacancy?.departmentId ?? undefined,
        createdById: user.id,
      },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.offer, offer.id, {
      applicationId: dto.applicationId,
    });
    return this.present(offer);
  }

  async list(user: CurrentUserData, query: OfferQueryDto) {
    this.assertCanRead(user);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.JobOfferWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.applicationId) where.applicationId = query.applicationId;
    const [rows, total] = await Promise.all([
      this.prisma.jobOffer.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.jobOffer.count({ where }),
    ]);
    return buildPaginatedResponse(
      rows.map(r => this.present(r)),
      total,
      page,
      limit,
    );
  }

  async findOne(user: CurrentUserData, id: string) {
    this.assertCanRead(user);
    return this.present(await this.findOrThrow(id));
  }

  async update(user: CurrentUserData, id: string, dto: UpdateOfferDto) {
    this.assertAdmin(user);
    const o = await this.findOrThrow(id);
    if (!EDITABLE.includes(o.status)) {
      throw new ConflictException('Só propostas em rascunho ou em negociação podem ser editadas.');
    }
    if (dto.salary !== undefined) {
      this.validateAgainstRequisition(dto.salary, o.application.vacancy?.requisition ?? null);
    }
    const { applicationId: _a, allowances, benefits, startDate, validUntil, ...rest } = dto;
    await this.prisma.jobOffer.update({
      where: { id },
      data: {
        ...rest,
        allowances: allowances ? (allowances as unknown as Prisma.InputJsonValue) : undefined,
        benefits: benefits ? (benefits as unknown as Prisma.InputJsonValue) : undefined,
        startDate: startDate ? new Date(startDate) : undefined,
        validUntil: validUntil ? new Date(validUntil) : undefined,
      },
    });
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.offer, id, {
      changed: Object.keys(dto),
      salaryBefore: o.salary.toString(),
    });
    return this.present(await this.findOrThrow(id));
  }

  // ─── Aprovação interna ───────────────────────────────────────────────────

  async submit(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const o = await this.findOrThrow(id);
    if (o.status !== 'DRAFT') throw new ConflictException('Só rascunhos podem ser submetidos.');
    const chain = (await this.settings.get()).offerChain;
    await this.prisma.$transaction([
      this.prisma.offerApproval.deleteMany({ where: { offerId: id } }),
      this.prisma.offerApproval.createMany({
        data: chain.map((role, step) => ({ tenantId: o.tenantId, offerId: id, step, role })),
      }),
      this.prisma.jobOffer.update({
        where: { id },
        data: { status: 'IN_APPROVAL', currentStep: 0 },
      }),
    ]);
    await this.audit.log(user.id, 'SUBMIT', RECRUITMENT_AUDIT.offer, id, { chain });
    await this.notifyApprovers(chain[0], o.application.candidate.fullName);
    return this.present(await this.findOrThrow(id));
  }

  async decide(
    user: CurrentUserData,
    id: string,
    outcome: 'APPROVED' | 'REJECTED' | 'RETURNED',
    comment?: string,
  ) {
    assertCanWrite(user);
    if (outcome !== 'APPROVED' && !comment?.trim()) {
      throw new BadRequestException('Indique o motivo.');
    }
    const o = await this.findOrThrow(id);
    if (o.status !== 'IN_APPROVAL')
      throw new ConflictException('A proposta não está em aprovação.');
    if (o.createdById === user.id) {
      throw new ForbiddenException('Não pode decidir uma proposta que você próprio criou.');
    }
    const step = o.approvals.find(a => a.step === o.currentStep && a.status === 'PENDING');
    if (!step) throw new ConflictException('Não há nenhum passo pendente.');
    const allowed = (APPROVAL_STEP_ROLES[step.role] ?? []) as readonly string[];
    if (!allowed.includes(roleNameOf(user))) {
      throw new ForbiddenException('O seu perfil não pode decidir este passo.');
    }
    if (step.approverId && step.approverId !== user.id && !isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Este passo está atribuído a outro aprovador.');
    }

    await this.prisma.offerApproval.update({
      where: { id: step.id },
      data: {
        status: outcome,
        approverId: user.id,
        comment: comment?.trim() || null,
        decidedAt: new Date(),
      },
    });
    if (outcome === 'REJECTED') {
      await this.prisma.jobOffer.update({ where: { id }, data: { status: 'CANCELLED' } });
    } else if (outcome === 'RETURNED') {
      await this.prisma.jobOffer.update({ where: { id }, data: { status: 'DRAFT' } });
    } else {
      const next = o.approvals.find(a => a.step > step.step && a.status === 'PENDING');
      if (next) {
        await this.prisma.jobOffer.update({ where: { id }, data: { currentStep: next.step } });
        await this.notifyApprovers(next.role, o.application.candidate.fullName);
      } else {
        await this.prisma.jobOffer.update({ where: { id }, data: { status: 'APPROVED' } });
        await this.notifyUser(
          o.createdById,
          'Proposta aprovada',
          `A proposta a ${o.application.candidate.fullName} está aprovada e pronta a enviar.`,
        );
      }
    }
    await this.audit.log(user.id, `STEP_${outcome}`, RECRUITMENT_AUDIT.offer, id, {
      step: step.step,
      role: step.role,
      comment,
    });
    return this.present(await this.findOrThrow(id));
  }

  // ─── Envio e negociação ──────────────────────────────────────────────────

  async send(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const o = await this.findOrThrow(id);
    if (o.status !== 'APPROVED' && o.status !== 'NEGOTIATING') {
      throw new ConflictException('Só propostas aprovadas (ou em negociação) podem ser enviadas.');
    }
    if (!o.validUntil || o.validUntil.getTime() < Date.now()) {
      throw new BadRequestException('Defina uma validade futura para a proposta.');
    }
    const cfg = await this.settings.get();
    if (cfg.requireReferenceBeforeOffer) {
      const pending = await this.references.pendingMandatory(o.tenantId, o.applicationId);
      if (pending > 0) {
        throw new ConflictException(
          `Há ${pending} verificação(ões) obrigatória(s) por concluir antes de enviar a proposta.`,
        );
      }
    }
    const token = randomBytes(32).toString('hex');
    await this.prisma.jobOffer.update({
      where: { id },
      data: { status: 'SENT', sentAt: new Date(), accessTokenHash: this.hash(token) },
    });
    await this.sendEmail(
      o,
      'Proposta de emprego',
      `Olá ${o.application.candidate.fullName},\n\nTemos o prazer de lhe enviar uma proposta de emprego para "${o.positionTitle}".\n` +
        `Consulte os termos e responda (aceitar, recusar ou propor ajustes) até ${o.validUntil.toLocaleDateString('pt-PT')}:\n` +
        `${this.link(token)}\n\nNão partilhe este link.\n\nEquipa de Recrutamento`,
    );
    await this.audit.log(user.id, 'SEND', RECRUITMENT_AUDIT.offer, id, {});
    return { ...this.present(await this.findOrThrow(id)), link: this.link(token) };
  }

  /** Contraproposta da empresa (regista e, se indicado, atualiza o salário). */
  async negotiate(user: CurrentUserData, id: string, dto: NegotiateDto) {
    this.assertAdmin(user);
    const o = await this.findOrThrow(id);
    if (!LIVE.includes(o.status)) {
      throw new ConflictException('Só propostas enviadas podem ser negociadas.');
    }
    if (dto.salary !== undefined) {
      this.validateAgainstRequisition(dto.salary, o.application.vacancy?.requisition ?? null);
    }
    await this.prisma.$transaction([
      this.prisma.offerNegotiation.create({
        data: {
          tenantId: o.tenantId,
          offerId: id,
          party: 'COMPANY',
          salary: dto.salary,
          message: dto.message,
          createdById: user.id,
        },
      }),
      this.prisma.jobOffer.update({
        where: { id },
        data: {
          status: 'NEGOTIATING',
          ...(dto.salary !== undefined ? { salary: dto.salary } : {}),
        },
      }),
    ]);
    await this.audit.log(user.id, 'NEGOTIATE', RECRUITMENT_AUDIT.offer, id, {
      salaryBefore: o.salary.toString(),
      salaryAfter: dto.salary,
    });
    return this.present(await this.findOrThrow(id));
  }

  async cancel(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    const o = await this.findOrThrow(id);
    if (['ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED'].includes(o.status)) {
      throw new ConflictException('Esta proposta já está encerrada.');
    }
    await this.prisma.jobOffer.update({
      where: { id },
      data: { status: 'CANCELLED', accessTokenHash: null },
    });
    await this.audit.log(user.id, 'CANCEL', RECRUITMENT_AUDIT.offer, id, { from: o.status });
    return this.present(await this.findOrThrow(id));
  }

  async letterPdf(user: CurrentUserData, id: string): Promise<Buffer> {
    this.assertCanRead(user);
    const o = await this.findOrThrow(id);
    const money = (n: Prisma.Decimal | number) => `${formatAmount(Number(n))} ${o.currency}`;
    const allowances = Array.isArray(o.allowances)
      ? (o.allowances as unknown as { name: string; amount: number }[]).map(a => ({
          name: a.name,
          amount: money(a.amount),
        }))
      : [];
    const dept = o.departmentId
      ? (
          await this.prisma.department.findUnique({
            where: { id: o.departmentId },
            select: { name: true },
          })
        )?.name
      : undefined;
    await this.audit.log(user.id, 'PDF', RECRUITMENT_AUDIT.offer, id, {});
    return this.pdf.generateOfferLetter({
      candidateName: o.application.candidate.fullName,
      positionTitle: o.positionTitle,
      department: dept,
      salary: money(o.salary),
      allowances,
      benefits: Array.isArray(o.benefits) ? (o.benefits as unknown[]).map(String) : [],
      contractType: o.contractType ? CONTRACT_PHRASE[o.contractType] : undefined,
      startDate: o.startDate?.toLocaleDateString('pt-PT'),
      validUntil: o.validUntil?.toLocaleDateString('pt-PT'),
      specialConditions: o.specialConditions ?? undefined,
    });
  }

  // ─── Candidato (público, por token) ──────────────────────────────────────

  async publicView(token: string) {
    const o = await this.findByToken(token);
    return {
      candidateName: o.application.candidate.fullName,
      positionTitle: o.positionTitle,
      salary: o.salary,
      currency: o.currency,
      allowances: o.allowances,
      benefits: o.benefits,
      contractType: o.contractType,
      startDate: o.startDate,
      validUntil: o.validUntil,
      specialConditions: o.specialConditions,
      status: o.status,
      negotiations: o.negotiations.map(n => ({
        party: n.party,
        salary: n.salary,
        message: n.message,
        at: n.createdAt,
      })),
    };
  }

  async publicAccept(token: string, dto: AcceptOfferDto) {
    const o = await this.findByToken(token);
    const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
    if (norm(dto.signatureName) !== norm(o.application.candidate.fullName)) {
      throw new BadRequestException('Escreva o seu nome completo tal como consta na candidatura.');
    }
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.jobOffer.update({
        where: { id: o.id },
        data: { status: 'ACCEPTED', respondedAt: now, accessTokenHash: null },
      }),
      this.prisma.offerNegotiation.create({
        data: {
          tenantId: o.tenantId,
          offerId: o.id,
          party: 'CANDIDATE',
          message: `Proposta aceite e assinada por «${dto.signatureName.trim()}» em ${now.toISOString()}.`,
        },
      }),
      this.prisma.jobApplication.update({
        where: { id: o.applicationId },
        data: { status: 'HIRED', lastActivityAt: now },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: o.tenantId,
          applicationId: o.applicationId,
          reason: 'Proposta aceite — contratado',
        },
      }),
    ]);
    await this.closeVacancyIfFilled(o);
    await this.talentPool.syncReferralStatus(o.application.candidateId, 'HIRED');
    await this.notifyUser(
      o.createdById,
      'Proposta aceite',
      `${o.application.candidate.fullName} aceitou a proposta para ${o.positionTitle}.`,
    );
    // Core HR + Onboarding: se falhar, o RH repete com POST /offers/:id/hire (nada se perde).
    await this.convertToEmployee(o.id, o.createdById).catch(async e => {
      this.logger.warn(`Conversão em colaborador falhou (${o.id}): ${(e as Error).message}`);
      await this.notifyUser(
        o.createdById,
        'Contratação por concluir',
        `Não foi possível criar o colaborador de ${o.application.candidate.fullName} automaticamente: ${(e as Error).message}`,
      );
    });
    return { accepted: true };
  }

  async publicDecline(token: string, dto: DeclineOfferDto) {
    const o = await this.findByToken(token);
    await this.prisma.$transaction([
      this.prisma.jobOffer.update({
        where: { id: o.id },
        data: {
          status: 'DECLINED',
          declineReason: dto.reason,
          respondedAt: new Date(),
          accessTokenHash: null,
        },
      }),
      this.prisma.applicationStageHistory.create({
        data: {
          tenantId: o.tenantId,
          applicationId: o.applicationId,
          reason: 'Proposta recusada pelo candidato',
        },
      }),
    ]);
    await this.notifyUser(
      o.createdById,
      'Proposta recusada',
      `${o.application.candidate.fullName} recusou a proposta: ${dto.reason}`,
    );
    return { declined: true };
  }

  async publicCounter(token: string, dto: CounterOfferDto) {
    const o = await this.findByToken(token);
    await this.prisma.$transaction([
      this.prisma.offerNegotiation.create({
        data: {
          tenantId: o.tenantId,
          offerId: o.id,
          party: 'CANDIDATE',
          salary: dto.salary,
          message: dto.message,
        },
      }),
      this.prisma.jobOffer.update({ where: { id: o.id }, data: { status: 'NEGOTIATING' } }),
    ]);
    await this.notifyUser(
      o.createdById,
      'Contraproposta recebida',
      `${o.application.candidate.fullName} enviou uma contraproposta.`,
    );
    return { sent: true };
  }

  // ─── Contratação: Core HR + Onboarding ───────────────────────────────────

  /** Repetição manual da conversão (se a automática falhou). */
  async hire(user: CurrentUserData, id: string) {
    this.assertAdmin(user);
    return this.convertToEmployee(id, user.id);
  }

  private async convertToEmployee(id: string, actorId: number) {
    const o = await this.findOrThrow(id);
    if (o.status !== 'ACCEPTED') throw new ConflictException('A proposta ainda não foi aceite.');
    if (o.hiredUserId) return { userId: o.hiredUserId, onboardingPlanId: o.onboardingPlanId };

    const candidate = await this.prisma.candidate.findUnique({
      where: { id: o.application.candidateId },
    });
    if (!candidate || candidate.anonymizedAt)
      throw new NotFoundException('Candidato não encontrado.');
    const role = await this.prisma.role.findUnique({ where: { name: 'COLABORADOR' } });
    if (!role) throw new ConflictException('O papel COLABORADOR não existe.');

    // `invite` cria a conta pendente e envia o convite; aceita os restantes campos do CreateUserDto.
    const dto: InviteUserDto & Partial<CreateUserDto> = {
      fullName: candidate.fullName,
      email: candidate.email,
      roleId: role.id,
      departmentId: o.departmentId ?? o.application.vacancy?.departmentId ?? undefined,
      positionId: o.application.vacancy?.positionId ?? undefined,
      phone: candidate.phone ?? undefined,
      birthDate: candidate.birthDate?.toISOString(),
      nationality: candidate.nationality ?? undefined,
      identificationNumber: decryptPii(candidate.documentNumberEnc) ?? undefined,
      hireDate: (o.startDate ?? new Date()).toISOString(),
      contractType: o.contractType ?? undefined,
    };
    const { userId } = await this.users.invite(dto);
    const plan = await this.prisma.onboardingPlan.findFirst({
      where: { userId },
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    await this.prisma.jobOffer.update({
      where: { id },
      data: { hiredUserId: userId, onboardingPlanId: plan?.id ?? null },
    });
    await this.prisma.candidate.update({ where: { id: candidate.id }, data: { userId } });
    await this.audit.log(actorId, 'HIRE', RECRUITMENT_AUDIT.offer, id, {
      userId,
      onboardingPlanId: plan?.id ?? null,
    });
    return { userId, onboardingPlanId: plan?.id ?? null };
  }

  private async closeVacancyIfFilled(o: OfferRow) {
    const v = o.application.vacancy;
    if (!v) return;
    const hired = await this.prisma.jobApplication.count({
      where: { tenantId: o.tenantId, vacancyId: v.id, status: 'HIRED' },
    });
    if (hired >= v.headcount) {
      await this.prisma.vacancy.update({
        where: { id: v.id },
        data: { status: 'FILLED', closedAt: new Date() },
      });
    }
  }

  // ─── Expiração ───────────────────────────────────────────────────────────

  /** Diariamente: expira propostas fora de prazo e avisa os criadores das que expiram em 2 dias. */
  @Cron('15 6 * * *')
  async expireOffers(): Promise<void> {
    const now = new Date();
    const soon = new Date(now.getTime() + 2 * 86_400_000);
    try {
      const expired = await this.prisma.jobOffer.findMany({
        where: { status: { in: ['SENT', 'NEGOTIATING'] }, validUntil: { lt: now } },
        select: { id: true, createdById: true },
      });
      for (const e of expired) {
        await this.prisma.jobOffer.update({
          where: { id: e.id },
          data: { status: 'EXPIRED', accessTokenHash: null },
        });
        await this.notifyUser(
          e.createdById,
          'Proposta expirada',
          'Uma proposta enviada expirou sem resposta.',
        );
      }
      const warn = await this.prisma.jobOffer.findMany({
        where: { status: { in: ['SENT', 'NEGOTIATING'] }, validUntil: { gte: now, lt: soon } },
        select: { createdById: true, positionTitle: true },
      });
      for (const w of warn) {
        await this.notifyUser(
          w.createdById,
          'Proposta a expirar',
          `A proposta para ${w.positionTitle} expira em menos de 2 dias.`,
        );
      }
    } catch (e) {
      this.logger.error(`Falha na expiração de propostas: ${(e as Error).message}`);
    }
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  /** O salário proposto não pode exceder o limite da requisição que originou a vaga. */
  private validateAgainstRequisition(
    salary: number,
    req: { salaryMax: Prisma.Decimal | null; approvedBudget: Prisma.Decimal | null } | null,
  ) {
    if (req?.salaryMax && salary > Number(req.salaryMax)) {
      throw new BadRequestException(
        `O salário proposto excede o máximo aprovado na requisição (${formatAmount(Number(req.salaryMax))}).`,
      );
    }
  }

  private async notifyApprovers(role: RecruitmentApprovalRole, candidate: string) {
    try {
      const roles = (APPROVAL_STEP_ROLES[role] ?? []) as string[];
      const us = await this.prisma.user.findMany({
        where: { active: true, role: { name: { in: roles } } },
        select: { id: true },
        take: 50,
      });
      await Promise.all(
        us.map(u =>
          this.notifyUser(
            u.id,
            'Proposta para aprovar',
            `A proposta a ${candidate} aguarda a sua decisão.`,
          ),
        ),
      );
    } catch (e) {
      this.logger.warn(`Falha ao notificar aprovadores: ${(e as Error).message}`);
    }
  }

  private async notifyUser(userId: number, title: string, message: string) {
    try {
      await this.notifications.sendToUser(userId, {
        type: 'RECRUITMENT_OFFER',
        title,
        message: message.slice(0, 500),
      });
    } catch (e) {
      this.logger.warn(`Falha ao notificar utilizador ${userId}: ${(e as Error).message}`);
    }
  }

  private async sendEmail(o: OfferRow, subject: string, body: string) {
    let status = 'SENT';
    try {
      await this.mail.sendNotification(o.application.candidate.email, subject, body);
    } catch (e) {
      status = 'FAILED';
      this.logger.warn(`Falha ao enviar e-mail da proposta: ${(e as Error).message}`);
    }
    await this.prisma.recruitmentCommunication.create({
      data: {
        tenantId: o.tenantId,
        candidateId: o.application.candidateId,
        applicationId: o.applicationId,
        channel: 'EMAIL',
        subject,
        // O link com o token não fica guardado em claro no histórico.
        body: `Proposta de emprego enviada (${o.positionTitle}).`,
        status,
      },
    });
  }

  private link(token: string): string {
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      'http://localhost:3000'
    ).replace(/\/+$/, '');
    return `${base}/carreiras/proposta/${token}`;
  }

  private async findByToken(token: string): Promise<OfferRow> {
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException('Proposta não encontrada.');
    const o = await this.prisma.jobOffer.findUnique({
      where: { accessTokenHash: this.hash(token) },
      include: INCLUDE,
    });
    if (!o) throw new NotFoundException('Proposta não encontrada.');
    if (!LIVE.includes(o.status)) {
      throw new ConflictException('Esta proposta já não aceita respostas.');
    }
    if (o.validUntil && o.validUntil.getTime() < Date.now()) {
      await this.prisma.jobOffer.update({
        where: { id: o.id },
        data: { status: 'EXPIRED', accessTokenHash: null },
      });
      throw new ConflictException('Esta proposta expirou.');
    }
    return o;
  }

  /** Nunca expõe o hash do token. */
  private present(o: OfferRow) {
    const { accessTokenHash: _t, ...rest } = o;
    return rest;
  }

  private hash(t: string): string {
    return createHash('sha256').update(t).digest('hex');
  }

  private assertAdmin(user: CurrentUserData) {
    assertCanWrite(user);
    if (!isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Só o RH ou o administrador gerem propostas.');
    }
  }

  private assertCanRead(user: CurrentUserData) {
    const role = roleNameOf(user);
    if (isRecruitmentAdmin(user) || role === 'AUDITOR' || role === 'DIRECTOR') return;
    throw new ForbiddenException('Sem acesso às propostas.');
  }

  private async findOrThrow(id: string): Promise<OfferRow> {
    const tenantId = await this.settings.resolveTenantId();
    const o = await this.prisma.jobOffer.findFirst({ where: { id, tenantId }, include: INCLUDE });
    if (!o) throw new NotFoundException('Proposta não encontrada.');
    return o;
  }
}
