// src/health-safety/safety-policies/hs-inspections.service.ts
// Aba 10.3 (cont.) — Inspeções e auditorias de segurança com checklist, não conformidades (achados)
// com ação corretiva associada, atas da comissão de segurança e equipamentos de emergência.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HsActionStatus, HsInspectionStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CompleteInspectionDto,
  CreateEquipmentDto,
  CreateInspectionDto,
  CreateMeetingDto,
  ListInspectionsQueryDto,
  UpdateEquipmentDto,
} from './hs-policies.dto';

const DAY = 86_400_000;

@Injectable()
export class HsInspectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
  ) {}

  private assertCanRead(p: HsProfile): void {
    if (!(p.isAdmin || p.isTechnician || p.isReader || p.isCommittee)) {
      throw new ForbiddenException('Sem acesso às inspeções.');
    }
  }

  // ─── Inspeções ─────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: ListInspectionsQueryDto) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.HsInspectionWhereInput = {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.hsInspection.findMany({
        where,
        include: { findings: { select: { id: true, closedAt: true } } },
        orderBy: { plannedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.hsInspection.count({ where }),
    ]);
    const data = rows.map(({ findings, ...r }) => ({
      ...r,
      findingsTotal: findings.length,
      findingsOpen: findings.filter(f => f.closedAt === null).length,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsInspection.findFirst({
      where: { id, tenantId },
      include: { findings: { include: { actions: true } } },
    });
    if (!row) throw new NotFoundException('Inspeção não encontrada.');
    return row;
  }

  async create(user: CurrentUserData, dto: CreateInspectionDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsInspection.create({
      data: {
        tenantId,
        title: dto.title,
        location: dto.location,
        departmentId: dto.departmentId,
        plannedAt: dto.plannedAt,
        inspectorId: dto.inspectorId,
        checklist: (dto.checklist ?? []).map(c => ({
          item: c.item,
          ok: null as boolean | null,
          note: null as string | null,
        })),
      },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.INSPECTION, row.id, { title: row.title });
    return row;
  }

  /** Conclui a inspeção: checklist preenchida + achados (e, opcionalmente, a ação corretiva de cada um). */
  async complete(user: CurrentUserData, id: string, dto: CompleteInspectionDto) {
    const p = await this.access.profile(user);
    this.access.assertCanWrite(p);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsInspection.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Inspeção não encontrada.');
    if (!(p.isAdmin || p.isTechnician || cur.inspectorId === user.id)) {
      throw new ForbiddenException('Só o inspetor ou a gestão concluem a inspeção.');
    }
    if (cur.status !== HsInspectionStatus.PLANNED) {
      throw new BadRequestException('Esta inspeção já não está planeada.');
    }
    const findings = dto.findings ?? [];
    for (const f of findings) {
      if (f.actionResponsibleId && !f.actionDueAt) {
        throw new BadRequestException('Indique o prazo da ação corretiva.');
      }
    }
    await this.prisma.$transaction(async tx => {
      await tx.hsInspection.update({
        where: { id },
        data: {
          status: HsInspectionStatus.DONE,
          performedAt: new Date(),
          checklist: dto.checklist.map(c => ({
            item: c.item,
            ok: c.ok ?? null,
            note: c.note ?? null,
          })),
        },
      });
      for (const f of findings) {
        const finding = await tx.hsInspectionFinding.create({
          data: { tenantId, inspectionId: id, description: f.description, severity: f.severity },
        });
        if (f.actionResponsibleId && f.actionDueAt) {
          await tx.hsCorrectiveAction.create({
            data: {
              tenantId,
              findingId: finding.id,
              title: `Corrigir: ${f.description.slice(0, 120)}`,
              responsibleId: f.actionResponsibleId,
              dueAt: f.actionDueAt,
              createdById: user.id,
            },
          });
        }
      }
    });
    await this.audit.log(user.id, 'COMPLETE', HS_AUDIT.INSPECTION, id, {
      findings: findings.length,
    });
    return this.prisma.hsInspection.findUniqueOrThrow({
      where: { id },
      include: { findings: { include: { actions: true } } },
    });
  }

  async cancel(user: CurrentUserData, id: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsInspection.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Inspeção não encontrada.');
    if (cur.status !== HsInspectionStatus.PLANNED) {
      throw new BadRequestException('Só é possível cancelar inspeções planeadas.');
    }
    const row = await this.prisma.hsInspection.update({
      where: { id },
      data: { status: HsInspectionStatus.CANCELLED },
    });
    await this.audit.log(user.id, 'CANCEL', HS_AUDIT.INSPECTION, id, {});
    return row;
  }

  /** Fecha uma não conformidade: exige que as ações associadas estejam concluídas ou verificadas. */
  async closeFinding(user: CurrentUserData, findingId: string) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const f = await this.prisma.hsInspectionFinding.findFirst({
      where: { id: findingId, tenantId },
      include: { actions: true },
    });
    if (!f) throw new NotFoundException('Achado não encontrado.');
    const pending = f.actions.filter(
      a => a.status === HsActionStatus.OPEN || a.status === HsActionStatus.IN_PROGRESS,
    );
    if (pending.length > 0) {
      throw new BadRequestException('Conclua primeiro as ações corretivas deste achado.');
    }
    const row = await this.prisma.hsInspectionFinding.update({
      where: { id: findingId },
      data: { closedAt: new Date() },
    });
    await this.audit.log(user.id, 'CLOSE', HS_AUDIT.INSPECTION, findingId, {});
    return row;
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.kpisForTenant(tenantId);
  }

  async kpisForTenant(tenantId: string) {
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const [done, planned, openFindings, closedOnTime, closedTotal] = await Promise.all([
      this.prisma.hsInspection.count({
        where: {
          tenantId,
          status: HsInspectionStatus.DONE,
          performedAt: { gte: monthStart, lt: monthEnd },
        },
      }),
      this.prisma.hsInspection.count({
        where: {
          tenantId,
          status: { not: HsInspectionStatus.CANCELLED },
          plannedAt: { gte: monthStart, lt: monthEnd },
        },
      }),
      this.prisma.hsInspectionFinding.count({ where: { tenantId, closedAt: null } }),
      this.prisma.hsCorrectiveAction.count({
        where: {
          tenantId,
          findingId: { not: null },
          completedAt: { not: null },
          status: { in: ['DONE', 'VERIFIED'] },
        },
      }),
      this.prisma.hsCorrectiveAction.count({
        where: { tenantId, findingId: { not: null }, status: { in: ['DONE', 'VERIFIED'] } },
      }),
    ]);
    return {
      doneMonth: done,
      plannedMonth: planned,
      openFindings,
      findingActionsDone: closedOnTime,
      findingActionsTotal: closedTotal,
    };
  }

  // ─── Reuniões / comissão de segurança ──────────────────────────────────────

  async listMeetings(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.hsSafetyMeeting.findMany({
      where: { tenantId },
      orderBy: { heldAt: 'desc' },
      take: 100,
    });
  }

  async createMeeting(user: CurrentUserData, dto: CreateMeetingDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsSafetyMeeting.create({
      data: { tenantId, ...dto, attendeeIds: dto.attendeeIds ?? [], createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.MEETING, row.id, { title: row.title });
    return row;
  }

  // ─── Equipamentos de emergência ────────────────────────────────────────────

  async listEquipment(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsEmergencyEquipment.findMany({
      where: { tenantId, isActive: true },
      orderBy: [{ nextCheckAt: 'asc' }],
    });
    const now = Date.now();
    return rows.map(r => ({
      ...r,
      overdue:
        (r.nextCheckAt?.getTime() ?? Infinity) < now || (r.expiresAt?.getTime() ?? Infinity) < now,
      dueSoon:
        (r.nextCheckAt?.getTime() ?? Infinity) < now + 30 * DAY ||
        (r.expiresAt?.getTime() ?? Infinity) < now + 30 * DAY,
    }));
  }

  async createEquipment(user: CurrentUserData, dto: CreateEquipmentDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsEmergencyEquipment.create({ data: { tenantId, ...dto } });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.EMERGENCY_EQUIPMENT, row.id, {
      kind: row.kind,
    });
    return row;
  }

  async updateEquipment(user: CurrentUserData, id: string, dto: UpdateEquipmentDto) {
    this.access.assertManage(await this.access.profile(user));
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.hsEmergencyEquipment.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Equipamento não encontrado.');
    const row = await this.prisma.hsEmergencyEquipment.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.EMERGENCY_EQUIPMENT, id, {
      changed: Object.keys(dto),
    });
    return row;
  }
}
