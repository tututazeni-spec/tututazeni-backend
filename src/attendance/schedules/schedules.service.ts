// src/attendance/schedules/schedules.service.ts
// Aba 8.3 — Gestão de horários: modelos, atribuição colectiva/individual com histórico,
// pré-visualização da semana e detecção de conflitos.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttAssignmentScope, AttScheduleAssignment, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaUserLite } from '../core/ta-context.service';
import { TA_AUDIT } from '../core/ta.constants';
import {
  Ymd,
  addDays,
  dateToYmd,
  eachDay,
  hhmmToMin,
  isYmd,
  spanMinutes,
  ymdToDate,
} from '../core/ta-time.util';
import {
  AssignScheduleDto,
  AssignmentQueryDto,
  ConflictQueryDto,
  CreateScheduleDto,
  EndAssignmentDto,
  ScheduleDayDto,
  ScheduleQueryDto,
  UpdateScheduleDto,
  WeekPreviewQueryDto,
} from './schedules.dto';
import {
  AssignmentWithSchedule,
  ScheduleBook,
  ScheduleWithDays,
  expectedMinutesOf,
} from './ta-schedule.resolver';

const INCLUDE_DAYS = { days: { orderBy: { weekday: 'asc' as const } } };

interface DayRow {
  weekday: number;
  isWorkday: boolean;
  startTime: string | null;
  endTime: string | null;
  breakStart: string | null;
  breakEnd: string | null;
  breakMinutes: number;
  breakPaid: boolean;
  expectedMinutes: number;
  flexStartFrom: string | null;
  flexStartTo: string | null;
}

/** Valida e calcula (em minutos) os dias do modelo; o servidor é a fonte dos minutos previstos. */
export function normalizeDays(days: ScheduleDayDto[], flexible: boolean): DayRow[] {
  const seen = new Set<number>();
  return days.map((d): DayRow => {
    if (seen.has(d.weekday)) throw new BadRequestException('Dia da semana repetido no horário.');
    seen.add(d.weekday);
    if (!d.isWorkday) {
      return {
        weekday: d.weekday,
        isWorkday: false,
        startTime: null,
        endTime: null,
        breakStart: null,
        breakEnd: null,
        breakMinutes: 0,
        breakPaid: false,
        expectedMinutes: 0,
        flexStartFrom: null,
        flexStartTo: null,
      };
    }
    if (!d.startTime || !d.endTime) {
      throw new BadRequestException('Os dias de trabalho precisam de hora de entrada e de saída.');
    }
    const span = spanMinutes(d.startTime, d.endTime);
    let breakMinutes = d.breakMinutes ?? 0;
    if (d.breakStart && d.breakEnd)
      breakMinutes = d.breakMinutes ?? spanMinutes(d.breakStart, d.breakEnd);
    if (breakMinutes >= span) {
      throw new BadRequestException(
        'O intervalo não pode ser igual ou maior do que o período de trabalho.',
      );
    }
    if (flexible && ((d.flexStartFrom && !d.flexStartTo) || (!d.flexStartFrom && d.flexStartTo))) {
      throw new BadRequestException('A janela de entrada flexível precisa de início e de fim.');
    }
    if (d.flexStartFrom && d.flexStartTo && hhmmToMin(d.flexStartTo) < hhmmToMin(d.flexStartFrom)) {
      throw new BadRequestException('A janela de entrada flexível está invertida.');
    }
    const breakPaid = d.breakPaid ?? false;
    return {
      weekday: d.weekday,
      isWorkday: true,
      startTime: d.startTime,
      endTime: d.endTime,
      breakStart: d.breakStart ?? null,
      breakEnd: d.breakEnd ?? null,
      breakMinutes,
      breakPaid,
      expectedMinutes: expectedMinutesOf(span, breakMinutes, breakPaid),
      flexStartFrom: d.flexStartFrom ?? null,
      flexStartTo: d.flexStartTo ?? null,
    };
  });
}

