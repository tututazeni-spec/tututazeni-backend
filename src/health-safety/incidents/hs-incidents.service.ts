// src/health-safety/incidents/hs-incidents.service.ts
// Aba 10.4 — Acidentes de trabalho: registo rápido (qualquer colaborador), classificação,
// investigação com causa raiz, ações corretivas, comunicações às entidades (prazos configuráveis),
// acompanhamento da baixa e fluxo Reportado → Em análise → Em investigação → Ações em curso → Encerrado.
// Privacidade: a comissão de SST só vê dados ANONIMIZADOS; chefias e colaboradores veem apenas o que
// lhes diz respeito e sem os campos de lesão/custo.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HsActionStatus,
  HsIncident,
  HsIncidentKind,
  HsRiskLevel,
  HsIncidentStatus,
  HsNotificationStatus,
  HsSickLeaveStatus,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadsService } from '../../uploads/uploads.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT, HS_UPLOAD } from '../hs.constants';
import { csvCell } from '../medical-exams/hs-exams.service';
import { HsSettingsService } from '../settings/hs-settings.service';
import { HsActionsService } from './hs-actions.service';
import {
  AddCauseDto,
  AdvanceIncidentDto,
  CreateIncidentDto,
  ListIncidentsQueryDto,
  UpdateIncidentDto,
  UpdateNotificationDto,
  UpsertInvestigationDto,
} from './hs-incidents.dto';

export const INCIDENT_OWNER = 'HS_INCIDENT';
export const NOTIFICATION_PROOF_OWNER = 'HS_INCIDENT_NOTIFICATION';
const HOUR = 3_600_000;

export const INCIDENT_FLOW: readonly HsIncidentStatus[] = [
  'REPORTED',
  'UNDER_ANALYSIS',
  'INVESTIGATING',
  'ACTIONS_IN_PROGRESS',
  'CLOSED',
];

/** Tipos que dispensam investigação formal para encerrar. (puro) */
export const LIGHT_KINDS: readonly HsIncidentKind[] = ['NEAR_MISS', 'HAZARD'];

/** Passagens de estado permitidas: avançar um passo, recuar um, ou encerrar. (puro; testável) */
export function canAdvance(from: HsIncidentStatus, to: HsIncidentStatus): boolean {
  if (from === to) return false;
  if (from === 'CLOSED') return to === 'ACTIONS_IN_PROGRESS';
  if (to === 'CLOSED') return true; // as pré-condições são verificadas à parte
  const a = INCIDENT_FLOW.indexOf(from);
  const b = INCIDENT_FLOW.indexOf(to);
  return Math.abs(a - b) === 1;
}

type Level = 'FULL' | 'LIMITED' | 'ANON';

type IncidentWithPeople = HsIncident & {
  people: {
    role: string;
    userId: number | null;
    externalName: string | null;
    statement: string | null;
    id: string;
  }[];
};

