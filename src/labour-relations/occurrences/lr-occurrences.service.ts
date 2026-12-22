// src/labour-relations/occurrences/lr-occurrences.service.ts
// 11.3 Gestão de ocorrências. Confidencialidade por caso (regra 14: acesso confirmado por método):
// ninguém vê uma ocorrência só pelo perfil. Exceção deliberada e auditada: a FILA DE TRIAGEM
// (ocorrências ainda sem triar) é visível, sem descrição, a Admin/RH; ao triar, o RH fica na lista.
// Anular exige motivo e nunca apaga. Encaminhar NÃO cria nada nas outras abas (decisão humana),
// exceto a triagem «Segurança», que abre a ocorrência correspondente em Saúde e Segurança.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  LrCaseRole,
  LrCaseType,
  LrOccurrence,
  LrOccurrenceStatus,
  LrOccurrenceType,
  LrTriageDecision,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { HsIncidentsService } from '../../health-safety/incidents/hs-incidents.service';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrCaseAccessService } from '../case-access/lr-case-access.service';
import { LrAuditService } from '../lr-audit.service';
import { assertCanWrite, pageParams, roleNameOf } from '../lr-access';
import { LR_AUDIT, LR_MANAGE_ROLES } from '../lr.constants';
import {
  CreateFollowUpDto,
  CreateLinkDto,
  CreateOccurrenceDto,
  CreateOccurrenceTypeDto,
  ListOccurrencesQueryDto,
  ParticipantInputDto,
  TriageOccurrenceDto,
  UpdateFollowUpDto,
  UpdateOccurrenceTypeDto,
} from './lr-occurrences.dto';

/** Papéis do caso que veem o tratamento interno (notas de triagem, seguimentos, depoimentos). */
const INTERNAL_ROLES: readonly LrCaseRole[] = [LrCaseRole.OWNER, LrCaseRole.REVIEWER];

/** Destino de cada decisão de triagem → estado e aba de destino. */
export function triageOutcome(decision: LrTriageDecision): {
  status: LrOccurrenceStatus;
  forwardedToType: LrCaseType | null;
} {
  switch (decision) {
    case LrTriageDecision.RECORD_ONLY:
      return { status: LrOccurrenceStatus.CLOSED, forwardedToType: null };
    case LrTriageDecision.FOLLOW_UP:
      return { status: LrOccurrenceStatus.MONITORING, forwardedToType: null };
    case LrTriageDecision.CONFLICT:
      return { status: LrOccurrenceStatus.FORWARDED, forwardedToType: LrCaseType.CONFLICT };
    case LrTriageDecision.DISCIPLINARY:
      return { status: LrOccurrenceStatus.FORWARDED, forwardedToType: LrCaseType.DISCIPLINARY };
    case LrTriageDecision.COMPLAINT:
      return { status: LrOccurrenceStatus.FORWARDED, forwardedToType: LrCaseType.COMPLAINT };
    case LrTriageDecision.SAFETY:
      // Saúde e Segurança (10.4): a ocorrência de SST é criada e ligada em forwardToSafety().
      return { status: LrOccurrenceStatus.FORWARDED, forwardedToType: null };
  }
}

const DEFAULT_TYPES: { code: string; name: string }[] = [
  { code: 'RULE_BREACH', name: 'Incumprimento de regras' },
  { code: 'INAPPROPRIATE_BEHAVIOUR', name: 'Comportamento inadequado' },
  { code: 'POST_ABANDONMENT', name: 'Abandono de posto' },
  { code: 'ISOLATED_CONFLICT', name: 'Conflito pontual' },
  { code: 'MATERIAL_DAMAGE', name: 'Danos materiais' },
  { code: 'POLICY_VIOLATION', name: 'Violação de política' },
  { code: 'RELEVANT_SITUATION', name: 'Situação laboral relevante' },
  { code: 'OTHER', name: 'Outros' },
];

