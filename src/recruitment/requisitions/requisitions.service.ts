// src/recruitment/requisitions/requisitions.service.ts
// Aba 2.1 — Requisição de vagas: pedido, cadeia de aprovação configurável e histórico.
import { platformCurrency } from '../../common/utils/money-format.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  RecruitmentApprovalRole,
  RecruitmentApprovalStatus,
  RecruitmentRequisitionStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { RecruitmentAuditService } from '../recruitment-audit.service';
import { RecruitmentSettingsService } from '../settings/recruitment-settings.service';
import {
  APPROVAL_STEP_ROLES,
  RECRUITMENT_AUDIT,
  RECRUITMENT_MANAGER_ROLES,
} from '../recruitment.constants';
import {
  assertCanWrite,
  canSeeAllRecruitment,
  isRecruitmentAdmin,
  pageParams,
  roleNameOf,
} from '../recruitment-access';
import {
  CancelRequisitionDto,
  CreateRequisitionDto,
  DecideRequisitionDto,
  RequisitionQueryDto,
  UpdateRequisitionDto,
} from './requisitions.dto';

const EDITABLE: RecruitmentRequisitionStatus[] = ['DRAFT', 'CHANGES_REQUESTED'];
const OPEN_STATES: RecruitmentRequisitionStatus[] = [
  'DRAFT',
  'IN_APPROVAL',
  'CHANGES_REQUESTED',
  'APPROVED',
];

const INCLUDE = { approvals: { orderBy: { step: 'asc' as const } } };

type RequisitionWithApprovals = Prisma.JobRequisitionGetPayload<{ include: typeof INCLUDE }>;

