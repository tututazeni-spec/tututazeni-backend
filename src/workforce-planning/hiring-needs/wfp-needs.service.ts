// src/workforce-planning/hiring-needs/wfp-needs.service.ts
// 12.3 Planeamento de necessidades: necessidades de contratação derivadas do plano e do headcount.
// Aprovar uma necessidade NÃO contrata ninguém: só o botão «Criar requisição» gera uma requisição de
// vaga no Recrutamento (ligação bidirecional por `requisitionId`; o estado reflete-se ao listar).
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WfpNeedStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { RequisitionsService } from '../../recruitment/requisitions/requisitions.service';
import { CreateRequisitionDto } from '../../recruitment/requisitions/requisitions.dto';
import { WfpAccessService, WfpScope, pageParams } from '../wfp-access.service';
import { WfpApprovalService } from '../wfp-approval.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WfpDataService } from '../wfp-data.service';
import { hiringCost, openByDate, staffingGap } from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WfpHeadcountService } from '../headcount/wfp-headcount.service';
import { WFP_AUDIT } from '../wfp.constants';
import {
  CreateNeedDto,
  CreateRequisitionFromNeedDto,
  GenerateNeedsDto,
  NeedActionDto,
  NeedQueryDto,
  UpdateNeedDto,
} from '../wfp.dto';

const EDITABLE: WfpNeedStatus[] = ['DRAFT', 'PROPOSED'];
const STATUSES = new Set<string>([
  'DRAFT',
  'PROPOSED',
  'IN_REVIEW',
  'APPROVED',
  'CONVERTED',
  'REJECTED',
  'CANCELLED',
]);