@Injectable()
export class HsIncidentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly actions: HsActionsService,
    private readonly uploads: UploadsService,
  ) {}

  private fullAccess(p: HsProfile): boolean {
    return p.isAdmin || p.isTechnician || p.isDoctor || p.isReader;
  }

  /** Âmbito de leitura: FULL (técnicos/RH/direção), ANON (comissão) ou LIMITED (os seus). */
  private levelFor(p: HsProfile): Level {
    if (this.fullAccess(p)) return 'FULL';
    if (p.isCommittee) return 'ANON';
    return 'LIMITED';
  }

  private involvedFilter(visible: number[]): Prisma.HsIncidentWhereInput {
    return {
      OR: [{ reportedById: { in: visible } }, { people: { some: { userId: { in: visible } } } }],
    };
  }

  /** Forma de saída conforme o nível: anonimiza (comissão) ou oculta lesão/custo (restantes). */
  private shape(level: Level, row: IncidentWithPeople) {
    const { people, ...base } = row;
    if (level === 'FULL') return { ...base, cost: row.cost?.toFixed(2) ?? null, people };
    if (level === 'ANON') {
      return {
        id: base.id,
        seq: base.seq,
        kind: base.kind,
        status: base.status,
        severity: base.severity,
        occurredAt: base.occurredAt,
        location: base.location,
        departmentId: base.departmentId,
        lostDays: base.lostDays,
        injuryNature: base.injuryNature,
        bodyPart: base.bodyPart,
        sickLeave: base.sickLeave,
        closedAt: base.closedAt,
        peopleCount: people.length,
      };
    }
    return {
      id: base.id,
      seq: base.seq,
      kind: base.kind,
      status: base.status,
      severity: base.severity,
      occurredAt: base.occurredAt,
      location: base.location,
      departmentId: base.departmentId,
      description: base.description,
      immediateMeasures: base.immediateMeasures,
      photoFileIds: base.photoFileIds,
      sickLeave: base.sickLeave,
      returnedAt: base.returnedAt,
      restrictionsNote: base.restrictionsNote,
      reportedById: base.reportedById,
      closedAt: base.closedAt,
      people: people.map(x => ({
        id: x.id,
        role: x.role,
        userId: x.userId,
        externalName: x.externalName,
      })),
    };
  }

  private async loadAccessible(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsIncident.findFirst({
      where: { id, tenantId },
      include: { people: true },
    });
    if (!row) throw new NotFoundException('Ocorrência não encontrada.');
    const level = this.levelFor(p);
    if (level === 'LIMITED') {
      const visible = (await this.access.visibleUserIds(p)) ?? [];
      const involved =
        visible.includes(row.reportedById) ||
        row.people.some(x => x.userId !== null && visible.includes(x.userId));
      if (!involved) throw new NotFoundException('Ocorrência não encontrada.');
    }
    return { p, tenantId, row, level };
  }

  // ─── Registo ───────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateIncidentDto) {
    const tenantId = await this.settings.resolveTenantId();
    const peopleIds = (dto.people ?? []).flatMap(x => (x.userId ? [x.userId] : []));
    if (peopleIds.length) {
      const found = await this.prisma.user.count({ where: { id: { in: peopleIds } } });
      if (found !== new Set(peopleIds).size)
        throw new BadRequestException('Pessoa envolvida inexistente.');
    }
    for (const x of dto.people ?? []) {
      if (!x.userId && !x.externalName) {
        throw new BadRequestException('Cada pessoa precisa de um colaborador ou de um nome.');
      }
    }
    const id = randomUUID();
    const claimed: string[] = [];
    try {
      for (const fileId of dto.photoFileIds ?? []) {
        await this.uploads.claim(fileId, user.id, {
          type: INCIDENT_OWNER,
          id,
          purpose: HS_UPLOAD.EVIDENCE,
        });
        claimed.push(fileId);
      }
      const entities = await this.prisma.hsNotifiableEntity.findMany({
        where: { tenantId, isActive: true, incidentKinds: { has: dto.kind } },
      });
      const row = await this.prisma.hsIncident.create({
        data: {
          id,
          tenantId,
          kind: dto.kind,
          occurredAt: dto.occurredAt,
          location: dto.location,
          departmentId: dto.departmentId,
          description: dto.description,
          severity: dto.severity,
          immediateMeasures: dto.immediateMeasures,
          equipment: dto.equipment,
          activity: dto.activity,
          photoFileIds: dto.photoFileIds ?? [],
          latitude: dto.latitude,
          longitude: dto.longitude,
          reportedById: user.id,
          people: {
            create: (dto.people ?? []).map(x => ({
              role: x.role,
              userId: x.userId,
              externalName: x.externalName,
              statement: x.statement,
            })),
          },
          notifications: {
            create: entities.map(e => ({
              tenantId,
              entityId: e.id,
              dueAt: e.deadlineHours
                ? new Date(dto.occurredAt.getTime() + e.deadlineHours * HOUR)
                : null,
            })),
          },
        },
        include: { people: true },
      });
      await this.audit.log(user.id, 'CREATE', HS_AUDIT.INCIDENT, row.id, {
        kind: row.kind,
        people: row.people.length,
      });
      return { id: row.id, seq: row.seq, status: row.status, kind: row.kind };
    } catch (e) {
      for (const f of claimed) await this.uploads.release(f);
      throw e;
    }
  }

  /**
   * Cria uma ocorrência de SST a partir de outro módulo (ex.: triagem «Segurança» das Relações
   * Laborais). Sem verificação de perfil: quem chama já decidiu. Idempotência é do chamador.
   */
  async createFromSource(
    actorId: number,
    src: {
      kind: HsIncidentKind;
      occurredAt: Date;
      location?: string | null;
      departmentId?: number | null;
      description: string;
      severity?: HsRiskLevel;
      reportedById: number;
      origin: string;
    },
  ): Promise<{ id: string; seq: number }> {
    const tenantId = await this.settings.resolveTenantId();
    const entities = await this.prisma.hsNotifiableEntity.findMany({
      where: { tenantId, isActive: true, incidentKinds: { has: src.kind } },
    });
    const row = await this.prisma.hsIncident.create({
      data: {
        tenantId,
        kind: src.kind,
        occurredAt: src.occurredAt,
        location: src.location ?? undefined,
        departmentId: src.departmentId ?? undefined,
        description: src.description,
        severity: src.severity,
        reportedById: src.reportedById,
        notifications: {
          create: entities.map(e => ({
            tenantId,
            entityId: e.id,
            dueAt: e.deadlineHours
              ? new Date(src.occurredAt.getTime() + e.deadlineHours * HOUR)
              : null,
          })),
        },
      },
    });
    await this.audit.log(actorId, 'CREATE', HS_AUDIT.INCIDENT, row.id, { origin: src.origin });
    return { id: row.id, seq: row.seq };
  }

  async update(user: CurrentUserData, id: string, dto: UpdateIncidentDto) {
    const { p, row } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const { cost, ...rest } = dto;
    const out = await this.prisma.hsIncident.update({
      where: { id },
      data: { ...rest, ...(cost !== undefined ? { cost: new Prisma.Decimal(cost) } : {}) },
    });
    // Regresso após baixa → avaliação de retorno ao trabalho (liga a 10.1).
    if (
      dto.sickLeave === HsSickLeaveStatus.RETURNED &&
      row.sickLeave !== HsSickLeaveStatus.RETURNED
    ) {
      const injured = row.people.filter(x => x.role === 'INJURED' && x.userId !== null);
      for (const person of injured) {
        await this.prisma.hsOccupationalRecord.upsert({
          where: { tenantId_userId: { tenantId: row.tenantId, userId: person.userId as number } },
          create: {
            tenantId: row.tenantId,
            userId: person.userId as number,
            returnToWorkPending: true,
          },
          update: { returnToWorkPending: true },
        });
      }
    }
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.INCIDENT, id, { changed: Object.keys(dto) });
    return { ...out, cost: out.cost?.toFixed(2) ?? null };
  }

  async advance(user: CurrentUserData, id: string, dto: AdvanceIncidentDto) {
    const { p, row, tenantId } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    if (!canAdvance(row.status, dto.status)) {
      throw new BadRequestException('Mudança de estado não permitida.');
    }
    if (dto.status === 'CLOSED') {
      const open = await this.actions.hasUnresolved(tenantId, id);
      if (open > 0) {
        throw new BadRequestException(
          `Há ${open} ${open === 1 ? 'ação por concluir ou verificar' : 'ações por concluir ou verificar'}.`,
        );
      }
      if (!LIGHT_KINDS.includes(row.kind)) {
        const inv = await this.prisma.hsInvestigation.findUnique({ where: { incidentId: id } });
        if (!inv?.completedAt) {
          throw new BadRequestException('Conclua a investigação antes de encerrar.');
        }
      }
    }
    const out = await this.prisma.hsIncident.update({
      where: { id },
      data: {
        status: dto.status,
        closedAt: dto.status === 'CLOSED' ? new Date() : null,
        closedById: dto.status === 'CLOSED' ? user.id : null,
      },
    });
    await this.audit.log(user.id, 'ADVANCE', HS_AUDIT.INCIDENT, id, {
      from: row.status,
      to: dto.status,
    });
    return { id: out.id, status: out.status };
  }

  // ─── Leitura ───────────────────────────────────────────────────────────────

  private async baseWhere(
    p: HsProfile,
    q: ListIncidentsQueryDto,
  ): Promise<Prisma.HsIncidentWhereInput> {
    const tenantId = await this.settings.resolveTenantId();
    const where: Prisma.HsIncidentWhereInput = {
      tenantId,
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.location ? { location: { contains: q.location, mode: 'insensitive' } } : {}),
      ...(q.from || q.to
        ? { occurredAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
    };
    if (q.mine === 'true') {
      return { AND: [where, this.involvedFilter([p.userId])] };
    }
    if (this.levelFor(p) === 'LIMITED') {
      const visible = (await this.access.visibleUserIds(p)) ?? [p.userId];
      return { AND: [where, this.involvedFilter(visible)] };
    }
    return where;
  }

  async list(user: CurrentUserData, q: ListIncidentsQueryDto) {
    const p = await this.access.profile(user);
    const where = await this.baseWhere(p, q);
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const [rows, total] = await Promise.all([
      this.prisma.hsIncident.findMany({
        where,
        include: { people: true },
        orderBy: { occurredAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.hsIncident.count({ where }),
    ]);
    const level = this.levelFor(p);
    return buildPaginatedResponse(
      rows.map(r => this.shape(level, r)),
      total,
      page,
      limit,
    );
  }

  /** Kanban por estado: no máximo 30 por coluna. */
  async board(user: CurrentUserData, q: ListIncidentsQueryDto) {
    const p = await this.access.profile(user);
    const where = await this.baseWhere(p, { ...q, status: undefined });
    const level = this.levelFor(p);
    const cols = await Promise.all(
      INCIDENT_FLOW.map(async status => {
        const w: Prisma.HsIncidentWhereInput = { AND: [where, { status }] };
        const [rows, total] = await Promise.all([
          this.prisma.hsIncident.findMany({
            where: w,
            include: { people: true },
            orderBy: { occurredAt: 'desc' },
            take: 30,
          }),
          this.prisma.hsIncident.count({ where: w }),
        ]);
        return { status, total, items: rows.map(r => this.shape(level, r)) };
      }),
    );
    return cols;
  }

  /** Mapa de ocorrências por local. */
  async map(user: CurrentUserData, q: ListIncidentsQueryDto) {
    const p = await this.access.profile(user);
    const where = await this.baseWhere(p, q);
    const rows = await this.prisma.hsIncident.groupBy({
      by: ['location'],
      where,
      _count: { _all: true },
      _sum: { lostDays: true },
    });
    return rows
      .map(r => ({
        location: r.location ?? 'Sem local',
        count: r._count._all,
        lostDays: r._sum.lostDays ?? 0,
      }))
      .sort((a, b) => b.count - a.count);
  }

  async findOne(user: CurrentUserData, id: string) {
    const { p, row, level, tenantId } = await this.loadAccessible(user, id);
    const [investigation, actions, notifications] = await Promise.all([
      this.prisma.hsInvestigation.findUnique({
        where: { incidentId: id },
        include: { causes: true },
      }),
      this.prisma.hsCorrectiveAction.findMany({
        where: { tenantId, incidentId: id },
        orderBy: { dueAt: 'asc' },
      }),
      this.prisma.hsIncidentNotification.findMany({
        where: { tenantId, incidentId: id },
        include: { entity: { select: { name: true, kind: true } } },
      }),
    ]);
    if (level !== 'ANON') {
      await this.audit.log(user.id, 'READ', HS_AUDIT.INCIDENT, id, { level });
    }
    const full = level === 'FULL';
    return {
      ...this.shape(level, row),
      photoCount: row.photoFileIds.length,
      investigation: full ? investigation : null,
      actions:
        full || level === 'ANON'
          ? actions.map(a =>
              full ? a : { id: a.id, title: a.title, status: a.status, dueAt: a.dueAt },
            )
          : [],
      notifications: full ? notifications : [],
      canManage: p.isAdmin || p.isTechnician,
    };
  }

  async timeline(user: CurrentUserData, id: string) {
    const { row, tenantId, level } = await this.loadAccessible(user, id);
    if (level !== 'FULL') throw new ForbiddenException('Sem acesso à linha do tempo.');
    const [inv, actions, notes] = await Promise.all([
      this.prisma.hsInvestigation.findUnique({ where: { incidentId: id } }),
      this.prisma.hsCorrectiveAction.findMany({ where: { tenantId, incidentId: id } }),
      this.prisma.hsIncidentNotification.findMany({
        where: { tenantId, incidentId: id },
        include: { entity: { select: { name: true } } },
      }),
    ]);
    const events: { at: Date; label: string }[] = [
      { at: row.createdAt, label: 'Ocorrência reportada' },
    ];
    if (inv) events.push({ at: inv.createdAt, label: 'Investigação aberta' });
    if (inv?.completedAt) events.push({ at: inv.completedAt, label: 'Investigação concluída' });
    for (const a of actions) {
      events.push({ at: a.createdAt, label: `Ação criada: ${a.title}` });
      if (a.completedAt) events.push({ at: a.completedAt, label: `Ação concluída: ${a.title}` });
      if (a.effectivenessVerifiedAt)
        events.push({ at: a.effectivenessVerifiedAt, label: `Eficácia verificada: ${a.title}` });
    }
    for (const n of notes) {
      if (n.sentAt) events.push({ at: n.sentAt, label: `Comunicado a ${n.entity.name}` });
    }
    if (row.returnedAt) events.push({ at: row.returnedAt, label: 'Regresso ao trabalho' });
    if (row.closedAt) events.push({ at: row.closedAt, label: 'Ocorrência encerrada' });
    return events.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const level = this.levelFor(p);
    const scope: Prisma.HsIncidentWhereInput =
      level === 'LIMITED'
        ? this.involvedFilter((await this.access.visibleUserIds(p)) ?? [p.userId])
        : {};
    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const base: Prisma.HsIncidentWhereInput = {
      tenantId,
      ...scope,
      occurredAt: { gte: monthStart },
    };
    const [month, withLeave, lost, near, overdue] = await Promise.all([
      this.prisma.hsIncident.count({ where: base }),
      this.prisma.hsIncident.count({ where: { ...base, kind: 'LOST_TIME_ACCIDENT' } }),
      this.prisma.hsIncident.aggregate({ where: base, _sum: { lostDays: true } }),
      this.prisma.hsIncident.count({ where: { ...base, kind: { in: ['NEAR_MISS', 'HAZARD'] } } }),
      this.prisma.hsCorrectiveAction.count({
        where: {
          tenantId,
          status: { in: [HsActionStatus.OPEN, HsActionStatus.IN_PROGRESS] },
          dueAt: { lt: now },
        },
      }),
    ]);
    return {
      month,
      withLeave,
      lostDays: lost._sum.lostDays ?? 0,
      nearMisses: near,
      actionsOverdue: level === 'LIMITED' ? 0 : overdue,
    };
  }

  /**
   * Interface com o Payroll (só exportação): baixas por acidente de trabalho no período, para o RH
   * aplicar subsídios/complementos. Admin/RH; sem lesão, diagnóstico nem descrição do acidente.
   */
  async payrollExport(user: CurrentUserData, from: Date, to: Date): Promise<string> {
    const p = await this.access.profile(user);
    if (!p.isAdmin) throw new ForbiddenException('Só Admin/RH exportam para o Payroll.');
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsIncidentPerson.findMany({
      where: {
        role: 'INJURED',
        userId: { not: null },
        incident: {
          tenantId,
          kind: 'LOST_TIME_ACCIDENT',
          occurredAt: { gte: from, lte: to },
        },
      },
      select: {
        userId: true,
        incident: { select: { seq: true, occurredAt: true, returnedAt: true, lostDays: true } },
      },
      orderBy: { incident: { occurredAt: 'asc' } },
      take: 5000,
    });
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.flatMap(r => (r.userId === null ? [] : [r.userId])) } },
      select: { id: true, fullName: true, employeeNumber: true },
    });
    const by = new Map(users.map(u => [u.id, u]));
    const iso = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
    const lines = [
      [
        'Colaborador',
        'N.º colaborador',
        'Referência',
        'Início da baixa',
        'Regresso',
        'Dias de baixa',
      ],
    ];
    for (const r of rows) {
      const u = r.userId === null ? undefined : by.get(r.userId);
      lines.push([
        u?.fullName ?? '',
        u?.employeeNumber ?? '',
        `SST-${String(r.incident.seq).padStart(5, '0')}`,
        iso(r.incident.occurredAt),
        iso(r.incident.returnedAt),
        String(r.incident.lostDays),
      ]);
    }
    await this.audit.log(user.id, 'EXPORT', HS_AUDIT.INCIDENT, 'payroll', { rows: rows.length });
    return lines.map(l => l.map(csvCell).join(',')).join('\n');
  }

  async photo(user: CurrentUserData, id: string, fileId: string) {
    const { row, level } = await this.loadAccessible(user, id);
    if (level === 'ANON') throw new ForbiddenException('Sem acesso às fotografias.');
    if (!row.photoFileIds.includes(fileId))
      throw new NotFoundException('Fotografia não encontrada.');
    await this.audit.log(user.id, 'READ', HS_AUDIT.INCIDENT, id, { photo: true });
    return this.uploads.readForOwner(fileId, { type: INCIDENT_OWNER, id });
  }

  // ─── Investigação ──────────────────────────────────────────────────────────

  async upsertInvestigation(user: CurrentUserData, id: string, dto: UpsertInvestigationDto) {
    const { p, row, tenantId } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const data = {
      responsibleId: dto.responsibleId,
      teamIds: dto.teamIds ?? [],
      dueAt: dto.dueAt,
      method: dto.method,
      summary: dto.summary,
    };
    const inv = await this.prisma.hsInvestigation.upsert({
      where: { incidentId: id },
      create: { tenantId, incidentId: id, ...data },
      update: data,
    });
    if (row.status === 'REPORTED' || row.status === 'UNDER_ANALYSIS') {
      await this.prisma.hsIncident.update({ where: { id }, data: { status: 'INVESTIGATING' } });
    }
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.INVESTIGATION, inv.id, { incidentId: id });
    return inv;
  }

  async addCause(user: CurrentUserData, id: string, dto: AddCauseDto) {
    const { p } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const inv = await this.prisma.hsInvestigation.findUnique({ where: { incidentId: id } });
    if (!inv) throw new BadRequestException('Abra primeiro a investigação.');
    const row = await this.prisma.hsRootCause.create({ data: { investigationId: inv.id, ...dto } });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.INVESTIGATION, inv.id, { cause: row.id });
    return row;
  }

  async removeCause(user: CurrentUserData, id: string, causeId: string) {
    const { p } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const inv = await this.prisma.hsInvestigation.findUnique({ where: { incidentId: id } });
    if (!inv) throw new NotFoundException('Investigação não encontrada.');
    const res = await this.prisma.hsRootCause.deleteMany({
      where: { id: causeId, investigationId: inv.id },
    });
    if (res.count === 0) throw new NotFoundException('Causa não encontrada.');
    await this.audit.log(user.id, 'DELETE', HS_AUDIT.INVESTIGATION, inv.id, { cause: causeId });
    return { ok: true };
  }

  async completeInvestigation(user: CurrentUserData, id: string) {
    const { p } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const inv = await this.prisma.hsInvestigation.findUnique({
      where: { incidentId: id },
      include: { causes: true },
    });
    if (!inv) throw new NotFoundException('Investigação não encontrada.');
    if (!inv.causes.some(c => c.level === 'ROOT')) {
      throw new BadRequestException('Registe pelo menos uma causa de fundo (raiz).');
    }
    const out = await this.prisma.hsInvestigation.update({
      where: { id: inv.id },
      data: { completedAt: new Date() },
    });
    await this.audit.log(user.id, 'COMPLETE', HS_AUDIT.INVESTIGATION, inv.id, { incidentId: id });
    return out;
  }

  // ─── Comunicações às entidades ─────────────────────────────────────────────

  async updateNotification(
    user: CurrentUserData,
    id: string,
    notificationId: string,
    dto: UpdateNotificationDto,
  ) {
    const { p, tenantId } = await this.loadAccessible(user, id);
    this.access.assertManage(p);
    const cur = await this.prisma.hsIncidentNotification.findFirst({
      where: { id: notificationId, incidentId: id, tenantId },
    });
    if (!cur) throw new NotFoundException('Comunicação não encontrada.');
    let claimed: string | null = null;
    if (dto.proofFileId) {
      await this.uploads.claim(dto.proofFileId, user.id, {
        type: NOTIFICATION_PROOF_OWNER,
        id: notificationId,
        purpose: HS_UPLOAD.EVIDENCE,
      });
      claimed = dto.proofFileId;
    }
    try {
      const out = await this.prisma.hsIncidentNotification.update({
        where: { id: notificationId },
        data: {
          status: dto.status,
          reference: dto.reference,
          proofFileId: dto.proofFileId,
          sentAt: dto.status !== HsNotificationStatus.PENDING ? (cur.sentAt ?? new Date()) : null,
        },
      });
      await this.audit.log(user.id, 'UPDATE', HS_AUDIT.INCIDENT_NOTIFICATION, notificationId, {
        status: dto.status,
      });
      return out;
    } catch (e) {
      if (claimed) await this.uploads.release(claimed);
      throw e;
    }
  }

  /** Comunicações com prazo a expirar (usado também pelo job de alertas). */
  async pendingNotifications(user: CurrentUserData) {
    const p = await this.access.profile(user);
    if (!(p.isAdmin || p.isTechnician || p.isReader)) this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsIncidentNotification.findMany({
      where: { tenantId, status: HsNotificationStatus.PENDING, dueAt: { not: null } },
      include: {
        entity: { select: { name: true } },
        incident: { select: { seq: true, kind: true } },
      },
      orderBy: { dueAt: 'asc' },
      take: 100,
    });
    const now = Date.now();
    return rows.map(r => ({
      id: r.id,
      incidentId: r.incidentId,
      incidentSeq: r.incident.seq,
      entity: r.entity.name,
      dueAt: r.dueAt,
      overdue: r.dueAt !== null && r.dueAt.getTime() < now,
      hoursLeft: r.dueAt ? Math.round((r.dueAt.getTime() - now) / HOUR) : null,
    }));
  }
}