@Injectable()
export class RequisitionsService {
  private readonly logger = new Logger(RequisitionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: RecruitmentSettingsService,
    private readonly audit: RecruitmentAuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── CRUD ────────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateRequisitionDto) {
    assertCanWrite(user);
    this.validateBusinessRules(dto);
    const tenantId = await this.settings.resolveTenantId();
    const { attachments, deadline, ...rest } = dto;

    // O código é sequencial por tenant/ano; em corrida (P2002) repete com o seguinte.
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = await this.nextCode(tenantId);
      try {
        const row = await this.prisma.jobRequisition.create({
          data: {
            ...rest,
            currency: rest.currency ?? platformCurrency(),
            tenantId,
            code,
            requesterId: user.id,
            deadline: deadline ? new Date(deadline) : undefined,
            attachments: attachments ?? undefined,
          },
          include: INCLUDE,
        });
        await this.audit.log(user.id, 'CREATE', RECRUITMENT_AUDIT.requisition, row.id, { code });
        return row;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new ConflictException('Não foi possível gerar um código único. Tente novamente.');
  }

  async list(user: CurrentUserData, query: RequisitionQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);

    const where: Prisma.JobRequisitionWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.departmentId) where.departmentId = query.departmentId;
    if (query.priority) where.priority = query.priority;
    if (query.q) {
      where.OR = [
        { code: { contains: query.q, mode: 'insensitive' } },
        { title: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    this.applyScope(where, user);

    const [data, total] = await Promise.all([
      this.prisma.jobRequisition.findMany({
        where,
        include: INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.jobRequisition.count({ where }),
    ]);
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const row = await this.findOrThrow(id);
    this.assertCanAccess(user, row);
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateRequisitionDto) {
    assertCanWrite(user);
    const row = await this.findOrThrow(id);
    this.assertOwnerOrAdmin(user, row);
    if (!EDITABLE.includes(row.status)) {
      throw new ConflictException('Só é possível editar requisições em rascunho ou devolvidas.');
    }
    this.validateBusinessRules({ ...row, ...dto });
    const { attachments, deadline, ...rest } = dto;
    const updated = await this.prisma.jobRequisition.update({
      where: { id },
      data: {
        ...rest,
        deadline: deadline ? new Date(deadline) : undefined,
        attachments: attachments ?? undefined,
      },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'UPDATE', RECRUITMENT_AUDIT.requisition, id, {
      changed: Object.keys(dto),
    });
    return updated;
  }

  // ─── Fluxo de aprovação ──────────────────────────────────────────────────

  /** Submete (ou re-submete após «devolvida») a requisição à cadeia configurada. */
  async submit(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const row = await this.findOrThrow(id);
    this.assertOwnerOrAdmin(user, row);
    if (!EDITABLE.includes(row.status)) {
      throw new ConflictException('Esta requisição já foi submetida.');
    }
    this.validateBusinessRules(row, true);

    const chain = (await this.settings.get()).requisitionChain;
    const now = new Date();

    const updated = await this.prisma.$transaction(async tx => {
      await tx.requisitionApproval.deleteMany({ where: { requisitionId: id } });
      await tx.requisitionApproval.createMany({
        data: chain.map((role, step) => ({
          tenantId: row.tenantId,
          requisitionId: id,
          step,
          role,
          // O gestor requisitante é quem submete: o passo «MANAGER» fica aprovado à partida.
          status: role === 'MANAGER' ? RecruitmentApprovalStatus.APPROVED : undefined,
          approverId: role === 'MANAGER' ? user.id : undefined,
          comment: role === 'MANAGER' ? 'Submetido pelo gestor requisitante.' : undefined,
          decidedAt: role === 'MANAGER' ? now : undefined,
        })),
      });
      return tx.jobRequisition.update({
        where: { id },
        data: { status: 'IN_APPROVAL', submittedAt: now, decidedAt: null, currentStep: 0 },
        include: INCLUDE,
      });
    });

    const advanced = await this.advance(updated, user.id);
    await this.audit.log(user.id, 'SUBMIT', RECRUITMENT_AUDIT.requisition, id, { chain });
    return advanced;
  }

  async approve(user: CurrentUserData, id: string, dto: DecideRequisitionDto) {
    return this.decide(user, id, 'APPROVED', dto.comment);
  }

  async reject(user: CurrentUserData, id: string, dto: DecideRequisitionDto) {
    if (!dto.comment?.trim()) throw new BadRequestException('Indique o motivo da rejeição.');
    return this.decide(user, id, 'REJECTED', dto.comment);
  }

  async returnForChanges(user: CurrentUserData, id: string, dto: DecideRequisitionDto) {
    if (!dto.comment?.trim()) throw new BadRequestException('Indique o que deve ser ajustado.');
    return this.decide(user, id, 'RETURNED', dto.comment);
  }

  async cancel(user: CurrentUserData, id: string, dto: CancelRequisitionDto) {
    assertCanWrite(user);
    const row = await this.findOrThrow(id);
    this.assertOwnerOrAdmin(user, row);
    if (row.status === 'CANCELLED') throw new ConflictException('A requisição já está cancelada.');
    if (row.status === 'REJECTED') {
      throw new ConflictException('Uma requisição rejeitada não pode ser cancelada.');
    }
    const live = await this.prisma.vacancy.count({
      where: { tenantId: row.tenantId, requisitionId: id, status: { in: ['PUBLISHED', 'PAUSED'] } },
    });
    if (live > 0) {
      throw new ConflictException('Feche primeiro as vagas publicadas desta requisição.');
    }
    const updated = await this.prisma.jobRequisition.update({
      where: { id },
      data: { status: 'CANCELLED', cancelledReason: dto.reason, decidedAt: new Date() },
      include: INCLUDE,
    });
    await this.audit.log(user.id, 'CANCEL', RECRUITMENT_AUDIT.requisition, id, {
      from: row.status,
      reason: dto.reason,
    });
    return updated;
  }

  // ─── KPIs ────────────────────────────────────────────────────────────────

  async stats(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const scope: Prisma.JobRequisitionWhereInput = { tenantId };
    this.applyScope(scope, user);
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const [open, pending, approvedThisMonth, approvedRows] = await Promise.all([
      this.prisma.jobRequisition.count({ where: { ...scope, status: { in: OPEN_STATES } } }),
      this.prisma.jobRequisition.count({ where: { ...scope, status: 'IN_APPROVAL' } }),
      this.prisma.jobRequisition.count({
        where: { ...scope, status: 'APPROVED', decidedAt: { gte: monthStart } },
      }),
      this.prisma.jobRequisition.findMany({
        where: {
          ...scope,
          status: 'APPROVED',
          submittedAt: { not: null },
          decidedAt: { not: null },
        },
        select: { submittedAt: true, decidedAt: true },
        orderBy: { decidedAt: 'desc' },
        take: 200,
      }),
    ]);

    const days = approvedRows.map(
      r => ((r.decidedAt as Date).getTime() - (r.submittedAt as Date).getTime()) / 86_400_000,
    );
    const avgApprovalDays = days.length
      ? Math.round((days.reduce((a, b) => a + b, 0) / days.length) * 10) / 10
      : null;
    return { open, pendingApproval: pending, approvedThisMonth, avgApprovalDays };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async decide(
    user: CurrentUserData,
    id: string,
    outcome: 'APPROVED' | 'REJECTED' | 'RETURNED',
    comment?: string,
  ) {
    assertCanWrite(user);
    const row = await this.findOrThrow(id);
    if (row.status !== 'IN_APPROVAL') {
      throw new ConflictException('A requisição não está em aprovação.');
    }
    // Separação de funções: ninguém decide a sua própria requisição.
    if (row.requesterId === user.id) {
      throw new ForbiddenException('Não pode decidir uma requisição que você próprio criou.');
    }
    const step = row.approvals.find(a => a.step === row.currentStep && a.status === 'PENDING');
    if (!step) throw new ConflictException('Não há nenhum passo pendente nesta requisição.');
    this.assertCanDecideStep(user, step.role, step.approverId);

    const now = new Date();
    await this.prisma.requisitionApproval.update({
      where: { id: step.id },
      data: {
        status: outcome,
        approverId: user.id,
        comment: comment?.trim() || null,
        decidedAt: now,
      },
    });

    let result: RequisitionWithApprovals;
    if (outcome === 'APPROVED') {
      const fresh = await this.findOrThrow(id);
      result = await this.advance(fresh, user.id);
    } else {
      result = await this.prisma.jobRequisition.update({
        where: { id },
        data: {
          status: outcome === 'REJECTED' ? 'REJECTED' : 'CHANGES_REQUESTED',
          decidedAt: now,
        },
        include: INCLUDE,
      });
      await this.notify(row.requesterId, outcome, row.code, comment);
    }
    await this.audit.log(user.id, `STEP_${outcome}`, RECRUITMENT_AUDIT.requisition, id, {
      step: step.step,
      role: step.role,
      comment,
    });
    return result;
  }

  /**
   * Avança para o próximo passo pendente: salta passos já aprovados; se não restar nenhum,
   * a requisição fica APROVADA. Notifica quem deve decidir a seguir.
   */
  private async advance(row: RequisitionWithApprovals, actorId: number) {
    const next = row.approvals.find(a => a.status === 'PENDING');
    if (!next) {
      const done = await this.prisma.jobRequisition.update({
        where: { id: row.id },
        data: { status: 'APPROVED', decidedAt: new Date(), currentStep: row.approvals.length },
        include: INCLUDE,
      });
      await this.notify(row.requesterId, 'FINAL_APPROVED', row.code);
      await this.audit.log(actorId, 'APPROVED', RECRUITMENT_AUDIT.requisition, row.id, {});
      return done;
    }
    const moved =
      next.step === row.currentStep
        ? row
        : await this.prisma.jobRequisition.update({
            where: { id: row.id },
            data: { currentStep: next.step },
            include: INCLUDE,
          });
    await this.notifyApprovers(next.role, row.code, next.approverId);
    return moved;
  }

  private assertCanDecideStep(
    user: CurrentUserData,
    stepRole: RecruitmentApprovalRole,
    assignedTo: number | null,
  ): void {
    const allowed = APPROVAL_STEP_ROLES[stepRole] ?? [];
    if (!(allowed as readonly string[]).includes(roleNameOf(user))) {
      throw new ForbiddenException('O seu perfil não pode decidir este passo da aprovação.');
    }
    if (assignedTo && assignedTo !== user.id && !isRecruitmentAdmin(user)) {
      throw new ForbiddenException('Este passo está atribuído a outro aprovador.');
    }
  }

  private async notifyApprovers(
    role: RecruitmentApprovalRole,
    code: string,
    assigned: number | null,
  ) {
    try {
      let ids: number[] = [];
      if (assigned) {
        ids = [assigned];
      } else {
        const roles = (APPROVAL_STEP_ROLES[role] ?? []) as string[];
        const users = await this.prisma.user.findMany({
          where: { active: true, role: { name: { in: roles } } },
          select: { id: true },
          take: 50,
        });
        ids = users.map(u => u.id);
      }
      await Promise.all(
        ids.map(userId =>
          this.notifications.sendToUser(userId, {
            type: 'RECRUITMENT_REQUISITION_PENDING',
            title: 'Requisição de vaga para aprovar',
            message: `A requisição ${code} aguarda a sua decisão.`,
            metadata: { code },
          }),
        ),
      );
    } catch (e) {
      // A notificação nunca bloqueia o fluxo de aprovação.
      this.logger.warn(`Falha ao notificar aprovadores de ${code}: ${(e as Error).message}`);
    }
  }

  private async notify(userId: number, kind: string, code: string, comment?: string) {
    const text: Record<string, string> = {
      FINAL_APPROVED: `A requisição ${code} foi aprovada. Já pode criar a vaga.`,
      REJECTED: `A requisição ${code} foi rejeitada.${comment ? ` Motivo: ${comment}` : ''}`,
      RETURNED: `A requisição ${code} foi devolvida para ajustes.${comment ? ` ${comment}` : ''}`,
    };
    try {
      await this.notifications.sendToUser(userId, {
        type: 'RECRUITMENT_REQUISITION_UPDATE',
        title: 'Requisição de vaga',
        message: (text[kind] ?? `A requisição ${code} foi actualizada.`).slice(0, 500),
        metadata: { code, kind },
      });
    } catch (e) {
      this.logger.warn(`Falha ao notificar requerente de ${code}: ${(e as Error).message}`);
    }
  }

  private validateBusinessRules(
    dto: {
      reason?: string;
      replacedEmployeeId?: number | null;
      salaryMin?: unknown;
      salaryMax?: unknown;
      title?: string;
      justification?: string | null;
    },
    forSubmit = false,
  ): void {
    if (dto.reason === 'REPLACEMENT' && !dto.replacedEmployeeId) {
      throw new BadRequestException('Indique o colaborador a substituir.');
    }
    if (
      dto.salaryMin != null &&
      dto.salaryMax != null &&
      Number(dto.salaryMin) > Number(dto.salaryMax)
    ) {
      throw new BadRequestException('A faixa salarial mínima não pode exceder a máxima.');
    }
    if (forSubmit && !dto.justification?.trim()) {
      throw new BadRequestException('A justificação é obrigatória para submeter a requisição.');
    }
  }

  /** Âmbito (regra 14): admin/RH/direção/auditoria vêem tudo; gestores só as suas ou a decidir. */
  private applyScope(where: Prisma.JobRequisitionWhereInput, user: CurrentUserData): void {
    if (canSeeAllRecruitment(user)) return;
    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []),
      { OR: [{ requesterId: user.id }, { approvals: { some: { approverId: user.id } } }] },
    ];
  }

  private assertCanAccess(user: CurrentUserData, row: RequisitionWithApprovals): void {
    if (canSeeAllRecruitment(user)) return;
    if (!(RECRUITMENT_MANAGER_ROLES as readonly string[]).includes(roleNameOf(user))) {
      throw new ForbiddenException('Sem acesso a esta requisição.');
    }
    if (row.requesterId === user.id || row.approvals.some(a => a.approverId === user.id)) return;
    throw new ForbiddenException('Sem acesso a esta requisição.');
  }

  private assertOwnerOrAdmin(user: CurrentUserData, row: RequisitionWithApprovals): void {
    if (isRecruitmentAdmin(user) || row.requesterId === user.id) return;
    throw new ForbiddenException('Só o requerente ou o RH podem alterar esta requisição.');
  }

  private async findOrThrow(id: string): Promise<RequisitionWithApprovals> {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.jobRequisition.findFirst({
      where: { id, tenantId },
      include: INCLUDE,
    });
    if (!row) throw new NotFoundException('Requisição não encontrada.');
    return row;
  }

  private async nextCode(tenantId: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    const prefix = `REQ-${year}-`;
    const last = await this.prisma.jobRequisition.findFirst({
      where: { tenantId, code: { startsWith: prefix } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    const n = last ? parseInt(last.code.slice(prefix.length), 10) + 1 : 1;
    return `${prefix}${String(n).padStart(4, '0')}`;
  }
}
