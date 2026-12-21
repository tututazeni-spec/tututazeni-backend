// src/health-safety/ppe/hs-ppe.service.ts
// Aba 10.6 — Equipamentos de proteção individual: catálogo, regras por cargo/risco, stock com
// movimentos, distribuição com termo de responsabilidade digital, devolução/perda, inspeção e
// conformidade (% de colaboradores com o EPI obrigatório em dia). Valores monetários em Decimal.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HrStatus,
  HsPpeAssignmentStatus,
  HsPpeInspectionResult,
  HsPpeType,
  HsRiskCategory,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { addMonths } from '../medical-exams/hs-exams.service';
import { HsRisksService } from '../risk-management/hs-risks.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  AssignPpeDto,
  CreatePpeTypeDto,
  InspectPpeDto,
  ListAssignmentsQueryDto,
  ReturnPpeDto,
  StockMovementDto,
  UpdatePpeTypeDto,
} from './hs-ppe.dto';

const DAY = 86_400_000;

/** O EPI é obrigatório para este cargo/categorias de risco? (puro; testável) */
export function ppeApplies(
  t: Pick<HsPpeType, 'positionIds' | 'riskCategories'>,
  positionId: number | null,
  cats: ReadonlySet<HsRiskCategory>,
): boolean {
  if (positionId !== null && t.positionIds.includes(positionId)) return true;
  return t.riskCategories.some(c => cats.has(c));
}

export interface PpeComplianceRow {
  userId: number;
  fullName: string;
  departmentId: number | null;
  required: number;
  held: number;
  missing: { typeId: string; name: string }[];
}

