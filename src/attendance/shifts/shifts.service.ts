// src/attendance/shifts/shifts.service.ts
// Aba 8.4 — Gestão de turnos: modelos (com turnos que atravessam a meia-noite), rotações com
// geração automática, atribuição diária, troca de turnos com aprovação, publicação e grelha.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttShiftAssignment, AttShiftSource, AttShiftTemplate, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { ABSENCE_PROVIDER, AbsenceProvider } from '../core/absence-provider';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin } from '../core/ta-access';
import {
  Ymd,
  addDays,
  crossesMidnight,
  dateToYmd,
  diffDays,
  eachDay,
  isYmd,
  spanMinutes,
  ymdToDate,
  zonedToUtc,
  hhmmToMin,
} from '../core/ta-time.util';
import {
  AssignShiftDto,
  BulkAssignShiftDto,
  CreateSwapDto,
  DecideSwapDto,
  GenerateRotationDto,
  GridQueryDto,
  MyShiftsQueryDto,
  PeerResponseDto,
  PublishShiftsDto,
  RotationDto,
  RotationMemberDto,
  ShiftTemplateDto,
  SwapQueryDto,
} from './shifts.dto';
import { ShiftDay, ShiftRuleConfig, ShiftViolation, validateShiftDays } from './ta-shift.rules';

const MAX_GRID_DAYS = 62;

function ruleConfig(s: TaSettings): ShiftRuleConfig {
  return {
    minRestMinutes: s.minRestBetweenShiftsMin,
    maxConsecutiveDays: s.maxConsecutiveDays,
    weeklyMaxMinutes: s.weeklyNormalMinutes,
  };
}

function toShiftDay(a: { date: Date }, tpl: AttShiftTemplate | undefined): ShiftDay {
  return {
    date: dateToYmd(a.date),
    start: tpl && tpl.kind !== 'OFF' ? tpl.startTime : null,
    end: tpl && tpl.kind !== 'OFF' ? tpl.endTime : null,
    breakMinutes: tpl?.breakMinutes ?? 0,
    kind: tpl?.kind ?? 'OFF',
  };
}

