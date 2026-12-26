// src/attendance/overtime/overtime.service.ts
// Aba 8.8 — Trabalho extraordinário: pedidos prévios e horas detectadas no apuramento, fluxo
// gestor → RH (se exceder limite), limites e majorações configuráveis, banco de horas ou folha.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AttCompensationTarget,
  AttOvertimeDayType,
  AttOvertimeRequest,
  AttOvertimeStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, pageParams } from '../core/ta-access';
import {
  Ymd,
  addDays,
  dateToYmd,
  hhmmToMin,
  isYmd,
  nightMinutes,
  spanMinutes,
  weekdayOf,
  ymdToDate,
} from '../core/ta-time.util';
import { SchedulesService } from '../schedules/schedules.service';
import { TimeBankService } from '../time-bank/time-bank.service';
import {
  CreateOvertimeDto,
  DetectOvertimeDto,
  OvertimeDecisionDto,
  OvertimeKpiQueryDto,
  OvertimeQueryDto,
  UpdateOvertimeDto,
} from './overtime.dto';

interface HistoryItem {
  at: string;
  by: number | null;
  action: string;
  comment?: string | null;
}

interface LimitCheck {
  exceeded: Array<{
    scope: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ANNUAL';
    used: number;
    limit: number;
  }>;
  near: Array<{ scope: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ANNUAL'; used: number; limit: number }>;
}

const ACTIVE: AttOvertimeStatus[] = ['PENDING', 'PENDING_HR', 'APPROVED'];

function mondayOf(ymd: Ymd): Ymd {
  return addDays(ymd, -((weekdayOf(ymd) + 6) % 7));
}

@Injectable()
export class OvertimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
    private readonly schedules: SchedulesService,
    private readonly bank: TimeBankService,
  ) {}

  // ─── Pedidos ────────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateOvertimeDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const targetUser = dto.userId ?? user.id;
    if (targetUser !== user.id) await this.ctx.assertCanManageUser(user, targetUser);
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    await this.ctx.assertPeriodOpen(settings.tenantId, targetUser, date);
    const minutes = spanMinutes(dto.startTime, dto.endTime);
    if (minutes < 15 || minutes > 16 * 60)
      throw new BadRequestException('Duração inválida (entre 15 min e 16 h).');
    const overlap = await this.prisma.attOvertimeRequest.findFirst({
      where: {
        tenantId: settings.tenantId,
        userId: targetUser,
        date: ymdToDate(date),
        status: { in: ACTIVE },
      },
    });
    if (overlap)
      throw new ConflictException('Já existe um pedido de horas extra activo para este dia.');

    const dayType = await this.classifyDay(settings, targetUser, date, dto.startTime, dto.endTime);
    const limits = await this.checkLimits(settings, targetUser, date, minutes);
    if (limits.exceeded.length && settings.overtimeOverLimitPolicy === 'BLOCK') {
      throw new ConflictException(
        `Limite de horas extra excedido (${limits.exceeded.map(e => e.scope).join(', ')}).`,
      );
    }
    const hrRequired =
      limits.exceeded.length > 0 ||
      (settings.overtimeHrThresholdMin > 0 && minutes > settings.overtimeHrThresholdMin);

    const row = await this.prisma.attOvertimeRequest.create({
      data: {
        tenantId: settings.tenantId,
        userId: targetUser,
        date: ymdToDate(date),
        startTime: dto.startTime,
        endTime: dto.endTime,
        minutes,
        origin: 'REQUESTED',
        dayType,
        target: dto.target,
        reason: dto.reason,
        project: dto.project,
        requestedById: user.id,
        status: 'PENDING',
        history: [this.event(user.id, 'SUBMIT', dto.reason)] as unknown as Prisma.InputJsonValue,
        hrRequired,
      },
    });
    await this.audit.log(user.id, 'REQUEST_OVERTIME', TA_AUDIT.overtime, row.id, {
      userId: targetUser,
      date,
      minutes,
      dayType,
      target: dto.target,
      hrRequired,
    });
    const managers = await this.notify.managersOf(targetUser);
    await this.notify.notify(
      (managers.length ? managers : await this.notify.hrUserIds()).filter(id => id !== user.id),
      'Pedido de horas extra',
      `Há um pedido de ${(minutes / 60).toFixed(1)} h extra para ${date} por decidir.`,
      { overtimeId: row.id },
    );
    return { request: this.view(row, user), warnings: this.warnings(limits, hrRequired) };
  }

  /** O colaborador corrige e reenvia um pedido devolvido (ou ainda pendente). */
  async resubmit(user: CurrentUserData, id: string, dto: UpdateOvertimeDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const r = await this.byId(settings.tenantId, id);
    if (r.userId !== user.id && r.requestedById !== user.id) {
      throw new ForbiddenException('Só quem fez o pedido o pode alterar.');
    }
    if (!['RETURNED', 'PENDING'].includes(r.status))
      throw new ConflictException('Este pedido já não pode ser alterado.');
    const date = (dto.date ?? dateToYmd(r.date)).slice(0, 10);
    const startTime = dto.startTime ?? r.startTime;
    const endTime = dto.endTime ?? r.endTime;
    if (!startTime || !endTime) throw new BadRequestException('Indique a hora de início e de fim.');
    await this.ctx.assertPeriodOpen(settings.tenantId, r.userId, date);
    const minutes = spanMinutes(startTime, endTime);
    const dayType = await this.classifyDay(settings, r.userId, date, startTime, endTime);
    const limits = await this.checkLimits(settings, r.userId, date, minutes, r.id);
    if (limits.exceeded.length && settings.overtimeOverLimitPolicy === 'BLOCK') {
      throw new ConflictException('Limite de horas extra excedido.');
    }
    const hrRequired =
      limits.exceeded.length > 0 ||
      (settings.overtimeHrThresholdMin > 0 && minutes > settings.overtimeHrThresholdMin);
    const row = await this.prisma.attOvertimeRequest.update({
      where: { id },
      data: {
        date: ymdToDate(date),
        startTime,
        endTime,
        minutes,
        dayType,
        reason: dto.reason ?? r.reason,
        project: dto.project ?? r.project,
        target: dto.target ?? r.target,
        status: 'PENDING',
        hrRequired,
        history: this.append(r, this.event(user.id, 'RESUBMIT', dto.reason ?? null)),
      },
    });
    await this.audit.log(user.id, 'RESUBMIT_OVERTIME', TA_AUDIT.overtime, id, { date, minutes });
    return { request: this.view(row, user), warnings: this.warnings(limits, hrRequired) };
  }

  async cancel(user: CurrentUserData, id: string) {
    const settings = await this.ctx.settings();
    const r = await this.byId(settings.tenantId, id);
    if (r.userId !== user.id && r.requestedById !== user.id)
      throw new ForbiddenException('Só quem fez o pedido o pode cancelar.');
    if (!['PENDING', 'RETURNED'].includes(r.status))
      throw new ConflictException('Este pedido já não pode ser cancelado.');
    const row = await this.prisma.attOvertimeRequest.update({
      where: { id },
      data: { status: 'CANCELLED', history: this.append(r, this.event(user.id, 'CANCEL', null)) },
    });
    await this.audit.log(user.id, 'CANCEL_OVERTIME', TA_AUDIT.overtime, id, {});
    return this.view(row, user);
  }

  // ─── Decisão ────────────────────────────────────────────────────────────────

  async decide(user: CurrentUserData, id: string, dto: OvertimeDecisionDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const r = await this.byId(settings.tenantId, id);
    if (r.userId === user.id)
      throw new ForbiddenException('Não pode decidir as suas próprias horas extra.');
    if (!['PENDING', 'PENDING_HR'].includes(r.status))
      throw new ConflictException('Este pedido já foi decidido.');
    if (r.status === 'PENDING_HR' && !isTaAdmin(user)) {
      throw new ForbiddenException('Este pedido aguarda a aprovação do RH.');
    }
    await this.ctx.assertCanManageUser(user, r.userId);
    if ((dto.decision === 'REJECT' || dto.decision === 'RETURN') && !dto.comment?.trim()) {
      throw new BadRequestException('Indique o motivo ao rejeitar ou devolver.');
    }
    const hrRequired = r.hrRequired;
    const action = dto.decision;
    let status: AttOvertimeStatus;
    if (action === 'REJECT') status = 'REJECTED';
    else if (action === 'RETURN') status = 'RETURNED';
    else status = hrRequired && !isTaAdmin(user) ? 'PENDING_HR' : 'APPROVED';

    const data: Prisma.AttOvertimeRequestUncheckedUpdateInput = {
      status,
      decisionNote: dto.comment,
      history: this.append(r, this.event(user.id, action, dto.comment ?? null)),
    };
    if (r.status === 'PENDING') {
      data.managerId = user.id;
      data.managerDecidedAt = new Date();
    } else {
      data.hrId = user.id;
      data.hrDecidedAt = new Date();
    }
    if (dto.target) data.target = dto.target;

    let row: AttOvertimeRequest;
    if (status === 'APPROVED') {
      await this.ctx.assertPeriodOpen(settings.tenantId, r.userId, dateToYmd(r.date));
      row = await this.finalizeApproval(settings, r, data, user.id, dto.target);
    } else {
      row = await this.prisma.attOvertimeRequest.update({ where: { id }, data });
    }
    await this.audit.log(user.id, `${action}_OVERTIME`, TA_AUDIT.overtime, id, {
      userId: r.userId,
      minutes: r.minutes,
      status,
      comment: dto.comment ?? null,
    });
    const titles: Record<string, string> = {
      APPROVED: 'Horas extra aprovadas',
      PENDING_HR: 'Horas extra a aguardar o RH',
      REJECTED: 'Horas extra rejeitadas',
      RETURNED: 'Horas extra devolvidas',
    };
    await this.notify.notify(
      [r.userId],
      titles[status] ?? 'Horas extra',
      dto.comment ?? `O seu pedido de ${dateToYmd(r.date)} foi atualizado.`,
      { overtimeId: id },
    );
    if (status === 'PENDING_HR') {
      await this.notify.notify(
        await this.notify.hrUserIds(),
        'Horas extra por aprovar (RH)',
        'Um pedido excede o limite e aguarda a sua decisão.',
        { overtimeId: id },
      );
    }
    return this.view(row, user);
  }

  /** Horas acima do horário apuradas em 8.2 ficam «pendentes de aprovação» (uma por colaborador/dia). */
  async detect(dto: DetectOvertimeDto, actorId: number | null = null) {
    const settings = await this.ctx.settings();
    const from = dto.from.slice(0, 10);
    const to = dto.to.slice(0, 10);
    if (!isYmd(from) || !isYmd(to) || to < from)
      throw new BadRequestException('Intervalo inválido.');
    const days = await this.prisma.attDay.findMany({
      where: {
        tenantId: settings.tenantId,
        overtimeMinutes: { gt: 0 },
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
    });
    if (days.length === 0) return { created: 0 };
    const existing = await this.prisma.attOvertimeRequest.findMany({
      where: {
        tenantId: settings.tenantId,
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
        status: { notIn: ['REJECTED', 'CANCELLED'] },
      },
      select: { userId: true, date: true },
    });
    const have = new Set(existing.map(e => `${e.userId}|${dateToYmd(e.date)}`));
    const holidays = await this.ctx.holidayMap(settings.tenantId, from, to);
    let created = 0;
    for (const d of days) {
      const ymd = dateToYmd(d.date);
      if (have.has(`${d.userId}|${ymd}`)) continue;
      const dayType: AttOvertimeDayType = holidays.has(ymd)
        ? 'HOLIDAY'
        : d.expectedMinutes === 0
          ? 'REST_DAY'
          : 'WORKDAY';
      const limits = await this.checkLimits(settings, d.userId, ymd, d.overtimeMinutes);
      const hrRequired =
        limits.exceeded.length > 0 ||
        (settings.overtimeHrThresholdMin > 0 &&
          d.overtimeMinutes > settings.overtimeHrThresholdMin);
      await this.prisma.attOvertimeRequest.create({
        data: {
          tenantId: settings.tenantId,
          userId: d.userId,
          date: d.date,
          minutes: d.overtimeMinutes,
          origin: 'DETECTED',
          dayType,
          target: 'PAYMENT',
          reason: 'Horas acima do horário apuradas automaticamente',
          status: 'PENDING',
          hrRequired,
          history: [this.event(actorId, 'DETECTED', null)] as unknown as Prisma.InputJsonValue,
        },
      });
      created++;
    }
    return { created };
  }

  // ─── Consultas ──────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: OvertimeQueryDto) {
    const settings = await this.ctx.settings();
    const ids = await this.ctx.visibleUserIds(user);
    const p = pageParams(q.page, q.limit);
    const and: Prisma.AttOvertimeRequestWhereInput[] = [{ tenantId: settings.tenantId }];
    if (ids) and.push({ userId: { in: ids } });
    if (q.userId) {
      await this.ctx.assertCanAccessUser(user, q.userId);
      and.push({ userId: q.userId });
    }
    if (q.departmentId) {
      const dep = await this.prisma.user.findMany({
        where: { departmentId: q.departmentId },
        select: { id: true },
      });
      and.push({ userId: { in: dep.map(d => d.id) } });
    }
    if (q.status) and.push({ status: q.status });
    if (q.origin) and.push({ origin: q.origin });
    if (q.from) and.push({ date: { gte: ymdToDate(q.from.slice(0, 10)) } });
    if (q.to) and.push({ date: { lte: ymdToDate(q.to.slice(0, 10)) } });
    if (q.awaitingMe) {
      and.push(
        isTaAdmin(user) ? { status: { in: ['PENDING', 'PENDING_HR'] } } : { status: 'PENDING' },
      );
      and.push({ userId: { not: user.id } });
    }
    const where: Prisma.AttOvertimeRequestWhereInput = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.attOvertimeRequest.findMany({
        where,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: p.skip,
        take: p.take,
      }),
      this.prisma.attOvertimeRequest.count({ where }),
    ]);
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    const depIds = [
      ...new Set(
        [...users.values()].map(u => u.departmentId).filter((d): d is number => d != null),
      ),
    ];
    const deps = depIds.length
      ? await this.prisma.department.findMany({
          where: { id: { in: depIds } },
          select: { id: true, name: true },
        })
      : [];
    const depName = new Map(deps.map(d => [d.id, d.name]));
    return buildPaginatedResponse(
      rows.map(r => ({
        ...this.view(r, user),
        userName: users.get(r.userId)?.fullName ?? `#${r.userId}`,
        departmentName: depName.get(users.get(r.userId)?.departmentId ?? -1) ?? null,
      })),
      total,
      p.page,
      p.limit,
    );
  }

  async get(user: CurrentUserData, id: string) {
    const settings = await this.ctx.settings();
    const r = await this.byId(settings.tenantId, id);
    await this.ctx.assertCanAccessUser(user, r.userId);
    const users = await this.ctx.usersByIds([r.userId]);
    return { ...this.view(r, user), userName: users.get(r.userId)?.fullName ?? `#${r.userId}` };
  }

  /** Resumo do uso dos limites do colaborador (alertas quando se aproxima do limite). */
  async usage(user: CurrentUserData, userId?: number, date?: string) {
    const settings = await this.ctx.settings();
    const target = userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, target);
    const d = (date ?? this.ctx.today(settings)).slice(0, 10);
    const used = await this.usedMinutes(settings.tenantId, target, d);
    const s = settings;
    return {
      date: d,
      policy: s.overtimeOverLimitPolicy,
      warnPct: s.overtimeWarnPct,
      limits: {
        daily: { used: used.daily, limit: s.overtimeDailyLimitMin },
        weekly: { used: used.weekly, limit: s.overtimeWeeklyLimitMin },
        monthly: { used: used.monthly, limit: s.overtimeMonthlyLimitMin },
        annual: { used: used.annual, limit: s.overtimeAnnualLimitMin },
      },
    };
  }

  async kpis(user: CurrentUserData, q: OvertimeKpiQueryDto) {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const to = (q.to ?? today).slice(0, 10);
    const from = (q.from ?? `${to.slice(0, 8)}01`).slice(0, 10);
    const ids = await this.ctx.visibleUserIds(user);
    let scope = ids;
    if (q.departmentId) {
      const dep = await this.prisma.user.findMany({
        where: { departmentId: q.departmentId, ...(ids ? { id: { in: ids } } : {}) },
        select: { id: true },
      });
      scope = dep.map(d => d.id);
    }
    const where: Prisma.AttOvertimeRequestWhereInput = {
      tenantId: settings.tenantId,
      ...(scope ? { userId: { in: scope } } : {}),
      date: { gte: ymdToDate(from), lte: ymdToDate(to) },
    };
    const [approved, pending, byUser] = await Promise.all([
      this.prisma.attOvertimeRequest.aggregate({
        where: { ...where, status: 'APPROVED' },
        _sum: { minutes: true, estimatedCost: true },
      }),
      this.prisma.attOvertimeRequest.count({
        where: { ...where, status: { in: ['PENDING', 'PENDING_HR'] } },
      }),
      this.prisma.attOvertimeRequest.groupBy({
        by: ['userId'],
        where: { ...where, status: { in: ['APPROVED', 'PENDING', 'PENDING_HR'] } },
        _sum: { minutes: true },
        orderBy: { _sum: { minutes: 'desc' } },
        take: 10,
      }),
    ]);
    const users = await this.ctx.usersByIds(byUser.map(b => b.userId));
    // Só o 1.º lugar mostra fotografia no cartão: evita enviar até 10 avatares (data-URL) por pedido.
    const leaderPhoto = byUser[0]
      ? await this.prisma.user.findUnique({
          where: { id: byUser[0].userId },
          select: { avatarUrl: true },
        })
      : null;
    const depIds = [
      ...new Set([...users.values()].map(u => u.departmentId).filter((v): v is number => !!v)),
    ];
    const deps = await this.prisma.department.findMany({
      where: { id: { in: depIds } },
      select: { id: true, name: true },
    });
    const depName = new Map(deps.map(d => [d.id, d.name]));
    const byDept = new Map<string, number>();
    for (const b of byUser) {
      const dn = depName.get(users.get(b.userId)?.departmentId ?? -1) ?? 'Sem departamento';
      byDept.set(dn, (byDept.get(dn) ?? 0) + (b._sum.minutes ?? 0));
    }
    return {
      from,
      to,
      approvedMinutes: approved._sum.minutes ?? 0,
      // O custo deriva de salários: só RH/administração o vêem.
      estimatedCost: isTaAdmin(user) ? Number(approved._sum.estimatedCost ?? 0) : null,
      pendingRequests: pending,
      topEmployees: byUser.map((b, i) => ({
        userId: b.userId,
        fullName: users.get(b.userId)?.fullName ?? `#${b.userId}`,
        minutes: b._sum.minutes ?? 0,
        avatarUrl: i === 0 ? (leaderPhoto?.avatarUrl ?? null) : null,
      })),
      topDepartments: [...byDept.entries()]
        .map(([name, minutes]) => ({ name, minutes }))
        .sort((a, b) => b.minutes - a.minutes)
        .slice(0, 5),
    };
  }

  // ─── Folha de salários ──────────────────────────────────────────────────────

  /** No fecho do período: as horas aprovadas destinadas a pagamento seguem para a folha (OvertimeRecord). */
  async syncToPayroll(
    closeId: string,
    userIds: number[],
    from: Ymd,
    to: Ymd,
    actorId: number,
  ): Promise<number> {
    const tenantId = await this.ctx.tenantId();
    const rows = await this.prisma.attOvertimeRequest.findMany({
      where: {
        tenantId,
        userId: { in: userIds },
        status: 'APPROVED',
        target: 'PAYMENT',
        payrollCloseId: null,
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
    });
    for (const r of rows) {
      await this.prisma.$transaction([
        this.prisma.overtimeRecord.create({
          data: {
            userId: r.userId,
            date: r.date,
            overtimeMinutes: r.minutes,
            reason: `ATT_CLOSE:${closeId}|${r.id}`,
            compensateWithTime: false,
            status: 'APPROVED',
            reviewedById: actorId,
            reviewedAt: new Date(),
          },
        }),
        this.prisma.attOvertimeRequest.update({
          where: { id: r.id },
          data: { payrollCloseId: closeId },
        }),
      ]);
    }
    return rows.length;
  }

  /** Reabertura: retira da folha o que o fecho tinha enviado. */
  async unsyncFromPayroll(closeId: string): Promise<void> {
    await this.prisma.overtimeRecord.deleteMany({
      where: { reason: { startsWith: `ATT_CLOSE:${closeId}|` } },
    });
    await this.prisma.attOvertimeRequest.updateMany({
      where: { payrollCloseId: closeId },
      data: { payrollCloseId: null },
    });
  }

  /** Pedidos ainda por decidir que impedem o fecho. */
  countUndecided(tenantId: string, userIds: number[], from: Ymd, to: Ymd): Promise<number> {
    return this.prisma.attOvertimeRequest.count({
      where: {
        tenantId,
        userId: { in: userIds },
        status: { in: ['PENDING', 'PENDING_HR'] },
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
    });
  }

  // ─── Internos ───────────────────────────────────────────────────────────────

  private async finalizeApproval(
    settings: TaSettings,
    r: AttOvertimeRequest,
    data: Prisma.AttOvertimeRequestUncheckedUpdateInput,
    approverId: number,
    targetOverride?: AttCompensationTarget,
  ): Promise<AttOvertimeRequest> {
    const rate = settings.overtimeRates[r.dayType] ?? 1;
    const target = targetOverride ?? r.target;
    const cost = await this.estimateCost(settings, r.userId, r.minutes, rate, dateToYmd(r.date));
    let ledgerId: string | null = null;
    if (target === 'TIME_BANK') {
      const factor = settings.timeBankFactors[r.dayType] ?? 1;
      const credit = Math.round(r.minutes * factor);
      const entry = await this.bank.post({
        tenantId: settings.tenantId,
        userId: r.userId,
        date: dateToYmd(r.date),
        type: 'CREDIT',
        minutes: credit,
        source: r.dayType === 'WORKDAY' || r.dayType === 'NIGHT' ? 'OVERTIME' : 'REST_DAY_WORK',
        refType: 'AttOvertimeRequest',
        refId: r.id,
        approvedById: approverId,
        createdById: approverId,
        note: `Horas extra de ${dateToYmd(r.date)} (×${factor})`,
      });
      ledgerId = entry.id;
    }
    return this.prisma.attOvertimeRequest.update({
      where: { id: r.id },
      data: { ...data, rate, estimatedCost: cost, ledgerId, target },
    });
  }

  /** Custo estimado = horas × valor/hora (salário base ÷ horas mensais normais) × majoração. */
  private async estimateCost(
    settings: TaSettings,
    userId: number,
    minutes: number,
    rate: number,
    ymd: Ymd,
  ): Promise<number | null> {
    const comp = await this.prisma.employeeCompensation.findFirst({
      where: {
        userId,
        effectiveFrom: { lte: ymdToDate(ymd) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: ymdToDate(ymd) } }],
      },
      orderBy: { effectiveFrom: 'desc' },
      select: { baseSalary: true },
    });
    const monthlyHours = ((settings.weeklyNormalMinutes / 60) * 52) / 12;
    if (!comp || monthlyHours <= 0) return null;
    return Math.round((comp.baseSalary / monthlyHours) * (minutes / 60) * rate * 100) / 100;
  }

  private async classifyDay(
    settings: TaSettings,
    userId: number,
    date: Ymd,
    start: string,
    end: string,
  ): Promise<AttOvertimeDayType> {
    const holidays = await this.ctx.holidayMap(settings.tenantId, date, date);
    if (holidays.has(date)) return 'HOLIDAY';
    const user = await this.ctx.userOrThrow(userId);
    const book = await this.schedules.loadBook(date, date);
    const sched = book.dayFor(user, date);
    const shift = await this.prisma.attShiftAssignment.findFirst({
      where: { tenantId: settings.tenantId, userId, date: ymdToDate(date), status: 'PUBLISHED' },
    });
    const restByShift = shift ? !shift.templateId : false;
    const rest = restByShift || (sched ? !sched.isWorkday : [0, 6].includes(weekdayOf(date)));
    if (rest) return 'REST_DAY';
    const s = hhmmToMin(start);
    const night = nightMinutes(
      s,
      s + spanMinutes(start, end),
      settings.nightStart,
      settings.nightEnd,
    );
    return night * 2 >= spanMinutes(start, end) ? 'NIGHT' : 'WORKDAY';
  }

  private async usedMinutes(tenantId: string, userId: number, date: Ymd, excludeId?: string) {
    const monday = mondayOf(date);
    const yearStart = `${date.slice(0, 4)}-01-01`;
    const monthStart = `${date.slice(0, 7)}-01`;
    const sum = async (from: Ymd, to: Ymd) => {
      const r = await this.prisma.attOvertimeRequest.aggregate({
        where: {
          tenantId,
          userId,
          status: { in: ACTIVE },
          date: { gte: ymdToDate(from), lte: ymdToDate(to) },
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        _sum: { minutes: true },
      });
      return r._sum.minutes ?? 0;
    };
    const [daily, weekly, monthly, annual] = await Promise.all([
      sum(date, date),
      sum(monday, addDays(monday, 6)),
      sum(monthStart, `${date.slice(0, 7)}-31`),
      sum(yearStart, `${date.slice(0, 4)}-12-31`),
    ]);
    return { daily, weekly, monthly, annual };
  }

  private async checkLimits(
    settings: TaSettings,
    userId: number,
    date: Ymd,
    minutes: number,
    excludeId?: string,
  ): Promise<LimitCheck> {
    const used = await this.usedMinutes(settings.tenantId, userId, date, excludeId);
    const defs = [
      { scope: 'DAILY' as const, used: used.daily, limit: settings.overtimeDailyLimitMin },
      { scope: 'WEEKLY' as const, used: used.weekly, limit: settings.overtimeWeeklyLimitMin },
      { scope: 'MONTHLY' as const, used: used.monthly, limit: settings.overtimeMonthlyLimitMin },
      { scope: 'ANNUAL' as const, used: used.annual, limit: settings.overtimeAnnualLimitMin },
    ].filter(d => d.limit > 0);
    const out: LimitCheck = { exceeded: [], near: [] };
    for (const d of defs) {
      const total = d.used + minutes;
      if (total > d.limit) out.exceeded.push({ scope: d.scope, used: total, limit: d.limit });
      else if (total * 100 >= d.limit * settings.overtimeWarnPct)
        out.near.push({ scope: d.scope, used: total, limit: d.limit });
    }
    return out;
  }

  private warnings(l: LimitCheck, hrRequired: boolean): string[] {
    const w: string[] = [];
    for (const e of l.exceeded) w.push(`Limite ${e.scope} excedido (${e.used}/${e.limit} min).`);
    for (const n of l.near) w.push(`Perto do limite ${n.scope} (${n.used}/${n.limit} min).`);
    if (hrRequired) w.push('Este pedido precisa também da aprovação do RH.');
    return w;
  }

  private event(by: number | null, action: string, comment: string | null): HistoryItem {
    return { at: new Date().toISOString(), by, action, comment };
  }

  private append(r: AttOvertimeRequest, item: HistoryItem): Prisma.InputJsonValue {
    const prev = Array.isArray(r.history) ? (r.history as unknown as HistoryItem[]) : [];
    return [...prev, item] as unknown as Prisma.InputJsonValue;
  }

  private async byId(tenantId: string, id: string): Promise<AttOvertimeRequest> {
    const r = await this.prisma.attOvertimeRequest.findFirst({ where: { id, tenantId } });
    if (!r) throw new NotFoundException('Pedido de horas extra não encontrado.');
    return r;
  }

  /** O custo (derivado de salários) só é devolvido a RH/administração. */
  private view(r: AttOvertimeRequest, viewer: CurrentUserData) {
    const { estimatedCost, ...rest } = r;
    return {
      ...rest,
      date: dateToYmd(r.date),
      rate: r.rate === null ? null : Number(r.rate),
      estimatedCost: isTaAdmin(viewer) && estimatedCost !== null ? Number(estimatedCost) : null,
    };
  }
}