@Injectable()
export class HsPpeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly risks: HsRisksService,
  ) {}

  private assertCanSee(p: HsProfile): void {
    if (!(p.isAdmin || p.isReader || p.isTechnician || p.isManager)) {
      throw new ForbiddenException('Sem acesso à conformidade de EPI.');
    }
  }

  // ─── Catálogo ──────────────────────────────────────────────────────────────

  async listTypes(includeInactive = false) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsPpeType.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: { name: 'asc' },
    });
  }

  async createType(user: CurrentUserData, dto: CreatePpeTypeDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const dup = await this.prisma.hsPpeType.findUnique({
      where: { tenantId_code: { tenantId, code: dto.code } },
    });
    if (dup) throw new ConflictException('Já existe um EPI com este código.');
    const { unitCost, ...rest } = dto;
    const row = await this.prisma.hsPpeType.create({
      data: {
        tenantId,
        ...rest,
        sizes: dto.sizes ?? [],
        positionIds: dto.positionIds ?? [],
        riskCategories: dto.riskCategories ?? [],
        unitCost: unitCost !== undefined ? new Prisma.Decimal(unitCost) : null,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.PPE_TYPE, row.id, { code: row.code });
    return row;
  }

  async updateType(user: CurrentUserData, id: string, dto: UpdatePpeTypeDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsPpeType.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('EPI não encontrado.');
    const { unitCost, ...rest } = dto;
    const row = await this.prisma.hsPpeType.update({
      where: { id },
      data: {
        ...rest,
        ...(unitCost !== undefined ? { unitCost: new Prisma.Decimal(unitCost) } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.PPE_TYPE, id, { changed: Object.keys(dto) });
    return row;
  }

  // ─── Stock ─────────────────────────────────────────────────────────────────

  async listStock(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isReader || p.isTechnician)) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsPpeStock.findMany({
      where: { tenantId },
      include: { type: { select: { name: true, code: true } } },
      orderBy: [{ location: 'asc' }],
    });
    return rows.map(r => ({ ...r, belowMin: r.quantity < r.minQuantity }));
  }

  /** Entrada/saída de stock; nunca deixa o saldo negativo (atómico). */
  async moveStock(user: CurrentUserData, dto: StockMovementDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const type = await this.prisma.hsPpeType.findFirst({ where: { id: dto.typeId, tenantId } });
    if (!type) throw new NotFoundException('EPI não encontrado.');
    if (dto.delta === 0) throw new BadRequestException('A quantidade não pode ser zero.');
    const stock = await this.prisma.hsPpeStock.upsert({
      where: { tenantId_typeId_location: { tenantId, typeId: dto.typeId, location: dto.location } },
      create: {
        tenantId,
        typeId: dto.typeId,
        location: dto.location,
        minQuantity: dto.minQuantity ?? 0,
      },
      update: dto.minQuantity !== undefined ? { minQuantity: dto.minQuantity } : {},
    });
    await this.applyDelta(stock.id, dto.delta, dto.reason, user.id);
    await this.audit.log(user.id, 'STOCK_MOVE', HS_AUDIT.PPE_STOCK, stock.id, {
      delta: dto.delta,
      reason: dto.reason,
    });
    return this.prisma.hsPpeStock.findUniqueOrThrow({ where: { id: stock.id } });
  }

  private async applyDelta(stockId: string, delta: number, reason: string, userId: number) {
    const res = await this.prisma.hsPpeStock.updateMany({
      where: { id: stockId, ...(delta < 0 ? { quantity: { gte: -delta } } : {}) },
      data: { quantity: { increment: delta } },
    });
    if (res.count === 0) throw new BadRequestException('Stock insuficiente.');
    await this.prisma.hsPpeStockMovement.create({
      data: { stockId, delta, reason, createdById: userId },
    });
  }

  private async stockAt(tenantId: string, typeId: string, location: string) {
    return this.prisma.hsPpeStock.findUnique({
      where: { tenantId_typeId_location: { tenantId, typeId, location } },
    });
  }

  // ─── Distribuição ──────────────────────────────────────────────────────────

  async assign(user: CurrentUserData, dto: AssignPpeDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const [target, type] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: dto.userId }, select: { id: true } }),
      this.prisma.hsPpeType.findFirst({ where: { id: dto.typeId, tenantId, isActive: true } }),
    ]);
    if (!target) throw new NotFoundException('Colaborador não encontrado.');
    if (!type) throw new NotFoundException('EPI não encontrado.');
    if (dto.size && type.sizes.length && !type.sizes.includes(dto.size)) {
      throw new BadRequestException('Tamanho indisponível para este EPI.');
    }
    const quantity = dto.quantity ?? 1;
    let stockId: string | null = null;
    if (dto.stockLocation) {
      const stock = await this.stockAt(tenantId, dto.typeId, dto.stockLocation);
      if (!stock) throw new BadRequestException('Não há stock neste local.');
      await this.applyDelta(stock.id, -quantity, `Entrega a colaborador #${dto.userId}`, user.id);
      stockId = stock.id;
    }
    const now = new Date();
    const row = await this.prisma.hsPpeAssignment.create({
      data: {
        tenantId,
        userId: dto.userId,
        typeId: dto.typeId,
        stockId,
        size: dto.size,
        quantity,
        assignedAt: now,
        expiresAt: type.lifeMonths ? addMonths(now, type.lifeMonths) : null,
        unitCost: type.unitCost,
        costCenter: dto.costCenter,
        assignedById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.PPE_ASSIGNMENT, row.id, {
      userId: dto.userId,
      typeId: dto.typeId,
      quantity,
    });
    return row;
  }

  /** Termo de responsabilidade: o próprio colaborador aceita a entrega. */
  async acknowledge(user: CurrentUserData, id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsPpeAssignment.findFirst({ where: { id, tenantId } });
    if (!row || row.userId !== user.id) throw new NotFoundException('Entrega não encontrada.');
    if (row.acknowledgedAt) return row;
    const out = await this.prisma.hsPpeAssignment.update({
      where: { id },
      data: { acknowledgedAt: new Date() },
    });
    await this.audit.log(user.id, 'ACKNOWLEDGE', HS_AUDIT.PPE_ASSIGNMENT, id, {});
    return out;
  }

  async returnItem(user: CurrentUserData, id: string, dto: ReturnPpeDto) {
    this.access.assertManage(await this.access.profile(user));
    if (dto.status === HsPpeAssignmentStatus.ACTIVE) {
      throw new BadRequestException('Estado inválido para devolução.');
    }
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsPpeAssignment.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Entrega não encontrada.');
    if (row.status !== HsPpeAssignmentStatus.ACTIVE) {
      throw new BadRequestException('Esta entrega já foi encerrada.');
    }
    if (dto.status === HsPpeAssignmentStatus.RETURNED && dto.stockLocation) {
      const stock = await this.stockAt(tenantId, row.typeId, dto.stockLocation);
      if (stock) await this.applyDelta(stock.id, row.quantity, 'Devolução', user.id);
    }
    const out = await this.prisma.hsPpeAssignment.update({
      where: { id },
      data: { status: dto.status, returnedAt: new Date(), returnReason: dto.reason },
    });
    await this.audit.log(user.id, 'RETURN', HS_AUDIT.PPE_ASSIGNMENT, id, {
      status: dto.status,
      reason: dto.reason,
    });
    return out;
  }

  async inspect(user: CurrentUserData, id: string, dto: InspectPpeDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsPpeAssignment.findFirst({
      where: { id, tenantId },
      include: { type: true },
    });
    if (!row) throw new NotFoundException('Entrega não encontrada.');
    const insp = await this.prisma.hsPpeInspection.create({
      data: {
        assignmentId: id,
        inspectorId: user.id,
        result: dto.result,
        note: dto.note,
        nextDueAt: row.type.inspectionMonths
          ? addMonths(new Date(), row.type.inspectionMonths)
          : null,
      },
    });
    // EPI reprovado fica sem validade: aparece como «a renovar» e na conformidade em falta.
    if (dto.result !== HsPpeInspectionResult.OK) {
      await this.prisma.hsPpeAssignment.update({ where: { id }, data: { expiresAt: new Date() } });
    }
    await this.audit.log(user.id, 'INSPECT', HS_AUDIT.PPE_INSPECTION, insp.id, {
      assignmentId: id,
      result: dto.result,
    });
    return insp;
  }

  // ─── Listagens ─────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: ListAssignmentsQueryDto) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const visible = await this.access.visibleUserIds(p);
    const now = new Date();
    const horizon = new Date(now.getTime() + Math.max(...cfg.expiryAlertDays, 30) * DAY);
    const where: Prisma.HsPpeAssignmentWhereInput = {
      tenantId,
      ...(visible ? { userId: { in: visible } } : {}),
      ...(q.userId ? { userId: visible && !visible.includes(q.userId) ? -1 : q.userId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.typeId ? { typeId: q.typeId } : {}),
      ...(q.from || q.to
        ? { assignedAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
      ...(q.expiring === 'true'
        ? { status: HsPpeAssignmentStatus.ACTIVE, expiresAt: { lte: horizon } }
        : {}),
    };
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const [rows, total] = await Promise.all([
      this.prisma.hsPpeAssignment.findMany({
        where,
        include: { type: { select: { name: true, category: true } } },
        orderBy: { assignedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.hsPpeAssignment.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.userId) } },
      select: { id: true, fullName: true },
    });
    const name = new Map(users.map(u => [u.id, u.fullName]));
    const data = rows.map(r => ({
      id: r.id,
      userId: r.userId,
      fullName: name.get(r.userId) ?? '—',
      typeId: r.typeId,
      typeName: r.type.name,
      category: r.type.category,
      size: r.size,
      quantity: r.quantity,
      assignedAt: r.assignedAt,
      expiresAt: r.expiresAt,
      status: r.status,
      acknowledgedAt: r.acknowledgedAt,
      expired:
        r.status === HsPpeAssignmentStatus.ACTIVE && r.expiresAt !== null && r.expiresAt < now,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async mine(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsPpeAssignment.findMany({
      where: { tenantId, userId: user.id },
      include: { type: { select: { name: true, category: true } } },
      orderBy: { assignedAt: 'desc' },
      take: 100,
    });
    const required = await this.requiredFor(tenantId, user.id);
    return { assignments: rows, required };
  }

  // ─── Conformidade ──────────────────────────────────────────────────────────

  /** EPI obrigatório de um colaborador (por cargo/risco) e se já o tem válido. */
  async requiredFor(tenantId: string, userId: number) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { positionId: true },
    });
    const [types, cats, held] = await Promise.all([
      this.prisma.hsPpeType.findMany({ where: { tenantId, isActive: true } }),
      this.risks.riskCategoriesForPosition(tenantId, u?.positionId),
      this.prisma.hsPpeAssignment.findMany({
        where: {
          tenantId,
          userId,
          status: HsPpeAssignmentStatus.ACTIVE,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
        select: { typeId: true },
      }),
    ]);
    const heldIds = new Set(held.map(h => h.typeId));
    return types
      .filter(t => ppeApplies(t, u?.positionId ?? null, new Set(cats)))
      .map(t => ({ typeId: t.id, name: t.name, category: t.category, held: heldIds.has(t.id) }));
  }

  /** Conformidade para todos os colaboradores visíveis (uma só passagem em memória). */
  async compliance(user: CurrentUserData): Promise<PpeComplianceRow[]> {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.complianceForTenant(tenantId, await this.access.visibleUserIds(p));
  }

  async complianceForTenant(
    tenantId: string,
    visible: number[] | null,
  ): Promise<PpeComplianceRow[]> {
    const now = new Date();
    const [types, users, catsByPos, held] = await Promise.all([
      this.prisma.hsPpeType.findMany({
        where: {
          tenantId,
          isActive: true,
          OR: [{ positionIds: { isEmpty: false } }, { riskCategories: { isEmpty: false } }],
        },
      }),
      this.prisma.user.findMany({
        where: { hrStatus: HrStatus.ACTIVE, ...(visible ? { id: { in: visible } } : {}) },
        select: { id: true, fullName: true, positionId: true, departmentId: true },
      }),
      this.risks.categoriesByPosition(tenantId),
      this.prisma.hsPpeAssignment.findMany({
        where: {
          tenantId,
          status: HsPpeAssignmentStatus.ACTIVE,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        select: { userId: true, typeId: true },
      }),
    ]);
    const heldBy = new Map<number, Set<string>>();
    for (const h of held) {
      const s = heldBy.get(h.userId) ?? new Set<string>();
      s.add(h.typeId);
      heldBy.set(h.userId, s);
    }
    const rows: PpeComplianceRow[] = [];
    for (const u of users) {
      const cats = u.positionId
        ? (catsByPos.get(u.positionId) ?? new Set<HsRiskCategory>())
        : new Set<HsRiskCategory>();
      const required = types.filter(t => ppeApplies(t, u.positionId, cats));
      if (required.length === 0) continue;
      const mine = heldBy.get(u.id) ?? new Set<string>();
      const missing = required
        .filter(t => !mine.has(t.id))
        .map(t => ({ typeId: t.id, name: t.name }));
      rows.push({
        userId: u.id,
        fullName: u.fullName,
        departmentId: u.departmentId,
        required: required.length,
        held: required.length - missing.length,
        missing,
      });
    }
    return rows;
  }

  async missing(user: CurrentUserData) {
    const rows = await this.compliance(user);
    const data = rows.filter(r => r.missing.length > 0);
    return { data: data.slice(0, 300), total: data.length };
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.kpisForTenant(tenantId, await this.access.visibleUserIds(p));
  }

  async kpisForTenant(tenantId: string, visible: number[] | null) {
    const cfg = await this.settings.get(tenantId);
    const now = new Date();
    const horizon = new Date(now.getTime() + Math.max(...cfg.expiryAlertDays, 30) * DAY);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const scope = visible ? { userId: { in: visible } } : {};
    const [rows, toRenew, stocks, monthAssignments] = await Promise.all([
      this.complianceForTenant(tenantId, visible),
      this.prisma.hsPpeAssignment.count({
        where: {
          tenantId,
          ...scope,
          status: HsPpeAssignmentStatus.ACTIVE,
          expiresAt: { lte: horizon },
        },
      }),
      this.prisma.hsPpeStock.findMany({
        where: { tenantId },
        select: { quantity: true, minQuantity: true },
      }),
      this.prisma.hsPpeAssignment.findMany({
        where: { tenantId, ...scope, assignedAt: { gte: monthStart } },
        select: { unitCost: true, quantity: true },
      }),
    ]);
    const compliant = rows.filter(r => r.missing.length === 0).length;
    const cost = monthAssignments.reduce(
      (s, a) => s.add((a.unitCost ?? new Prisma.Decimal(0)).mul(a.quantity)),
      new Prisma.Decimal(0),
    );
    return {
      compliancePct: rows.length === 0 ? null : Math.round((compliant / rows.length) * 100),
      toRenew,
      belowMinStock: stocks.filter(s => s.quantity < s.minQuantity).length,
      monthCost: cost.toFixed(2),
    };
  }

  /** Custos por tipo e centro de custo num período (Decimal serializado como string). */
  async costReport(user: CurrentUserData, from: Date, to: Date) {
    const p = await this.access.profile(user);
    this.assertCanSee(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsPpeAssignment.findMany({
      where: { tenantId, assignedAt: { gte: from, lte: to } },
      include: { type: { select: { name: true } } },
    });
    const byType = new Map<string, Prisma.Decimal>();
    const byCenter = new Map<string, Prisma.Decimal>();
    for (const r of rows) {
      const c = (r.unitCost ?? new Prisma.Decimal(0)).mul(r.quantity);
      byType.set(r.type.name, (byType.get(r.type.name) ?? new Prisma.Decimal(0)).add(c));
      const k = r.costCenter ?? 'Sem centro de custo';
      byCenter.set(k, (byCenter.get(k) ?? new Prisma.Decimal(0)).add(c));
    }
    const out = (m: Map<string, Prisma.Decimal>) =>
      [...m.entries()].map(([name, v]) => ({ name, cost: v.toFixed(2) }));
    return { byType: out(byType), byCostCenter: out(byCenter), deliveries: rows.length };
  }
}