@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
    @Inject(ABSENCE_PROVIDER) private readonly absences: AbsenceProvider,
  ) {}

  // ─── Modelos de turno ───────────────────────────────────────────────────────

  async listTemplates(includeInactive = false) {
    const tenantId = await this.ctx.tenantId();
    return this.prisma.attShiftTemplate.findMany({
      where: { tenantId, ...(includeInactive ? {} : { active: true }) },
      orderBy: [{ kind: 'asc' }, { startTime: 'asc' }],
    });
  }

  async createTemplate(user: CurrentUserData, dto: ShiftTemplateDto) {
    const tenantId = await this.ctx.tenantId();
    this.assertTemplate(dto);
    const dup = await this.prisma.attShiftTemplate.findFirst({
      where: { tenantId, name: dto.name, active: true },
    });
    if (dup) throw new ConflictException('Já existe um modelo de turno com esse nome.');
    const row = await this.prisma.attShiftTemplate.create({
      data: {
        tenantId,
        name: dto.name,
        color: dto.color ?? '#0F1F3D',
        kind: dto.kind,
        startTime: dto.startTime,
        endTime: dto.endTime,
        crossesMidnight: crossesMidnight(dto.startTime, dto.endTime),
        breakMinutes: dto.breakMinutes ?? 0,
        nightPremiumPct: dto.nightPremiumPct,
        active: dto.active ?? true,
      },
    });
    await this.audit.log(user.id, 'CREATE', TA_AUDIT.shiftTemplate, row.id, {
      name: row.name,
      kind: row.kind,
    });
    return row;
  }

  async updateTemplate(user: CurrentUserData, id: string, dto: Partial<ShiftTemplateDto>) {
    const tenantId = await this.ctx.tenantId();
    const cur = await this.prisma.attShiftTemplate.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Modelo de turno não encontrado.');
    const merged = { ...cur, ...dto } as ShiftTemplateDto;
    this.assertTemplate(merged);
    const row = await this.prisma.attShiftTemplate.update({
      where: { id },
      data: {
        ...dto,
        crossesMidnight: crossesMidnight(merged.startTime, merged.endTime),
      },
    });
    await this.audit.log(user.id, 'UPDATE', TA_AUDIT.shiftTemplate, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  // ─── Rotações ───────────────────────────────────────────────────────────────

  async listRotations() {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.attShiftRotation.findMany({
      where: { tenantId },
      include: { members: true },
      orderBy: { name: 'asc' },
    });
    const users = await this.ctx.usersByIds(rows.flatMap(r => r.members.map(m => m.userId)));
    return rows.map(r => ({
      ...r,
      members: r.members.map(m => ({
        ...m,
        startDate: dateToYmd(m.startDate),
        endDate: m.endDate ? dateToYmd(m.endDate) : null,
        fullName: users.get(m.userId)?.fullName ?? `#${m.userId}`,
      })),
    }));
  }

  async createRotation(user: CurrentUserData, dto: RotationDto) {
    const tenantId = await this.ctx.tenantId();
    await this.assertPattern(tenantId, dto.pattern);
    const row = await this.prisma.attShiftRotation.create({
      data: {
        tenantId,
        name: dto.name,
        pattern: dto.pattern,
        cycleLength: dto.pattern.length,
        active: dto.active ?? true,
      },
    });
    await this.audit.log(user.id, 'CREATE', TA_AUDIT.shiftRotation, row.id, {
      name: row.name,
      cycle: row.cycleLength,
    });
    return row;
  }

  async updateRotation(user: CurrentUserData, id: string, dto: Partial<RotationDto>) {
    const tenantId = await this.ctx.tenantId();
    const cur = await this.prisma.attShiftRotation.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Rotação não encontrada.');
    if (dto.pattern) await this.assertPattern(tenantId, dto.pattern);
    const row = await this.prisma.attShiftRotation.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.pattern ? { pattern: dto.pattern, cycleLength: dto.pattern.length } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', TA_AUDIT.shiftRotation, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async addMember(user: CurrentUserData, rotationId: string, dto: RotationMemberDto) {
    const tenantId = await this.ctx.tenantId();
    const rot = await this.prisma.attShiftRotation.findFirst({
      where: { id: rotationId, tenantId },
    });
    if (!rot) throw new NotFoundException('Rotação não encontrada.');
    await this.ctx.assertCanManageUser(user, dto.userId);
    const start = dto.startDate.slice(0, 10);
    const open = await this.prisma.attShiftRotationMember.findFirst({
      where: {
        tenantId,
        userId: dto.userId,
        OR: [{ endDate: null }, { endDate: { gte: ymdToDate(start) } }],
      },
    });
    if (open)
      throw new ConflictException(
        'O colaborador já pertence a uma rotação em vigor. Termine-a primeiro.',
      );
    const row = await this.prisma.attShiftRotationMember.create({
      data: {
        tenantId,
        rotationId,
        userId: dto.userId,
        startDate: ymdToDate(start),
        endDate: dto.endDate ? ymdToDate(dto.endDate.slice(0, 10)) : null,
        offset: dto.offset ?? 0,
      },
    });
    await this.audit.log(user.id, 'ADD_MEMBER', TA_AUDIT.shiftRotation, rotationId, {
      userId: dto.userId,
      start,
    });
    return row;
  }

  async removeMember(user: CurrentUserData, memberId: string) {
    const tenantId = await this.ctx.tenantId();
    const m = await this.prisma.attShiftRotationMember.findFirst({
      where: { id: memberId, tenantId },
    });
    if (!m) throw new NotFoundException('Membro não encontrado.');
    await this.ctx.assertCanManageUser(user, m.userId);
    await this.prisma.attShiftRotationMember.delete({ where: { id: memberId } });
    await this.audit.log(user.id, 'REMOVE_MEMBER', TA_AUDIT.shiftRotation, m.rotationId, {
      userId: m.userId,
    });
    return { ok: true };
  }

  /** Gera os turnos (rascunho) de todos os membros da rotação no intervalo, pela posição no ciclo. */
  async generate(user: CurrentUserData, rotationId: string, dto: GenerateRotationDto) {
    const tenantId = await this.ctx.tenantId();
    const from = dto.from.slice(0, 10);
    const to = dto.to.slice(0, 10);
    this.assertRange(from, to);
    const rot = await this.prisma.attShiftRotation.findFirst({
      where: { id: rotationId, tenantId, active: true },
      include: { members: true },
    });
    if (!rot) throw new NotFoundException('Rotação não encontrada ou inactiva.');
    const pattern = rot.pattern as Array<string | null>;
    let created = 0;
    let skipped = 0;
    const touched = new Set<number>();
    for (const m of rot.members) {
      await this.ctx.assertCanManageUser(user, m.userId);
      const mStart = dateToYmd(m.startDate);
      const mEnd = m.endDate ? dateToYmd(m.endDate) : '9999-12-31';
      for (const date of eachDay(from, to)) {
        if (date < mStart || date > mEnd) continue;
        const idx =
          (((diffDays(mStart, date) + m.offset) % rot.cycleLength) + rot.cycleLength) %
          rot.cycleLength;
        const templateId = pattern[idx] ?? null;
        const existing = await this.prisma.attShiftAssignment.findUnique({
          where: { tenantId_userId_date: { tenantId, userId: m.userId, date: ymdToDate(date) } },
        });
        if (
          existing &&
          existing.status !== 'CANCELLED' &&
          !(dto.overwriteDrafts && existing.status === 'DRAFT')
        ) {
          skipped++;
          continue;
        }
        await this.ctx.assertPeriodOpen(tenantId, m.userId, date);
        await this.upsertAssignment(
          tenantId,
          m.userId,
          date,
          templateId,
          'ROTATION',
          user.id,
          null,
          rot.id,
          'DRAFT',
        );
        touched.add(m.userId);
        created++;
      }
    }
    await this.audit.log(user.id, 'GENERATE', TA_AUDIT.shiftRotation, rotationId, {
      from,
      to,
      created,
      skipped,
    });
    return { created, skipped, users: touched.size };
  }

  // ─── Atribuição diária ──────────────────────────────────────────────────────

  async assign(user: CurrentUserData, dto: AssignShiftDto) {
    assertCanWrite(user);
    const tenantId = await this.ctx.tenantId();
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    await this.ctx.assertCanManageUser(user, dto.userId);
    await this.ctx.assertPeriodOpen(tenantId, dto.userId, date);
    if (dto.templateId) {
      const t = await this.prisma.attShiftTemplate.findFirst({
        where: { id: dto.templateId, tenantId, active: true },
      });
      if (!t) throw new NotFoundException('Modelo de turno não encontrado.');
    }
    const existing = await this.prisma.attShiftAssignment.findUnique({
      where: { tenantId_userId_date: { tenantId, userId: dto.userId, date: ymdToDate(date) } },
    });
    // Uma alteração pontual a um turno já publicado mantém-se publicada (e avisa o colaborador).
    const status = existing?.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT';
    const row = await this.upsertAssignment(
      tenantId,
      dto.userId,
      date,
      dto.templateId ?? null,
      'MANUAL',
      user.id,
      dto.note ?? null,
      null,
      status,
    );
    await this.audit.log(
      user.id,
      existing ? 'CHANGE_SHIFT' : 'ASSIGN_SHIFT',
      TA_AUDIT.shift,
      row.id,
      {
        userId: dto.userId,
        date,
        templateId: dto.templateId ?? null,
        previous: existing?.templateId ?? null,
      },
    );
    if (status === 'PUBLISHED') {
      await this.notify.notify(
        [dto.userId],
        'Turno alterado',
        `O seu turno de ${date} foi alterado.`,
        { date },
      );
    }
    const warnings = await this.warningsFor(dto.userId, date);
    return { assignment: row, warnings };
  }

  async bulkAssign(user: CurrentUserData, dto: BulkAssignShiftDto) {
    const results: Array<{
      index: number;
      ok: boolean;
      warnings?: ShiftViolation[];
      error?: string;
    }> = [];
    for (const [index, item] of dto.items.entries()) {
      try {
        const r = await this.assign(user, item);
        results.push({ index, ok: true, warnings: r.warnings });
      } catch (e) {
        results.push({ index, ok: false, error: (e as Error).message });
      }
    }
    return { total: results.length, ok: results.filter(r => r.ok).length, results };
  }

  async cancel(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const tenantId = await this.ctx.tenantId();
    const a = await this.prisma.attShiftAssignment.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Turno não encontrado.');
    await this.ctx.assertCanManageUser(user, a.userId);
    await this.ctx.assertPeriodOpen(tenantId, a.userId, dateToYmd(a.date));
    const row = await this.prisma.attShiftAssignment.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    await this.audit.log(user.id, 'CANCEL_SHIFT', TA_AUDIT.shift, id, {
      userId: a.userId,
      date: dateToYmd(a.date),
    });
    if (a.status === 'PUBLISHED') {
      await this.notify.notify(
        [a.userId],
        'Turno cancelado',
        `O seu turno de ${dateToYmd(a.date)} foi cancelado.`,
        { id },
      );
    }
    return row;
  }

  // ─── Vistas ─────────────────────────────────────────────────────────────────

  /** Grelha por equipa: linhas = colaboradores, colunas = dias, cores por turno + violações. */
  async grid(user: CurrentUserData, q: GridQueryDto) {
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    const from = q.from.slice(0, 10);
    const to = q.to.slice(0, 10);
    this.assertRange(from, to);
    let users = await this.ctx.activeUsersInScope(user, { departmentId: q.departmentId });
    if (q.search) {
      const s = q.search.toLowerCase();
      users = users.filter(u => u.fullName.toLowerCase().includes(s));
    }
    const ids = users.map(u => u.id);
    // Margem de 8 dias para validar descanso/consecutivos/semana nas bordas do intervalo.
    const padFrom = addDays(from, -8);
    const padTo = addDays(to, 8);
    const [assignments, templates, holidays, absences] = await Promise.all([
      this.prisma.attShiftAssignment.findMany({
        where: {
          tenantId,
          userId: { in: ids },
          status: { not: 'CANCELLED' },
          date: { gte: ymdToDate(padFrom), lte: ymdToDate(padTo) },
        },
      }),
      this.prisma.attShiftTemplate.findMany({ where: { tenantId } }),
      this.ctx.holidayMap(tenantId, from, to),
      this.absences.absencesFor(ids, from, to),
    ]);
    const tplBy = new Map(templates.map(t => [t.id, t]));
    const byUser = new Map<number, AttShiftAssignment[]>();
    for (const a of assignments) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
    const absBy = new Map(absences.map(a => [`${a.userId}|${a.date}`, a.label]));
    const cfg = ruleConfig(settings);

    const rows = users.map(u => {
      const list = byUser.get(u.id) ?? [];
      const violations = validateShiftDays(
        list.map(a => toShiftDay(a, a.templateId ? tplBy.get(a.templateId) : undefined)),
        cfg,
      ).filter(v => v.date >= from && v.date <= to);
      const cells: Record<string, unknown> = {};
      for (const a of list) {
        const d = dateToYmd(a.date);
        if (d < from || d > to) continue;
        const t = a.templateId ? tplBy.get(a.templateId) : undefined;
        cells[d] = {
          id: a.id,
          templateId: a.templateId,
          status: a.status,
          source: a.source,
          name: t?.name ?? 'Folga',
          color: t?.color ?? '#94A3B8',
          kind: t?.kind ?? 'OFF',
          start: t?.startTime ?? null,
          end: t?.endTime ?? null,
          note: a.note,
        };
      }
      return {
        userId: u.id,
        fullName: u.fullName,
        departmentId: u.departmentId,
        cells,
        violations,
        absences: Object.fromEntries(
          eachDay(from, to)
            .filter(d => absBy.has(`${u.id}|${d}`))
            .map(d => [d, absBy.get(`${u.id}|${d}`)]),
        ),
      };
    });
    return {
      from,
      to,
      days: eachDay(from, to).map(d => ({ date: d, holiday: holidays.get(d)?.name ?? null })),
      templates: templates.filter(t => t.active),
      rows,
      violationCount: rows.reduce((a, r) => a + r.violations.length, 0),
      draftCount: assignments.filter(
        a => a.status === 'DRAFT' && dateToYmd(a.date) >= from && dateToYmd(a.date) <= to,
      ).length,
    };
  }

  /** Os meus turnos (só publicados). */
  async myShifts(user: CurrentUserData, q: MyShiftsQueryDto) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const from = (q.from ?? today).slice(0, 10);
    const to = (q.to ?? addDays(from, 30)).slice(0, 10);
    this.assertRange(from, to);
    const [rows, templates] = await Promise.all([
      this.prisma.attShiftAssignment.findMany({
        where: {
          tenantId: settings.tenantId,
          userId: user.id,
          status: 'PUBLISHED',
          date: { gte: ymdToDate(from), lte: ymdToDate(to) },
        },
        orderBy: { date: 'asc' },
      }),
      this.prisma.attShiftTemplate.findMany({ where: { tenantId: settings.tenantId } }),
    ]);
    const tplBy = new Map(templates.map(t => [t.id, t]));
    return rows.map(a => {
      const t = a.templateId ? tplBy.get(a.templateId) : undefined;
      return {
        id: a.id,
        date: dateToYmd(a.date),
        name: t?.name ?? 'Folga',
        kind: t?.kind ?? 'OFF',
        color: t?.color ?? '#94A3B8',
        start: t?.startTime ?? null,
        end: t?.endTime ?? null,
        crossesMidnight: t?.crossesMidnight ?? false,
        note: a.note,
      };
    });
  }

  // ─── Publicação ─────────────────────────────────────────────────────────────

  async publish(user: CurrentUserData, dto: PublishShiftsDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    const from = dto.from.slice(0, 10);
    const to = dto.to.slice(0, 10);
    this.assertRange(from, to);
    if (dto.force && !isTaAdmin(user)) {
      throw new ForbiddenException(
        'Só o RH pode publicar com violações ou sem a antecedência mínima.',
      );
    }
    const grid = await this.grid(user, { from, to, departmentId: dto.departmentId });
    const userIds = grid.rows.map(r => r.userId);
    const drafts = await this.prisma.attShiftAssignment.findMany({
      where: {
        tenantId,
        userId: { in: userIds },
        status: 'DRAFT',
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
    });
    if (drafts.length === 0) return { published: 0, users: 0, warnings: [] };

    const warnings: string[] = [];
    if (grid.violationCount > 0)
      warnings.push(`${grid.violationCount} violação(ões) das regras de descanso/horas.`);
    const earliest = drafts.map(d => dateToYmd(d.date)).sort()[0];
    const startsAt = zonedToUtc(earliest, 0, settings.timezone);
    const noticeH = (startsAt.getTime() - Date.now()) / 3_600_000;
    if (noticeH < settings.publishMinNoticeHours) {
      warnings.push(`Publicação com menos de ${settings.publishMinNoticeHours} h de antecedência.`);
    }
    if (warnings.length && !dto.force) {
      throw new ConflictException(
        `Não é possível publicar: ${warnings.join(' ')} Corrija a escala ou peça ao RH para forçar.`,
      );
    }
    for (const id of new Set(userIds)) await this.ctx.assertCanManageUser(user, id);
    const now = new Date();
    await this.prisma.attShiftAssignment.updateMany({
      where: { id: { in: drafts.map(d => d.id) } },
      data: { status: 'PUBLISHED', publishedAt: now },
    });
    const affected = [...new Set(drafts.map(d => d.userId))];
    await this.audit.log(user.id, 'PUBLISH', TA_AUDIT.shift, `${from}_${to}`, {
      from,
      to,
      departmentId: dto.departmentId ?? null,
      published: drafts.length,
      forced: !!dto.force,
      warnings,
    });
    await this.notify.notify(
      affected,
      'Escala publicada',
      `Foi publicada a sua escala de ${from} a ${to}. Consulte «Os meus turnos».`,
      { from, to },
    );
    return { published: drafts.length, users: affected.length, warnings };
  }

  // ─── Trocas de turno ────────────────────────────────────────────────────────

  async listSwaps(user: CurrentUserData, q: SwapQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const ids = await this.ctx.visibleUserIds(user);
    const mine = { OR: [{ requesterId: user.id }, { peerId: user.id }] };
    const rows = await this.prisma.attShiftSwapRequest.findMany({
      where: {
        tenantId,
        ...(q.status ? { status: q.status } : {}),
        ...(ids ? { OR: [...mine.OR, { requesterId: { in: ids } }] } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    const users = await this.ctx.usersByIds(rows.flatMap(r => [r.requesterId, r.peerId]));
    return rows.map(r => ({
      ...r,
      requesterDate: dateToYmd(r.requesterDate),
      peerDate: dateToYmd(r.peerDate),
      requesterName: users.get(r.requesterId)?.fullName ?? `#${r.requesterId}`,
      peerName: users.get(r.peerId)?.fullName ?? `#${r.peerId}`,
    }));
  }

  async createSwap(user: CurrentUserData, dto: CreateSwapDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    if (dto.peerId === user.id) throw new BadRequestException('Escolha outro colega para a troca.');
    const rd = dto.requesterDate.slice(0, 10);
    const pd = dto.peerDate.slice(0, 10);
    if (!isYmd(rd) || !isYmd(pd)) throw new BadRequestException('Datas inválidas.');
    await this.ctx.userOrThrow(dto.peerId);
    const mine = await this.shiftOn(tenantId, user.id, rd);
    const theirs = await this.shiftOn(tenantId, dto.peerId, pd);
    if (!mine?.templateId)
      throw new BadRequestException('Não tem um turno de trabalho nessa data para ceder.');
    if (!theirs?.templateId)
      throw new BadRequestException('O colega não tem um turno de trabalho na data indicada.');
    const earliest = rd < pd ? rd : pd;
    const hours = (zonedToUtc(earliest, 0, settings.timezone).getTime() - Date.now()) / 3_600_000;
    if (hours < settings.swapMinNoticeHours) {
      throw new BadRequestException(
        `A troca exige pelo menos ${settings.swapMinNoticeHours} h de antecedência.`,
      );
    }
    const dup = await this.prisma.attShiftSwapRequest.findFirst({
      where: {
        tenantId,
        requesterId: user.id,
        peerId: dto.peerId,
        requesterDate: ymdToDate(rd),
        peerDate: ymdToDate(pd),
        status: { in: ['PENDING_PEER', 'PENDING_MANAGER'] },
      },
    });
    if (dup) throw new ConflictException('Já existe um pedido de troca igual em curso.');
    const row = await this.prisma.attShiftSwapRequest.create({
      data: {
        tenantId,
        requesterId: user.id,
        peerId: dto.peerId,
        requesterDate: ymdToDate(rd),
        peerDate: ymdToDate(pd),
        note: dto.note,
      },
    });
    await this.audit.log(user.id, 'REQUEST_SWAP', TA_AUDIT.shiftSwap, row.id, {
      peerId: dto.peerId,
      rd,
      pd,
    });
    await this.notify.notify(
      [dto.peerId],
      'Proposta de troca de turno',
      `Um colega propõe trocar o turno de ${rd} pelo seu de ${pd}.`,
      { swapId: row.id },
    );
    return row;
  }

  async peerRespond(user: CurrentUserData, id: string, dto: PeerResponseDto) {
    const tenantId = await this.ctx.tenantId();
    const s = await this.prisma.attShiftSwapRequest.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Pedido não encontrado.');
    if (s.peerId !== user.id)
      throw new ForbiddenException('Só o colega indicado pode responder a esta proposta.');
    if (s.status !== 'PENDING_PEER')
      throw new ConflictException('Esta proposta já não está a aguardar resposta.');
    const row = await this.prisma.attShiftSwapRequest.update({
      where: { id },
      data: { status: dto.accept ? 'PENDING_MANAGER' : 'REJECTED', peerRespondedAt: new Date() },
    });
    await this.audit.log(
      user.id,
      dto.accept ? 'PEER_ACCEPT_SWAP' : 'PEER_REJECT_SWAP',
      TA_AUDIT.shiftSwap,
      id,
      {},
    );
    if (dto.accept) {
      const managers = await this.notify.managersOf(s.requesterId);
      await this.notify.notify(
        managers.length ? managers : await this.notify.hrUserIds(),
        'Troca de turno por aprovar',
        'Dois colaboradores acordaram uma troca de turno que aguarda a sua aprovação.',
        { swapId: id },
      );
    } else {
      await this.notify.notify(
        [s.requesterId],
        'Troca de turno recusada',
        'O colega recusou a troca proposta.',
        { swapId: id },
      );
    }
    return row;
  }

  async decideSwap(user: CurrentUserData, id: string, dto: DecideSwapDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const tenantId = settings.tenantId;
    const s = await this.prisma.attShiftSwapRequest.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Pedido não encontrado.');
    if (s.status !== 'PENDING_MANAGER')
      throw new ConflictException('Esta troca não está a aguardar aprovação.');
    if ([s.requesterId, s.peerId].includes(user.id) && !isTaAdmin(user)) {
      throw new ForbiddenException('Não pode decidir uma troca em que participa.');
    }
    await this.ctx.assertCanManageUser(user, s.requesterId);
    if (!isTaAdmin(user)) await this.ctx.assertCanManageUser(user, s.peerId);
    const rd = dateToYmd(s.requesterDate);
    const pd = dateToYmd(s.peerDate);

    if (!dto.approve) {
      const row = await this.prisma.attShiftSwapRequest.update({
        where: { id },
        data: {
          status: 'REJECTED',
          managerId: user.id,
          decidedAt: new Date(),
          decisionNote: dto.note,
        },
      });
      await this.audit.log(user.id, 'REJECT_SWAP', TA_AUDIT.shiftSwap, id, {
        note: dto.note ?? null,
      });
      await this.notify.notify(
        [s.requesterId, s.peerId],
        'Troca de turno rejeitada',
        dto.note ?? 'A troca não foi aprovada.',
        { swapId: id },
      );
      return row;
    }

    await this.ctx.assertPeriodOpen(tenantId, s.requesterId, rd);
    await this.ctx.assertPeriodOpen(tenantId, s.peerId, pd);
    const [aOnR, bOnR, aOnP, bOnP] = await Promise.all([
      this.shiftOn(tenantId, s.requesterId, rd),
      this.shiftOn(tenantId, s.peerId, rd),
      this.shiftOn(tenantId, s.requesterId, pd),
      this.shiftOn(tenantId, s.peerId, pd),
    ]);
    if (!aOnR?.templateId || !bOnP?.templateId) {
      throw new ConflictException('Os turnos mudaram desde o pedido; a troca já não é possível.');
    }
    if (bOnR?.templateId || aOnP?.templateId) {
      throw new ConflictException(
        'Um dos colaboradores já tem turno de trabalho no dia que receberia.',
      );
    }
    // Simula as listas depois da troca e valida as regras de descanso/horas dos dois.
    const templates = await this.prisma.attShiftTemplate.findMany({ where: { tenantId } });
    const tplBy = new Map(templates.map(t => [t.id, t]));
    const violations: ShiftViolation[] = [];
    for (const [uid, give, get] of [
      [s.requesterId, { date: rd }, { date: pd, templateId: bOnP.templateId }],
      [s.peerId, { date: pd }, { date: rd, templateId: aOnR.templateId }],
    ] as const) {
      const days = await this.userDays(
        tenantId,
        uid,
        addDays(rd < pd ? rd : pd, -8),
        addDays(rd < pd ? pd : rd, 8),
        tplBy,
      );
      const after = days
        .filter(d => d.date !== give.date)
        .concat(toShiftDay({ date: ymdToDate(get.date) }, tplBy.get(get.templateId)));
      violations.push(...validateShiftDays(after, ruleConfig(settings)));
    }
    if (violations.length && !isTaAdmin(user)) {
      throw new ConflictException(
        `A troca viola as regras: ${violations.map(v => v.message).join(' ')}`,
      );
    }

    await this.prisma.$transaction(async tx => {
      const set = async (userId: number, date: Ymd, templateId: string | null) => {
        await tx.attShiftAssignment.upsert({
          where: { tenantId_userId_date: { tenantId, userId, date: ymdToDate(date) } },
          update: {
            templateId,
            status: 'PUBLISHED',
            source: 'SWAP',
            publishedAt: new Date(),
            createdById: user.id,
          },
          create: {
            tenantId,
            userId,
            date: ymdToDate(date),
            templateId,
            status: 'PUBLISHED',
            source: 'SWAP',
            publishedAt: new Date(),
            createdById: user.id,
          },
        });
      };
      await set(s.requesterId, rd, null);
      await set(s.peerId, rd, aOnR.templateId);
      await set(s.peerId, pd, null);
      await set(s.requesterId, pd, bOnP.templateId);
      await tx.attShiftSwapRequest.update({
        where: { id },
        data: {
          status: 'APPROVED',
          managerId: user.id,
          decidedAt: new Date(),
          decisionNote: dto.note,
        },
      });
    });
    await this.audit.log(user.id, 'APPROVE_SWAP', TA_AUDIT.shiftSwap, id, {
      requesterId: s.requesterId,
      peerId: s.peerId,
      rd,
      pd,
      overrodeViolations: violations.length,
    });
    await this.notify.notify(
      [s.requesterId, s.peerId],
      'Troca de turno aprovada',
      'A troca de turnos foi aprovada e já está na sua escala.',
      { swapId: id },
    );
    return { id, status: 'APPROVED', violations };
  }

  async cancelSwap(user: CurrentUserData, id: string) {
    const tenantId = await this.ctx.tenantId();
    const s = await this.prisma.attShiftSwapRequest.findFirst({ where: { id, tenantId } });
    if (!s) throw new NotFoundException('Pedido não encontrado.');
    if (s.requesterId !== user.id)
      throw new ForbiddenException('Só quem propôs pode cancelar a troca.');
    if (!['PENDING_PEER', 'PENDING_MANAGER'].includes(s.status)) {
      throw new ConflictException('A troca já foi decidida.');
    }
    const row = await this.prisma.attShiftSwapRequest.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    await this.audit.log(user.id, 'CANCEL_SWAP', TA_AUDIT.shiftSwap, id, {});
    return row;
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  private assertTemplate(
    t: Pick<ShiftTemplateDto, 'startTime' | 'endTime' | 'breakMinutes' | 'kind'>,
  ): void {
    if (t.kind === 'OFF') return;
    if (t.startTime === t.endTime)
      throw new BadRequestException('O turno não pode começar e acabar à mesma hora.');
    if ((t.breakMinutes ?? 0) >= spanMinutes(t.startTime, t.endTime)) {
      throw new BadRequestException('O intervalo é maior do que o turno.');
    }
    if (hhmmToMin(t.startTime) < 0) throw new BadRequestException('Hora inválida.');
  }

  private async assertPattern(tenantId: string, pattern: Array<string | null>): Promise<void> {
    const ids = [...new Set(pattern.filter((p): p is string => !!p))];
    if (ids.length === 0)
      throw new BadRequestException('O ciclo precisa de pelo menos um turno de trabalho.');
    const found = await this.prisma.attShiftTemplate.count({
      where: { tenantId, id: { in: ids }, active: true },
    });
    if (found !== ids.length)
      throw new BadRequestException('O ciclo refere modelos de turno inexistentes ou inactivos.');
  }

  private assertRange(from: Ymd, to: Ymd): void {
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo de datas inválido.');
    if (diffDays(from, to) + 1 > MAX_GRID_DAYS) {
      throw new BadRequestException(`O intervalo não pode exceder ${MAX_GRID_DAYS} dias.`);
    }
  }

  private shiftOn(tenantId: string, userId: number, date: Ymd) {
    return this.prisma.attShiftAssignment.findFirst({
      where: { tenantId, userId, date: ymdToDate(date), status: { not: 'CANCELLED' } },
    });
  }

  private async userDays(
    tenantId: string,
    userId: number,
    from: Ymd,
    to: Ymd,
    tplBy: Map<string, AttShiftTemplate>,
  ): Promise<ShiftDay[]> {
    const rows = await this.prisma.attShiftAssignment.findMany({
      where: {
        tenantId,
        userId,
        status: { not: 'CANCELLED' },
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
    });
    return rows.map(a => toShiftDay(a, a.templateId ? tplBy.get(a.templateId) : undefined));
  }

  /** Avisos de uma atribuição: regras de descanso/horas à volta da data e conflito com ausências. */
  private async warningsFor(userId: number, date: Ymd): Promise<ShiftViolation[]> {
    const settings = await this.ctx.settings();
    const templates = await this.prisma.attShiftTemplate.findMany({
      where: { tenantId: settings.tenantId },
    });
    const tplBy = new Map(templates.map(t => [t.id, t]));
    const days = await this.userDays(
      settings.tenantId,
      userId,
      addDays(date, -8),
      addDays(date, 8),
      tplBy,
    );
    const out = validateShiftDays(days, ruleConfig(settings)).filter(
      v => Math.abs(diffDays(v.date, date)) <= 7,
    );
    const abs = await this.absences.absencesFor([userId], date, date);
    if (abs.length) {
      out.push({
        date,
        rule: 'MIN_REST',
        message: `O colaborador tem uma ausência aprovada nesse dia (${abs[0].label}).`,
      });
    }
    return out;
  }

  private async upsertAssignment(
    tenantId: string,
    userId: number,
    date: Ymd,
    templateId: string | null,
    source: AttShiftSource,
    createdById: number,
    note: string | null,
    rotationId: string | null,
    status: 'DRAFT' | 'PUBLISHED',
  ): Promise<AttShiftAssignment> {
    const data: Prisma.AttShiftAssignmentUncheckedUpdateInput = {
      templateId,
      source,
      status,
      note,
      rotationId,
      createdById,
      ...(status === 'PUBLISHED' ? { publishedAt: new Date() } : { publishedAt: null }),
    };
    return this.prisma.attShiftAssignment.upsert({
      where: { tenantId_userId_date: { tenantId, userId, date: ymdToDate(date) } },
      update: data,
      create: {
        tenantId,
        userId,
        date: ymdToDate(date),
        ...(data as Prisma.AttShiftAssignmentUncheckedCreateInput),
      },
    });
  }
}