@Injectable()
export class SchedulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
  ) {}

  // ─── Modelos de horário ─────────────────────────────────────────────────────

  async list(q: ScheduleQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.attSchedule.findMany({
      where: {
        tenantId,
        ...(q.includeArchived ? {} : { archived: false }),
        ...(q.search ? { name: { contains: q.search, mode: 'insensitive' } } : {}),
      },
      include: { ...INCLUDE_DAYS, _count: { select: { assignments: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map(({ _count, ...s }) => ({ ...s, assignmentCount: _count.assignments }));
  }

  async get(id: string): Promise<ScheduleWithDays> {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.attSchedule.findFirst({
      where: { id, tenantId },
      include: INCLUDE_DAYS,
    });
    if (!row) throw new NotFoundException('Horário não encontrado.');
    return row;
  }

  async create(user: CurrentUserData, dto: CreateScheduleDto): Promise<ScheduleWithDays> {
    const tenantId = await this.ctx.tenantId();
    this.assertPeriod(dto.validFrom, dto.validTo);
    const days = normalizeDays(dto.days, dto.type === 'FLEXIBLE');
    this.assertTypeRules(dto.type, days, dto.minDailyMinutes);
    const dup = await this.prisma.attSchedule.findFirst({
      where: { tenantId, name: dto.name, archived: false },
    });
    if (dup) throw new ConflictException('Já existe um horário activo com esse nome.');
    const row = await this.prisma.attSchedule.create({
      data: {
        tenantId,
        name: dto.name,
        description: dto.description,
        type: dto.type,
        validFrom: ymdToDate(dto.validFrom.slice(0, 10)),
        validTo: dto.validTo ? ymdToDate(dto.validTo.slice(0, 10)) : null,
        toleranceMinutes: dto.toleranceMinutes,
        roundingMinutes: dto.roundingMinutes,
        breakDeductionMode: dto.breakDeductionMode ?? 'NONE',
        minDailyMinutes: dto.minDailyMinutes,
        minWeeklyMinutes: dto.minWeeklyMinutes,
        createdById: user.id,
        days: { create: days.map(d => ({ ...d, tenantId })) },
      },
      include: INCLUDE_DAYS,
    });
    await this.audit.log(user.id, 'CREATE', TA_AUDIT.schedule, row.id, {
      name: row.name,
      type: row.type,
    });
    return row;
  }

  async update(
    user: CurrentUserData,
    id: string,
    dto: UpdateScheduleDto,
  ): Promise<ScheduleWithDays> {
    const tenantId = await this.ctx.tenantId();
    const current = await this.get(id);
    this.assertPeriod(
      dto.validFrom ?? dateToYmd(current.validFrom),
      dto.validTo ?? (current.validTo ? dateToYmd(current.validTo) : undefined),
    );
    const type = dto.type ?? current.type;
    const days = dto.days ? normalizeDays(dto.days, type === 'FLEXIBLE') : null;
    if (days)
      this.assertTypeRules(type, days, dto.minDailyMinutes ?? current.minDailyMinutes ?? undefined);
    const { days: _d, validFrom, validTo, ...rest } = dto;
    const row = await this.prisma.$transaction(async tx => {
      if (days) {
        await tx.attScheduleDay.deleteMany({ where: { scheduleId: id } });
        await tx.attScheduleDay.createMany({
          data: days.map(d => ({ ...d, tenantId, scheduleId: id })),
        });
      }
      return tx.attSchedule.update({
        where: { id },
        data: {
          ...rest,
          ...(validFrom ? { validFrom: ymdToDate(validFrom.slice(0, 10)) } : {}),
          ...(validTo ? { validTo: ymdToDate(validTo.slice(0, 10)) } : {}),
        },
        include: INCLUDE_DAYS,
      });
    });
    await this.audit.log(user.id, 'UPDATE', TA_AUDIT.schedule, id, {
      changed: Object.keys(dto),
      daysReplaced: !!days,
    });
    return row;
  }

  async duplicate(user: CurrentUserData, id: string): Promise<ScheduleWithDays> {
    const src = await this.get(id);
    const tenantId = await this.ctx.tenantId();
    let name = `${src.name} (cópia)`;
    for (let i = 2; await this.prisma.attSchedule.findFirst({ where: { tenantId, name } }); i++) {
      name = `${src.name} (cópia ${i})`;
    }
    const { id: _id, createdAt: _c, updatedAt: _u, days, archived: _a, ...base } = src;
    const row = await this.prisma.attSchedule.create({
      data: {
        ...base,
        name,
        createdById: user.id,
        days: { create: days.map(({ id: _di, scheduleId: _s, ...d }) => d) },
      },
      include: INCLUDE_DAYS,
    });
    await this.audit.log(user.id, 'DUPLICATE', TA_AUDIT.schedule, row.id, { from: id });
    return row;
  }

  async setArchived(
    user: CurrentUserData,
    id: string,
    archived: boolean,
  ): Promise<ScheduleWithDays> {
    await this.get(id);
    if (archived) {
      const today = this.ctxToday(await this.ctx.settings());
      const inUse = await this.prisma.attScheduleAssignment.count({
        where: { scheduleId: id, OR: [{ endDate: null }, { endDate: { gte: ymdToDate(today) } }] },
      });
      if (inUse > 0) {
        throw new ConflictException(
          'O horário tem atribuições em vigor. Termine-as ou substitua o horário antes de arquivar.',
        );
      }
    }
    const row = await this.prisma.attSchedule.update({
      where: { id },
      data: { archived },
      include: INCLUDE_DAYS,
    });
    await this.audit.log(user.id, archived ? 'ARCHIVE' : 'UNARCHIVE', TA_AUDIT.schedule, id, {});
    return row;
  }

  // ─── Atribuições ────────────────────────────────────────────────────────────

  async listAssignments(q: AssignmentQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const today = ymdToDate(this.ctxToday(await this.ctx.settings()));
    const where: Prisma.AttScheduleAssignmentWhereInput = {
      tenantId,
      ...(q.scope ? { scope: q.scope } : {}),
      ...(q.scopeRefId ? { scopeRefId: q.scopeRefId } : {}),
      ...(q.scheduleId ? { scheduleId: q.scheduleId } : {}),
      ...(q.activeOnly
        ? { startDate: { lte: today }, OR: [{ endDate: null }, { endDate: { gte: today } }] }
        : {}),
    };
    const rows = await this.prisma.attScheduleAssignment.findMany({
      where,
      include: { schedule: { select: { id: true, name: true, type: true } } },
      orderBy: [{ startDate: 'desc' }],
      take: 500,
    });
    return this.withRefNames(rows);
  }

  /** Atribui (em massa) um horário. Nunca sobrescreve o passado: fecha a atribuição anterior. */
  async assign(user: CurrentUserData, dto: AssignScheduleDto) {
    const tenantId = await this.ctx.tenantId();
    const schedule = await this.get(dto.scheduleId);
    if (schedule.archived)
      throw new BadRequestException('Não é possível atribuir um horário arquivado.');
    const start = dto.startDate.slice(0, 10);
    const end = dto.endDate?.slice(0, 10);
    this.assertPeriod(start, end);
    const created: AttScheduleAssignment[] = [];

    for (const t of dto.targets) {
      if (t.scope !== 'COMPANY' && !t.scopeRefId) {
        throw new BadRequestException(
          'Falta indicar o colaborador/departamento/equipa/cargo/local.',
        );
      }
      if (t.scope === 'USER' && !dto.reason?.trim()) {
        throw new BadRequestException('Uma excepção individual precisa de motivo.');
      }
      await this.assertRefExists(t.scope, t.scopeRefId);
      const refId = t.scope === 'COMPANY' ? null : (t.scopeRefId ?? null);

      const sameTier = await this.prisma.attScheduleAssignment.findMany({
        where: { tenantId, scope: t.scope, scopeRefId: refId },
      });
      const future = sameTier.find(
        a => dateToYmd(a.startDate) >= start && (!end || dateToYmd(a.startDate) <= end),
      );
      if (future) {
        throw new ConflictException(
          'Já existe uma atribuição a começar nesse intervalo para o mesmo destino. Termine-a primeiro.',
        );
      }
      const row = await this.prisma.$transaction(async tx => {
        // Fecha (não apaga) a atribuição em vigor que cobre o novo início.
        for (const a of sameTier) {
          const aStart = dateToYmd(a.startDate);
          const aEnd = a.endDate ? dateToYmd(a.endDate) : null;
          if (aStart < start && (!aEnd || aEnd >= start)) {
            await tx.attScheduleAssignment.update({
              where: { id: a.id },
              data: { endDate: ymdToDate(addDays(start, -1)) },
            });
          }
        }
        return tx.attScheduleAssignment.create({
          data: {
            tenantId,
            scheduleId: dto.scheduleId,
            scope: t.scope,
            scopeRefId: refId,
            startDate: ymdToDate(start),
            endDate: end ? ymdToDate(end) : null,
            reason: dto.reason,
            createdById: user.id,
          },
        });
      });
      created.push(row);
      await this.audit.log(user.id, 'ASSIGN', TA_AUDIT.assignment, row.id, {
        scheduleId: dto.scheduleId,
        scope: t.scope,
        scopeRefId: refId,
        startDate: start,
        endDate: end ?? null,
        reason: dto.reason ?? null,
      });
    }
    return { created: created.length, assignments: created };
  }

  async endAssignment(user: CurrentUserData, id: string, dto: EndAssignmentDto) {
    const tenantId = await this.ctx.tenantId();
    const a = await this.prisma.attScheduleAssignment.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Atribuição não encontrada.');
    const end = dto.endDate.slice(0, 10);
    if (end < dateToYmd(a.startDate))
      throw new BadRequestException('O fim é anterior ao início da atribuição.');
    const row = await this.prisma.attScheduleAssignment.update({
      where: { id },
      data: { endDate: ymdToDate(end) },
    });
    await this.audit.log(user.id, 'END_ASSIGNMENT', TA_AUDIT.assignment, id, {
      endDate: end,
      reason: dto.reason ?? null,
    });
    return row;
  }

  // ─── Pré-visualização e conflitos ───────────────────────────────────────────

  /** Horário efectivo do colaborador por dia (o colaborador só pode ver o seu). */
  async preview(user: CurrentUserData, q: WeekPreviewQueryDto) {
    const targetId = q.userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, targetId);
    const target = await this.ctx.userOrThrow(targetId);
    const settings = await this.ctx.settings();
    const from = q.from ? q.from.slice(0, 10) : this.ctxToday(settings);
    const to = addDays(from, (q.days ?? 7) - 1);
    const book = await this.loadBook(from, to);
    const holidays = await this.ctx.holidayMap(await this.ctx.tenantId(), from, to);
    return {
      user: { id: target.id, fullName: target.fullName },
      days: eachDay(from, to).map(date => ({
        date,
        holiday: holidays.get(date)?.name ?? null,
        schedule: book.dayFor(target, date),
      })),
    };
  }

  /** Carrega as atribuições que tocam [from, to] para resolução em memória (lote). */
  async loadBook(from: Ymd, to: Ymd): Promise<ScheduleBook> {
    const tenantId = await this.ctx.tenantId();
    const rows: AssignmentWithSchedule[] = await this.prisma.attScheduleAssignment.findMany({
      where: {
        tenantId,
        startDate: { lte: ymdToDate(to) },
        OR: [{ endDate: null }, { endDate: { gte: ymdToDate(from) } }],
        schedule: { archived: false },
      },
      include: { schedule: { include: INCLUDE_DAYS } },
    });
    return new ScheduleBook(rows);
  }

  /**
   * Conflitos: atribuições sobrepostas para o MESMO destino (âmbito+referência) — o histórico
   * devia ter sido fechado — e colaboradores sem qualquer horário no período.
   */
  async conflicts(q: ConflictQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const settings = await this.ctx.settings(tenantId);
    const from = q.from?.slice(0, 10) ?? this.ctxToday(settings);
    const to = q.to?.slice(0, 10) ?? addDays(from, 30);
    if (!isYmd(from) || !isYmd(to)) throw new BadRequestException('Datas inválidas.');
    const rows = await this.prisma.attScheduleAssignment.findMany({
      where: {
        tenantId,
        startDate: { lte: ymdToDate(to) },
        OR: [{ endDate: null }, { endDate: { gte: ymdToDate(from) } }],
      },
      include: { schedule: { select: { id: true, name: true } } },
    });
    const overlaps: Array<{
      scope: AttAssignmentScope;
      scopeRefId: number | null;
      assignments: string[];
    }> = [];
    const groups = new Map<string, typeof rows>();
    for (const a of rows) {
      const key = `${a.scope}:${a.scopeRefId ?? ''}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      const sorted = [...list].sort((x, y) => x.startDate.getTime() - y.startDate.getTime());
      const clashing = new Set<string>();
      for (let i = 1; i < sorted.length; i++) {
        const prevEnd = sorted[i - 1].endDate ? dateToYmd(sorted[i - 1].endDate) : '9999-12-31';
        if (prevEnd >= dateToYmd(sorted[i].startDate)) {
          clashing.add(sorted[i - 1].id);
          clashing.add(sorted[i].id);
        }
      }
      if (clashing.size) {
        overlaps.push({
          scope: sorted[0].scope,
          scopeRefId: sorted[0].scopeRefId,
          assignments: [...clashing],
        });
      }
    }

    const users = await this.ctx.activeUsersInScope(null, { departmentId: q.departmentId });
    if (q.departmentId) {
      // Com filtro de departamento, só ficam as sobreposições do departamento ou de colaboradores dele.
      const inDept = new Set(users.map(u => u.id));
      for (let i = overlaps.length - 1; i >= 0; i--) {
        const o = overlaps[i];
        const keep =
          (o.scope === 'DEPARTMENT' && o.scopeRefId === q.departmentId) ||
          (o.scope === 'USER' && o.scopeRefId !== null && inDept.has(o.scopeRefId));
        if (!keep) overlaps.splice(i, 1);
      }
    }
    const book = await this.loadBook(from, to);
    const unassigned: Array<Pick<TaUserLite, 'id' | 'fullName'> & { firstDay: Ymd }> = [];
    for (const u of users) {
      const day = eachDay(from, to).find(d => !book.winner(u, d));
      if (day) unassigned.push({ id: u.id, fullName: u.fullName, firstDay: day });
    }
    const shown = unassigned.slice(0, 200);
    const avatars = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: shown.map(u => u.id) } },
          select: { id: true, avatarUrl: true },
        })
      ).map(a => [a.id, a.avatarUrl]),
    );
    return {
      from,
      to,
      overlaps,
      unassigned: shown.map(u => ({ ...u, avatarUrl: avatars.get(u.id) ?? null })),
      unassignedTotal: unassigned.length,
    };
  }

  // ─── internos ───────────────────────────────────────────────────────────────

  private ctxToday(settings: { timezone: string }): Ymd {
    return this.ctx.today(settings);
  }

  private assertPeriod(from: string, to?: string): void {
    const f = from.slice(0, 10);
    if (!isYmd(f)) throw new BadRequestException('Data de início inválida.');
    if (to) {
      const t = to.slice(0, 10);
      if (!isYmd(t) || t < f) throw new BadRequestException('A data de fim é anterior ao início.');
    }
  }

  private assertTypeRules(type: string, days: DayRow[], minDaily?: number): void {
    const work = days.filter(d => d.isWorkday);
    if (type !== 'EXEMPT' && work.length === 0) {
      throw new BadRequestException('O horário precisa de pelo menos um dia de trabalho.');
    }
    if (type === 'FLEXIBLE' && !minDaily && work.every(d => !d.flexStartFrom)) {
      throw new BadRequestException(
        'O horário flexível precisa de uma janela de entrada ou de horas mínimas por dia.',
      );
    }
  }

  private async assertRefExists(scope: AttAssignmentScope, id?: number): Promise<void> {
    if (scope === 'COMPANY' || !id) return;
    const checks: Record<string, () => Promise<unknown>> = {
      USER: () => this.prisma.user.findUnique({ where: { id }, select: { id: true } }),
      TEAM: () => this.prisma.user.findUnique({ where: { id }, select: { id: true } }),
      DEPARTMENT: () => this.prisma.department.findUnique({ where: { id }, select: { id: true } }),
      POSITION: () => this.prisma.position.findUnique({ where: { id }, select: { id: true } }),
      LOCATION: () => this.prisma.unit.findUnique({ where: { id }, select: { id: true } }),
    };
    if (!(await checks[scope]()))
      throw new NotFoundException('O destino da atribuição não existe.');
  }

  private async withRefNames<T extends AttScheduleAssignment>(
    rows: T[],
  ): Promise<Array<T & { targetName: string }>> {
    const userIds = rows
      .filter(r => (r.scope === 'USER' || r.scope === 'TEAM') && r.scopeRefId)
      .map(r => r.scopeRefId);
    const deptIds = rows
      .filter(r => r.scope === 'DEPARTMENT' && r.scopeRefId)
      .map(r => r.scopeRefId);
    const posIds = rows.filter(r => r.scope === 'POSITION' && r.scopeRefId).map(r => r.scopeRefId);
    const unitIds = rows.filter(r => r.scope === 'LOCATION' && r.scopeRefId).map(r => r.scopeRefId);
    const [users, depts, poss, units] = await Promise.all([
      this.ctx.usersByIds(userIds),
      this.prisma.department.findMany({
        where: { id: { in: deptIds } },
        select: { id: true, name: true },
      }),
      this.prisma.position.findMany({
        where: { id: { in: posIds } },
        select: { id: true, name: true },
      }),
      this.prisma.unit.findMany({
        where: { id: { in: unitIds } },
        select: { id: true, name: true },
      }),
    ]);
    const deptMap = new Map(depts.map(d => [d.id, d.name]));
    const posMap = new Map(poss.map(p => [p.id, p.name]));
    const unitMap = new Map(units.map(u => [u.id, u.name]));
    return rows.map(r => {
      let targetName = 'Toda a empresa';
      const ref = r.scopeRefId ?? 0;
      if (r.scope === 'USER') targetName = users.get(ref)?.fullName ?? `Colaborador #${ref}`;
      else if (r.scope === 'TEAM')
        targetName = `Equipa de ${users.get(ref)?.fullName ?? `#${ref}`}`;
      else if (r.scope === 'DEPARTMENT') targetName = deptMap.get(ref) ?? `Departamento #${ref}`;
      else if (r.scope === 'POSITION') targetName = posMap.get(ref) ?? `Cargo #${ref}`;
      else if (r.scope === 'LOCATION') targetName = unitMap.get(ref) ?? `Local #${ref}`;
      return { ...r, targetName };
    });
  }
}