interface Ctx {
  occ: LrOccurrence;
  internal: boolean;
}

@Injectable()
export class LrOccurrencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly access: LrCaseAccessService,
    private readonly audit: LrAuditService,
    // Saúde e Segurança (10.4): a triagem «Segurança» cria a ocorrência de SST. Opcional nos testes.
    @Optional() private readonly safety?: HsIncidentsService,
  ) {}

  // ── Tipos configuráveis ──
  async listTypes(includeInactive = false): Promise<LrOccurrenceType[]> {
    const tenantId = await this.settings.resolveTenantId();
    // Catálogo vazio congelava o formulário (mesma lição dos tipos de licença): semeia o conjunto base.
    if ((await this.prisma.lrOccurrenceType.count({ where: { tenantId } })) === 0) {
      await this.prisma.lrOccurrenceType.createMany({
        data: DEFAULT_TYPES.map((t, i) => ({ ...t, tenantId, sortOrder: i })),
        skipDuplicates: true,
      });
    }
    return this.prisma.lrOccurrenceType.findMany({
      where: { tenantId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async createType(user: CurrentUserData, dto: CreateOccurrenceTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.guardUnique(() =>
      this.prisma.lrOccurrenceType.create({ data: { ...dto, tenantId } }),
    );
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.OCCURRENCE_TYPE, row.id, { code: row.code });
    return row;
  }

  async updateType(user: CurrentUserData, id: string, dto: UpdateOccurrenceTypeDto) {
    const tenantId = await this.settings.resolveTenantId();
    const found = await this.prisma.lrOccurrenceType.findFirst({ where: { id, tenantId } });
    if (!found) throw new NotFoundException('Tipo de ocorrência não encontrado.');
    const row = await this.guardUnique(() =>
      this.prisma.lrOccurrenceType.update({ where: { id }, data: dto }),
    );
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.OCCURRENCE_TYPE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  // ── Registo ──
  async create(user: CurrentUserData, dto: CreateOccurrenceDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const type = await this.prisma.lrOccurrenceType.findFirst({
      where: { id: dto.typeId, tenantId, isActive: true },
    });
    if (!type) throw new BadRequestException('Tipo de ocorrência inválido ou inativo.');
    if (dto.occurredAt.getTime() > Date.now() + 5 * 60_000) {
      throw new BadRequestException('A data dos factos não pode estar no futuro.');
    }
    await this.assertParticipants(dto.participants ?? []);

    const reporter = await this.prisma.user.findUnique({
      where: { id: user.id },
      select: { departmentId: true },
    });
    const { participants, ...rest } = dto;
    const occ = await this.prisma.lrOccurrence.create({
      data: {
        ...rest,
        tenantId,
        reportedById: user.id,
        departmentId: dto.departmentId ?? reporter?.departmentId ?? null,
        participants: { create: (participants ?? []).map(p => ({ ...p })) },
      },
    });
    // Quem regista fica na lista do caso, mas só como observador (não vê o tratamento interno).
    await this.access.grantSystem(tenantId, user.id, LrCaseType.OCCURRENCE, occ.id, {
      role: LrCaseRole.OBSERVER,
      reason: 'Autor do registo da ocorrência',
      grantedById: user.id,
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.OCCURRENCE, occ.id, {
      typeId: dto.typeId,
      severity: occ.severity,
      participants: participants?.length ?? 0,
    });
    return this.present({ occ, internal: false });
  }

  async findOne(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id, true);
    await this.audit.log(user.id, 'READ', LR_AUDIT.OCCURRENCE, id);
    return this.present(ctx);
  }

  async list(user: CurrentUserData, q: ListOccurrencesQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.LrOccurrenceWhereInput = {
      tenantId,
      id: { in: await this.accessibleIds(tenantId, user.id) },
      ...this.filters(q),
    };
    const [rows, total] = await Promise.all([
      this.prisma.read.lrOccurrence.findMany({
        where,
        orderBy: { occurredAt: 'desc' },
        skip,
        take,
        include: { type: { select: { name: true, code: true } } },
      }),
      this.prisma.read.lrOccurrence.count({ where }),
    ]);
    await this.audit.log(user.id, 'LIST', LR_AUDIT.OCCURRENCE, 'list', { total });
    return { data: rows.map(r => this.summary(r)), total, page, limit };
  }

  /** Vista kanban: ocorrências a que o utilizador tem acesso, agrupadas por estado. */
  async board(user: CurrentUserData, q: ListOccurrencesQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.read.lrOccurrence.findMany({
      where: {
        tenantId,
        id: { in: await this.accessibleIds(tenantId, user.id) },
        ...this.filters({ ...q, status: undefined }),
      },
      orderBy: { occurredAt: 'desc' },
      take: 300,
      include: { type: { select: { name: true, code: true } } },
    });
    const columns = Object.fromEntries(
      Object.values(LrOccurrenceStatus).map(s => [s, [] as ReturnType<typeof this.summary>[]]),
    );
    for (const r of rows) columns[r.status].push(this.summary(r));
    await this.audit.log(user.id, 'LIST', LR_AUDIT.OCCURRENCE, 'board', { total: rows.length });
    return columns;
  }

  /** Fila de triagem: só Admin/RH; sem descrição nem participantes (minimização). */
  async queue(user: CurrentUserData) {
    this.assertManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.read.lrOccurrence.findMany({
      where: { tenantId, status: LrOccurrenceStatus.REPORTED },
      orderBy: { createdAt: 'asc' },
      take: 100,
      include: { type: { select: { name: true, code: true } } },
    });
    await this.audit.log(user.id, 'LIST', LR_AUDIT.OCCURRENCE, 'queue', { total: rows.length });
    return rows.map(r => this.summary(r));
  }

  async timeline(user: CurrentUserData, id: string) {
    const ctx = await this.resolve(user, id, true);
    const { occ } = ctx;
    const events: { at: Date; kind: string; label: string }[] = [
      { at: occ.occurredAt, kind: 'OCCURRED', label: 'Factos ocorridos' },
      { at: occ.createdAt, kind: 'REPORTED', label: 'Ocorrência registada' },
    ];
    if (occ.triagedAt)
      events.push({ at: occ.triagedAt, kind: 'TRIAGE', label: 'Triagem concluída' });
    if (occ.resolvedAt) events.push({ at: occ.resolvedAt, kind: 'RESOLVED', label: 'Resolvida' });
    if (occ.voidedAt) events.push({ at: occ.voidedAt, kind: 'VOIDED', label: 'Anulada' });
    if (ctx.internal) {
      const fus = await this.prisma.lrOccurrenceFollowUp.findMany({ where: { occurrenceId: id } });
      for (const f of fus) {
        events.push({ at: f.createdAt, kind: 'FOLLOW_UP', label: 'Seguimento aberto' });
        if (f.doneAt)
          events.push({ at: f.doneAt, kind: 'FOLLOW_UP_DONE', label: 'Seguimento concluído' });
      }
    }
    await this.audit.log(user.id, 'READ', LR_AUDIT.OCCURRENCE, id, { view: 'timeline' });
    return events.sort((a, b) => a.at.getTime() - b.at.getTime());
  }

  // ── Triagem e ciclo de vida ──
  async triage(user: CurrentUserData, id: string, dto: TriageOccurrenceDto) {
    assertCanWrite(user);
    this.assertManage(user);
    const tenantId = await this.settings.resolveTenantId();
    const occ = await this.load(id, tenantId);
    if (occ.status !== LrOccurrenceStatus.REPORTED && occ.status !== LrOccurrenceStatus.TRIAGE) {
      throw new ConflictException('Esta ocorrência já foi triada.');
    }
    // Quem tria fica na lista do caso (com motivo), em vez de ver tudo pelo perfil.
    if (!(await this.access.findActive(user.id, LrCaseType.OCCURRENCE, id, INTERNAL_ROLES))) {
      await this.access.grantSystem(tenantId, user.id, LrCaseType.OCCURRENCE, id, {
        role: LrCaseRole.OWNER,
        reason: 'Triagem da ocorrência',
        grantedById: user.id,
      });
    }
    const out = triageOutcome(dto.decision);
    const closing = out.status === LrOccurrenceStatus.CLOSED;
    const row = await this.prisma.lrOccurrence.update({
      where: { id },
      data: {
        status: out.status,
        triageDecision: dto.decision,
        triageNotes: dto.notes,
        triagedById: user.id,
        triagedAt: new Date(),
        forwardedToType: out.forwardedToType,
        ...(dto.severity ? { severity: dto.severity } : {}),
        ...(closing ? { resolvedAt: new Date() } : {}),
      },
    });
    if (dto.decision === LrTriageDecision.SAFETY) await this.forwardToSafety(user, row);
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.OCCURRENCE, id, {
      action: 'TRIAGE',
      decision: dto.decision,
      status: out.status,
    });
    return this.present({ occ: row, internal: true });
  }

  /**
   * Triagem «Segurança»: cria (uma só vez) a ocorrência de SST e liga as duas. Não copia participantes
   * nem notas de triagem — só os factos objetivos; o resto fica nas Relações Laborais.
   */
  private async forwardToSafety(user: CurrentUserData, occ: LrOccurrence): Promise<void> {
    if (!this.safety) return;
    const exists = await this.prisma.lrOccurrenceLink.findFirst({
      where: { occurrenceId: occ.id, targetType: 'HS_INCIDENT' },
      select: { id: true },
    });
    if (exists) return;
    const sev = { LIGHT: 'LOW', SERIOUS: 'MEDIUM', VERY_SERIOUS: 'HIGH' } as const;
    const inc = await this.safety.createFromSource(user.id, {
      kind: 'HAZARD',
      occurredAt: occ.occurredAt,
      location: occ.location,
      departmentId: occ.departmentId,
      description: occ.description,
      severity: sev[occ.severity],
      reportedById: occ.reportedById,
      origin: 'LABOUR_RELATIONS_TRIAGE',
    });
    await this.prisma.lrOccurrenceLink.create({
      data: {
        occurrenceId: occ.id,
        targetType: 'HS_INCIDENT',
        targetId: inc.id,
        note: `SST-${String(inc.seq).padStart(5, '0')}`,
        createdById: user.id,
      },
    });
    await this.prisma.lrOccurrence.update({
      where: { id: occ.id },
      data: { forwardedToId: inc.id },
    });
  }

  async resolveCase(user: CurrentUserData, id: string, notes: string) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, false, INTERNAL_ROLES);
    this.assertOpen(ctx.occ);
    const row = await this.prisma.lrOccurrence.update({
      where: { id },
      data: { status: LrOccurrenceStatus.RESOLVED, resolvedAt: new Date(), resolutionNotes: notes },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.OCCURRENCE, id, { action: 'RESOLVE' });
    return this.present({ occ: row, internal: true });
  }

  async void(user: CurrentUserData, id: string, reason: string) {
    assertCanWrite(user);
    this.assertManage(user);
    const ctx = await this.resolve(user, id, false, [LrCaseRole.OWNER]);
    if (ctx.occ.status === LrOccurrenceStatus.VOIDED) return this.present(ctx);
    const row = await this.prisma.lrOccurrence.update({
      where: { id },
      data: {
        status: LrOccurrenceStatus.VOIDED,
        voidedAt: new Date(),
        voidedById: user.id,
        voidReason: reason,
      },
    });
    await this.audit.log(user.id, 'DELETE', LR_AUDIT.OCCURRENCE, id, { reason });
    return this.present({ occ: row, internal: true });
  }

  // ── Participantes ──
  async addParticipant(user: CurrentUserData, id: string, dto: ParticipantInputDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, false);
    // O autor só acrescenta pessoas antes da triagem; depois só o responsável do caso.
    if (!ctx.internal && ctx.occ.status !== LrOccurrenceStatus.REPORTED) {
      throw new ForbiddenException('Já só o responsável do caso pode acrescentar participantes.');
    }
    this.assertOpen(ctx.occ);
    await this.assertParticipants([dto]);
    const row = await this.prisma.lrOccurrenceParticipant.create({
      data: { ...dto, occurrenceId: id },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.OCCURRENCE, id, {
      action: 'ADD_PARTICIPANT',
      kind: dto.kind,
      userId: dto.userId ?? null,
    });
    return row;
  }

  /** Regista que o colaborador visado foi informado (conforme a política e a lei). */
  async markInformed(user: CurrentUserData, id: string, participantId: string) {
    assertCanWrite(user);
    await this.resolve(user, id, false, INTERNAL_ROLES);
    const p = await this.prisma.lrOccurrenceParticipant.findFirst({
      where: { id: participantId, occurrenceId: id },
    });
    if (!p) throw new NotFoundException('Participante não encontrado.');
    if (p.informedAt) return p;
    const row = await this.prisma.lrOccurrenceParticipant.update({
      where: { id: participantId },
      data: { informedAt: new Date(), informedById: user.id },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.OCCURRENCE, id, {
      action: 'INFORMED',
      participantId,
    });
    return row;
  }

  // ── Seguimento ──
  async addFollowUp(user: CurrentUserData, id: string, dto: CreateFollowUpDto) {
    assertCanWrite(user);
    const ctx = await this.resolve(user, id, false, INTERNAL_ROLES);
    this.assertOpen(ctx.occ);
    if (dto.responsibleId) await this.assertUsers([dto.responsibleId]);
    const row = await this.prisma.lrOccurrenceFollowUp.create({
      data: { ...dto, occurrenceId: id, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', LR_AUDIT.OCCURRENCE, id, {
      action: 'ADD_FOLLOW_UP',
      followUpId: row.id,
    });
    return row;
  }

  async updateFollowUp(user: CurrentUserData, id: string, fuId: string, dto: UpdateFollowUpDto) {
    assertCanWrite(user);
    await this.resolve(user, id, false, INTERNAL_ROLES);
    const fu = await this.prisma.lrOccurrenceFollowUp.findFirst({
      where: { id: fuId, occurrenceId: id },
    });
    if (!fu) throw new NotFoundException('Seguimento não encontrado.');
    const row = await this.prisma.lrOccurrenceFollowUp.update({
      where: { id: fuId },
      data: {
        ...(dto.outcome !== undefined ? { outcome: dto.outcome } : {}),
        ...(dto.dueDate ? { dueDate: dto.dueDate } : {}),
        ...(dto.done === true && !fu.doneAt ? { doneAt: new Date() } : {}),
        ...(dto.done === false ? { doneAt: null } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', LR_AUDIT.OCCURRENCE, id, {
      action: 'UPDATE_FOLLOW_UP',
      followUpId: fuId,
    });
    return row;
  }

  // ── Ligações ──
  async addLink(user: CurrentUserData, id: string, dto: CreateLinkDto) {
    assertCanWrite(user);
    await this.resolve(user, id, false, INTERNAL_ROLES);
    try {
      const row = await this.prisma.lrOccurrenceLink.create({
        data: { ...dto, occurrenceId: id, createdById: user.id },
      });
      await this.audit.log(user.id, 'CREATE', LR_AUDIT.OCCURRENCE, id, {
        action: 'ADD_LINK',
        targetType: dto.targetType,
        targetId: dto.targetId,
      });
      return row;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Esta ligação já existe.');
      }
      throw e;
    }
  }

  // ── Indicadores ──
  /** Agregados do módulo. Grupos abaixo do mínimo configurado são fundidos (evita identificação indireta). */
  async kpis(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const base: Prisma.LrOccurrenceWhereInput = {
      tenantId,
      status: { not: LrOccurrenceStatus.VOIDED },
    };
    const [month, total, forwarded, resolved, byType, byDept] = await Promise.all([
      this.prisma.read.lrOccurrence.count({ where: { ...base, occurredAt: { gte: monthStart } } }),
      this.prisma.read.lrOccurrence.count({ where: base }),
      this.prisma.read.lrOccurrence.count({
        where: { ...base, triageDecision: LrTriageDecision.DISCIPLINARY },
      }),
      this.prisma.read.lrOccurrence.findMany({
        where: { ...base, resolvedAt: { not: null } },
        select: { createdAt: true, resolvedAt: true },
        take: 5000,
      }),
      this.prisma.read.lrOccurrence.groupBy({
        by: ['typeId'],
        where: base,
        _count: { _all: true },
      }),
      this.prisma.read.lrOccurrence.groupBy({
        by: ['departmentId'],
        where: base,
        _count: { _all: true },
      }),
    ]);
    const types = await this.prisma.read.lrOccurrenceType.findMany({ where: { tenantId } });
    const typeName = new Map(types.map(t => [t.id, t.name]));
    const depts = await this.prisma.read.department.findMany({
      where: { id: { in: byDept.map(d => d.departmentId).filter((v): v is number => v !== null) } },
      select: { id: true, name: true },
    });
    const deptName = new Map(depts.map(d => [d.id, d.name]));
    const hours = resolved.map(r => (r.resolvedAt.getTime() - r.createdAt.getTime()) / 3_600_000);
    await this.audit.log(user.id, 'READ', LR_AUDIT.OCCURRENCE, 'kpis');
    return {
      monthCount: month,
      total,
      avgResolutionHours: hours.length
        ? Math.round(hours.reduce((a, b) => a + b, 0) / hours.length)
        : null,
      forwardedToDisciplinaryPct: total ? Math.round((forwarded / total) * 100) : 0,
      byType: suppress(
        byType.map(g => ({ label: typeName.get(g.typeId) ?? g.typeId, count: g._count._all })),
        cfg.aggregateMinGroupSize,
      ),
      byDepartment: suppress(
        byDept.map(g => ({
          label: g.departmentId
            ? (deptName.get(g.departmentId) ?? 'Sem departamento')
            : 'Sem departamento',
          count: g._count._all,
        })),
        cfg.aggregateMinGroupSize,
      ),
    };
  }

  // ── Auxiliares ──
  private assertManage(user: CurrentUserData): void {
    if (!LR_MANAGE_ROLES.some(r => r === roleNameOf(user))) {
      throw new ForbiddenException('Operação reservada a Administração e RH.');
    }
  }

  private assertOpen(occ: LrOccurrence): void {
    const closed: LrOccurrenceStatus[] = [
      LrOccurrenceStatus.CLOSED,
      LrOccurrenceStatus.VOIDED,
      LrOccurrenceStatus.RESOLVED,
    ];
    if (closed.includes(occ.status)) {
      throw new ConflictException('A ocorrência já está encerrada.');
    }
  }

  private async load(id: string, tenantId: string): Promise<LrOccurrence> {
    const occ = await this.prisma.lrOccurrence.findFirst({ where: { id, tenantId } });
    if (!occ) throw new NotFoundException('Ocorrência não encontrada.');
    return occ;
  }

  /**
   * Carrega a ocorrência confirmando o acesso por caso. `roles` limita a papéis específicos
   * (escrita). `allowQueue` deixa Admin/RH ver o resumo de uma ocorrência por triar.
   */
  private async resolve(
    user: CurrentUserData,
    id: string,
    allowQueue: boolean,
    roles?: readonly LrCaseRole[],
  ): Promise<Ctx> {
    const tenantId = await this.settings.resolveTenantId();
    const occ = await this.load(id, tenantId);
    const grant = await this.access.findActive(user.id, LrCaseType.OCCURRENCE, id, roles);
    if (grant) return { occ, internal: INTERNAL_ROLES.includes(grant.role) };
    const manager = LR_MANAGE_ROLES.some(r => r === roleNameOf(user));
    if (allowQueue && manager && occ.status === LrOccurrenceStatus.REPORTED) {
      return { occ, internal: false };
    }
    await this.audit.log(user.id, 'DENIED', LR_AUDIT.CASE_READ, id, { caseType: 'OCCURRENCE' });
    throw new ForbiddenException('Não tem acesso a este caso.');
  }

  private async accessibleIds(tenantId: string, userId: number): Promise<string[]> {
    const rows = await this.prisma.read.lrCaseAccess.findMany({
      where: {
        tenantId,
        userId,
        caseType: LrCaseType.OCCURRENCE,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { caseId: true },
    });
    return rows.map(r => r.caseId);
  }

  private filters(q: ListOccurrencesQueryDto): Prisma.LrOccurrenceWhereInput {
    return {
      ...(q.status ? { status: q.status } : {}),
      ...(q.typeId ? { typeId: q.typeId } : {}),
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.severity ? { severity: q.severity } : {}),
      ...(q.from || q.to
        ? { occurredAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
        : {}),
    };
  }

  /** Resumo de lista: sem descrição, notas nem participantes. */
  private summary(r: LrOccurrence & { type: { name: string; code: string } }) {
    return {
      id: r.id,
      reference: `OC-${String(r.seq).padStart(5, '0')}`,
      type: r.type,
      status: r.status,
      severity: r.severity,
      occurredAt: r.occurredAt,
      location: r.location,
      departmentId: r.departmentId,
      createdAt: r.createdAt,
    };
  }

  private async present({ occ, internal }: Ctx) {
    const full = await this.prisma.lrOccurrence.findUniqueOrThrow({
      where: { id: occ.id },
      include: {
        type: { select: { name: true, code: true } },
        participants: true,
        links: true,
        ...(internal ? { followUps: { orderBy: { createdAt: 'asc' as const } } } : {}),
      },
    });
    const { triageNotes, resolutionNotes, participants, ...rest } = full;
    return {
      ...rest,
      reference: `OC-${String(full.seq).padStart(5, '0')}`,
      participants: internal ? participants : participants.map(({ statement: _s, ...p }) => p),
      ...(internal ? { triageNotes, resolutionNotes } : {}),
    };
  }

  private async assertParticipants(list: ParticipantInputDto[]): Promise<void> {
    for (const p of list) {
      if (!p.userId && !p.externalName?.trim()) {
        throw new BadRequestException('Cada participante precisa de um colaborador ou de um nome.');
      }
    }
    await this.assertUsers(list.map(p => p.userId).filter((v): v is number => !!v));
  }

  private async assertUsers(ids: number[]): Promise<void> {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const n = await this.prisma.user.count({ where: { id: { in: unique } } });
    if (n !== unique.length) throw new BadRequestException('Utilizador indicado não existe.');
  }

  private async guardUnique<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Já existe um tipo com este código.');
      }
      throw e;
    }
  }
}

/** Funde grupos abaixo do mínimo num só ("Outros"); se continuar abaixo do mínimo, oculta-o. */
export function suppress(
  groups: { label: string; count: number }[],
  min: number,
): { label: string; count: number }[] {
  const kept = groups.filter(g => g.count >= min).sort((a, b) => b.count - a.count);
  const rest = groups.filter(g => g.count < min).reduce((n, g) => n + g.count, 0);
  return rest >= min ? [...kept, { label: 'Outros', count: rest }] : kept;
}