@Injectable()
export class WfpNeedsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly approvals: WfpApprovalService,
    private readonly settings: WfpSettingsService,
    private readonly requisitions: RequisitionsService,
    private readonly headcount: WfpHeadcountService,
  ) {}

  private async chargesPct(
    tenantId: string,
  ): Promise<{ pct: number; settings: Awaited<ReturnType<WfpSettingsService['get']>> }> {
    const s = await this.settings.get(tenantId);
    if (s.employerChargesPct != null) return { pct: Number(s.employerChargesPct), settings: s };
    const base = await this.data.payrollBaseline();
    return { pct: base.derivedChargesPct, settings: s };
  }

  private async nextCode(tenantId: string): Promise<string> {
    const year = new Date().getUTCFullYear();
    const n = await this.prisma.wfpHiringNeed.count({
      where: { tenantId, code: { startsWith: `NEC-${year}-` } },
    });
    return `NEC-${year}-${String(n + 1).padStart(4, '0')}`;
  }

  private async estimate(
    tenantId: string,
    dto: { quantity?: number; salaryMin?: number | null; salaryMax?: number | null },
  ) {
    const { pct, settings } = await this.chargesPct(tenantId);
    return hiringCost(
      dto.quantity ?? 1,
      dto.salaryMin,
      dto.salaryMax,
      pct,
      settings.recruitmentCostPerHire,
    );
  }

  async list(scope: WfpScope, q: NeedQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.WfpHiringNeedWhereInput = {
      tenantId,
      ...(q.status && STATUSES.has(q.status) ? { status: q.status as WfpNeedStatus } : {}),
      ...(q.planVersionId ? { planVersionId: q.planVersionId } : {}),
      ...(q.departmentId != null ? { departmentId: q.departmentId } : {}),
      ...(q.search ? { title: { contains: q.search, mode: 'insensitive' } } : {}),
      ...this.access.departmentFilter(scope),
    };
    if (q.departmentId != null) this.access.assertDepartment(scope, q.departmentId);
    const [rows, total] = await Promise.all([
      this.prisma.wfpHiringNeed.findMany({ where, orderBy: [{ neededBy: 'asc' }], skip, take }),
      this.prisma.wfpHiringNeed.count({ where }),
    ]);
    const reqIds = rows.map(r => r.requisitionId).filter((x): x is string => !!x);
    const reqs = reqIds.length
      ? await this.prisma.jobRequisition.findMany({
          where: { id: { in: reqIds } },
          select: {
            id: true,
            code: true,
            status: true,
            headcount: true,
            vacancies: { select: { status: true, headcount: true } },
          },
        })
      : [];
    const byId = new Map(reqs.map(r => [r.id, r]));
    const s = await this.settings.get(tenantId);
    const leadDays = (await this.data.avgTimeToFillDays()) ?? s.defaultHiringLeadDays;
    const names = await this.data.departmentNames();
    return {
      page,
      limit,
      total,
      rows: rows.map(r => {
        const req = r.requisitionId ? byId.get(r.requisitionId) : undefined;
        const filled = req
          ? req.vacancies.filter(v => v.status === 'FILLED').reduce((a, v) => a + v.headcount, 0)
          : 0;
        return {
          ...r,
          department: r.departmentId != null ? (names.get(r.departmentId) ?? null) : null,
          openBy: openByDate(r.neededBy, leadDays),
          requisition: req ? { id: req.id, code: req.code, status: req.status, filled } : null,
        };
      }),
    };
  }

  async create(user: CurrentUserData, scope: WfpScope, dto: CreateNeedDto) {
    this.access.assertCanWrite(user);
    this.access.assertDepartment(scope, dto.departmentId);
    if (dto.salaryMin != null && dto.salaryMax != null && dto.salaryMin > dto.salaryMax) {
      throw new BadRequestException('A faixa salarial mínima não pode exceder a máxima.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const estimatedCost = await this.estimate(tenantId, dto);
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const row = await this.prisma.wfpHiringNeed.create({
          data: {
            ...dto,
            neededBy: new Date(dto.neededBy),
            tenantId,
            code: await this.nextCode(tenantId),
            origin: scope.isAdmin ? 'PLAN' : 'MANAGER',
            proposedById: user.id,
            estimatedCost,
          },
        });
        await this.audit.log(user.id, 'CREATE', WFP_AUDIT.NEED, row.id, { code: row.code });
        return row;
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') continue;
        throw e;
      }
    }
    throw new BadRequestException('Não foi possível gerar um código único. Tente novamente.');
  }

  private async findNeed(scope: WfpScope, id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpHiringNeed.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Necessidade não encontrada.');
    this.access.assertDepartment(scope, row.departmentId);
    return row;
  }

  async get(scope: WfpScope, id: string) {
    const row = await this.findNeed(scope, id);
    return { ...row, approvals: await this.approvals.history(row.tenantId, 'NEED', id) };
  }

  async update(user: CurrentUserData, scope: WfpScope, id: string, dto: UpdateNeedDto) {
    this.access.assertCanWrite(user);
    const row = await this.findNeed(scope, id);
    if (!EDITABLE.includes(row.status))
      throw new BadRequestException('A necessidade já não pode ser editada.');
    if (!scope.isAdmin && row.proposedById !== user.id) {
      throw new ForbiddenException('Só quem propôs ou o RH pode alterar a necessidade.');
    }
    if (dto.departmentId != null) this.access.assertDepartment(scope, dto.departmentId);
    const merged = {
      quantity: dto.quantity ?? row.quantity,
      salaryMin: dto.salaryMin ?? (row.salaryMin ? Number(row.salaryMin) : null),
      salaryMax: dto.salaryMax ?? (row.salaryMax ? Number(row.salaryMax) : null),
    };
    const updated = await this.prisma.wfpHiringNeed.update({
      where: { id },
      data: {
        ...dto,
        ...(dto.neededBy ? { neededBy: new Date(dto.neededBy) } : {}),
        estimatedCost: await this.estimate(row.tenantId, merged),
      },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.NEED, id, { changed: Object.keys(dto) });
    return updated;
  }

  /** Fluxo: gestor propõe → RH revê → direção aprova. */
  async act(user: CurrentUserData, scope: WfpScope, id: string, dto: NeedActionDto) {
    this.access.assertCanWrite(user);
    const row = await this.findNeed(scope, id);
    const next = this.transition(scope, user, row, dto.action);
    if ((dto.action === 'REJECT' || dto.action === 'CANCEL') && !dto.comment?.trim()) {
      throw new BadRequestException('Indique o motivo.');
    }
    const updated = await this.prisma.wfpHiringNeed.update({
      where: { id },
      data: { status: next },
    });
    const map = {
      SUBMIT: 'SUBMIT',
      REVIEW: 'VALIDATE',
      APPROVE: 'APPROVE',
      REJECT: 'REJECT',
      CANCEL: 'REJECT',
      REOPEN: 'RETURN',
    } as const;
    await this.approvals.record(
      row.tenantId,
      'NEED',
      id,
      map[dto.action],
      user.id,
      scope.roleName,
      dto.comment,
    );
    await this.audit.log(user.id, dto.action, WFP_AUDIT.NEED, id, { from: row.status, to: next });
    return updated;
  }

  private transition(
    scope: WfpScope,
    user: CurrentUserData,
    row: { status: WfpNeedStatus; proposedById: number },
    action: NeedActionDto['action'],
  ): WfpNeedStatus {
    const bad = (): never => {
      throw new BadRequestException(`A ação «${action}» não é possível no estado «${row.status}».`);
    };
    switch (action) {
      case 'SUBMIT':
        if (row.status !== 'DRAFT') return bad();
        if (!scope.isAdmin && row.proposedById !== user.id)
          throw new ForbiddenException('Só quem propôs pode submeter.');
        return 'PROPOSED';
      case 'REVIEW':
        if (row.status !== 'PROPOSED') return bad();
        this.access.assertAuthority(scope, 'VALIDATE');
        return 'IN_REVIEW';
      case 'APPROVE':
        if (row.status !== 'IN_REVIEW') return bad();
        this.access.assertAuthority(scope, 'APPROVE');
        return 'APPROVED';
      case 'REJECT':
        if (row.status !== 'IN_REVIEW' && row.status !== 'PROPOSED') return bad();
        if (!scope.isAdmin && !scope.isDirector)
          throw new ForbiddenException('Sem permissão para rejeitar.');
        return 'REJECTED';
      case 'CANCEL':
        if (row.status === 'CONVERTED' || row.status === 'CANCELLED') return bad();
        if (!scope.isAdmin && row.proposedById !== user.id)
          throw new ForbiddenException('Sem permissão para cancelar.');
        return 'CANCELLED';
      case 'REOPEN':
        if (row.status !== 'REJECTED' && row.status !== 'CANCELLED') return bad();
        this.access.assertAuthority(scope, 'RETURN');
        return 'DRAFT';
    }
  }

  /** Gera necessidades automáticas a partir de uma versão de plano (lacuna = previsto − atual − pipeline). */
  async generate(user: CurrentUserData, scope: WfpScope, dto: GenerateNeedsDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const tenantId = await this.settings.resolveTenantId();
    const version = await this.prisma.wfpPlanVersion.findFirst({
      where: { id: dto.planVersionId, tenantId },
      include: { plan: true },
    });
    if (!version) throw new NotFoundException('Versão do plano não encontrada.');
    const lines = await this.prisma.wfpPositionPlan.findMany({
      where: { versionId: dto.planVersionId, positionId: null },
    });
    if (!lines.length)
      throw new BadRequestException('A versão não tem previsão. Calcule a previsão primeiro.');
    const period = dto.period ?? [...new Set(lines.map(l => l.period))].sort().at(-1);
    const s = await this.settings.get(tenantId);
    const [byDept, pipeline, existing] = await Promise.all([
      this.data.headcountByDepartment(Number(s.partTimeFtePct)),
      this.data.pipelineByDepartment(),
      this.prisma.wfpHiringNeed.findMany({
        where: {
          tenantId,
          planVersionId: dto.planVersionId,
          origin: 'PLAN',
          status: { notIn: ['REJECTED', 'CANCELLED'] },
        },
        select: { departmentId: true, quantity: true },
      }),
    ]);
    const already = new Map<number | null, number>();
    for (const e of existing)
      already.set(e.departmentId, (already.get(e.departmentId) ?? 0) + e.quantity);
    const neededBy = new Date(Date.UTC(version.plan.fiscalYear, 0, 1));
    const created: string[] = [];
    for (const l of lines.filter(x => x.period === period)) {
      const cur = byDept.get(l.departmentId)?.count ?? 0;
      const gap = staffingGap(
        l.plannedHeadcount,
        cur,
        (pipeline.get(l.departmentId) ?? 0) + (already.get(l.departmentId) ?? 0),
      );
      if (gap <= 0) continue;
      const need = await this.prisma.wfpHiringNeed.create({
        data: {
          tenantId,
          code: await this.nextCode(tenantId),
          planVersionId: dto.planVersionId,
          departmentId: l.departmentId,
          title: `Reforço de efetivos (${period})`,
          quantity: gap,
          neededBy,
          reason: 'GROWTH',
          origin: 'PLAN',
          proposedById: user.id,
          justification: `Gerada pelo plano ${version.plan.code} v${version.version}: previsto ${l.plannedHeadcount}, atual ${cur}.`,
          estimatedCost: await this.estimate(tenantId, { quantity: gap }),
        },
      });
      created.push(need.id);
    }
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.NEED, dto.planVersionId, {
      generated: created.length,
      period,
    });
    return { generated: created.length, ids: created };
  }

  /** Cria a requisição de vaga no Recrutamento (só necessidades aprovadas). */
  async createRequisition(
    user: CurrentUserData,
    scope: WfpScope,
    id: string,
    dto: CreateRequisitionFromNeedDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const row = await this.findNeed(scope, id);
    if (row.status !== 'APPROVED')
      throw new BadRequestException('Só necessidades aprovadas geram requisição.');
    if (row.requisitionId) throw new BadRequestException('Esta necessidade já tem requisição.');
    if (row.alternative !== 'HIRE') {
      throw new BadRequestException(
        'A alternativa escolhida não é contratação. Altere-a para gerar a requisição.',
      );
    }
    if (row.departmentId != null) {
      const check = await this.headcount.check(scope, {
        departmentId: row.departmentId,
        quantity: row.quantity,
      });
      if (check.requiresException && !dto.exceptionJustification?.trim()) {
        throw new BadRequestException(
          'A contratação ultrapassa o headcount aprovado. Indique a justificação da exceção.',
        );
      }
      if (check.requiresException) {
        await this.headcount.createException(user, scope, {
          departmentId: row.departmentId,
          positionId: row.positionId ?? undefined,
          quantity: row.quantity,
          justification: dto.exceptionJustification,
        });
      }
    }
    const req = await this.requisitions.create(user, {
      title: row.title,
      departmentId: row.departmentId ?? undefined,
      location: dto.location,
      reason:
        row.reason === 'NEW_SKILL' || row.reason === 'PROJECT'
          ? 'NEW_POSITION'
          : 'HEADCOUNT_INCREASE',
      headcount: row.quantity,
      contractType: row.contractType ?? undefined,
      salaryMin: row.salaryMin ? Number(row.salaryMin) : undefined,
      salaryMax: row.salaryMax ? Number(row.salaryMax) : undefined,
      priority: row.priority === 'CRITICAL' ? 'URGENT' : row.priority,
      deadline: row.neededBy.toISOString(),
      justification:
        row.justification ?? `Necessidade ${row.code} do Planeamento da Força de Trabalho.`,
    } satisfies CreateRequisitionDto);
    const updated = await this.prisma.wfpHiringNeed.update({
      where: { id },
      data: { status: 'CONVERTED', requisitionId: req.id },
    });
    await this.audit.log(user.id, 'CONVERT', WFP_AUDIT.NEED, id, {
      requisitionId: req.id,
      code: req.code,
    });
    return { need: updated, requisition: { id: req.id, code: req.code, status: req.status } };
  }

  /** Consolidação por departamento/função e calendário de contratação. */
  async consolidated(scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const leadDays = (await this.data.avgTimeToFillDays()) ?? s.defaultHiringLeadDays;
    const rows = await this.prisma.wfpHiringNeed.findMany({
      where: {
        tenantId,
        status: { notIn: ['REJECTED', 'CANCELLED'] },
        ...this.access.departmentFilter(scope),
      },
      orderBy: { neededBy: 'asc' },
    });
    const names = await this.data.departmentNames();
    const groups = new Map<
      string,
      {
        departmentId: number | null;
        department: string;
        title: string;
        quantity: number;
        cost: Prisma.Decimal;
        maxPriority: string;
      }
    >();
    const order = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
    for (const r of rows) {
      const k = `${r.departmentId ?? 'N'}|${r.title.toLowerCase()}`;
      const g = groups.get(k) ?? {
        departmentId: r.departmentId,
        department:
          r.departmentId != null ? (names.get(r.departmentId) ?? '—') : 'Sem departamento',
        title: r.title,
        quantity: 0,
        cost: new Prisma.Decimal(0),
        maxPriority: 'LOW',
      };
      g.quantity += r.quantity;
      g.cost = g.cost.plus(r.estimatedCost ?? 0);
      if (order.indexOf(r.priority) > order.indexOf(g.maxPriority)) g.maxPriority = r.priority;
      groups.set(k, g);
    }
    const calendar = rows.map(r => ({
      id: r.id,
      code: r.code,
      title: r.title,
      quantity: r.quantity,
      status: r.status,
      priority: r.priority,
      departmentId: r.departmentId,
      neededBy: r.neededBy,
      openBy: openByDate(r.neededBy, leadDays),
    }));
    return { groups: [...groups.values()], calendar, leadDays };
  }

  async kpis(scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    const where = { tenantId, ...this.access.departmentFilter(scope) };
    const rows = await this.prisma.wfpHiringNeed.findMany({
      where,
      select: { status: true, quantity: true, estimatedCost: true, requisitionId: true },
    });
    const count = (st: WfpNeedStatus[]) =>
      rows.filter(r => st.includes(r.status)).reduce((a, r) => a + r.quantity, 0);
    const active = rows.filter(r => !['REJECTED', 'CANCELLED'].includes(r.status));
    const converted = count(['CONVERTED']);
    const planned = active.reduce((a, r) => a + r.quantity, 0);
    return {
      open: count(['DRAFT', 'PROPOSED', 'IN_REVIEW']),
      approved: count(['APPROVED']),
      converted,
      fulfilmentPct: planned > 0 ? Math.round((converted / planned) * 1000) / 10 : null,
      estimatedCost: active
        .reduce((a, r) => a.plus(r.estimatedCost ?? 0), new Prisma.Decimal(0))
        .toFixed(2),
    };
  }
}
