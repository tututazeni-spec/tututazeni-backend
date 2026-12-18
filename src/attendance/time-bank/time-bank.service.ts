// src/attendance/time-bank/time-bank.service.ts
// Aba 8.10 — Banco de horas: livro de movimentos IMUTÁVEL (o saldo é a soma), pedidos de
// compensação, ajustes manuais auditados, expiração FIFO e transição de ano.
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AttLedgerSource, AttLedgerType, AttTimeBankLedger, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, pageParams } from '../core/ta-access';
import { Ymd, addDays, dateToYmd, isYmd, ymdToDate } from '../core/ta-time.util';
import {
  AdjustBalanceDto,
  CompensationQueryDto,
  CreateCompensationDto,
  DecideCompensationDto,
  LedgerQueryDto,
  YearTransitionDto,
} from './time-bank.dto';

export interface PostParams {
  tenantId: string;
  userId: number;
  date: Ymd;
  type: AttLedgerType;
  /** Valor ASSINADO: crédito > 0, débito/expiração < 0. */
  minutes: number;
  source: AttLedgerSource;
  refType?: string;
  refId?: string;
  approvedById?: number | null;
  note?: string | null;
  createdById?: number | null;
  expiresAt?: Ymd | null;
  /** Permite ultrapassar o saldo mínimo (ajuste de RH, expiração). */
  force?: boolean;
}

@Injectable()
export class TimeBankService {
  private readonly logger = new Logger(TimeBankService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
  ) {}

  // ─── Lançamentos (o livro nunca se edita nem apaga) ──────────────────────────

  /** Regista um movimento, aplicando as regras de saldo mínimo/máximo da configuração. */
  async post(p: PostParams): Promise<AttTimeBankLedger> {
    const settings = await this.ctx.settings(p.tenantId);
    if (!settings.timeBankEnabled)
      throw new ConflictException('O banco de horas não está activo na empresa.');
    if (!Number.isInteger(p.minutes) || p.minutes === 0)
      throw new BadRequestException('Minutos inválidos.');
    const balance = await this.balanceOf(p.tenantId, p.userId);
    const after = balance + p.minutes;
    if (p.minutes < 0 && !p.force) {
      const floor = settings.timeBankAllowNegative ? settings.timeBankMinBalanceMin : 0;
      if (after < floor) {
        throw new ConflictException(
          settings.timeBankAllowNegative
            ? 'O saldo ficaria abaixo do mínimo permitido pela empresa.'
            : 'Saldo insuficiente no banco de horas.',
        );
      }
    }
    let expires = p.expiresAt ?? null;
    if (!expires && p.type === 'CREDIT' && settings.timeBankExpiryDays > 0) {
      expires = addDays(p.date, settings.timeBankExpiryDays);
    }
    return this.prisma.attTimeBankLedger.create({
      data: {
        tenantId: p.tenantId,
        userId: p.userId,
        date: ymdToDate(p.date),
        type: p.type,
        minutes: p.minutes,
        source: p.source,
        refType: p.refType,
        refId: p.refId,
        approvedById: p.approvedById ?? null,
        note: p.note ?? null,
        expiresAt: expires ? ymdToDate(expires) : null,
        createdById: p.createdById ?? null,
      },
    });
  }

  async balanceOf(tenantId: string, userId: number, upTo?: Ymd): Promise<number> {
    const r = await this.prisma.attTimeBankLedger.aggregate({
      where: { tenantId, userId, ...(upTo ? { date: { lte: ymdToDate(upTo) } } : {}) },
      _sum: { minutes: true },
    });
    return r._sum.minutes ?? 0;
  }

  // ─── Consultas ──────────────────────────────────────────────────────────────

  async summary(user: CurrentUserData, userId?: number) {
    const settings = await this.ctx.settings();
    const target = userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, target);
    const today = this.ctx.today(settings);
    const [balance, expiring, pendingComp] = await Promise.all([
      this.balanceOf(settings.tenantId, target),
      this.expiringFor(settings, target, today),
      this.prisma.attTimeBankCompensation.count({
        where: { tenantId: settings.tenantId, userId: target, status: 'PENDING' },
      }),
    ]);
    return {
      userId: target,
      balanceMinutes: balance,
      minBalanceMinutes: settings.timeBankMinBalanceMin,
      maxBalanceMinutes: settings.timeBankMaxBalanceMin,
      allowNegative: settings.timeBankAllowNegative,
      expiringMinutes: expiring.minutes,
      expiringBefore: expiring.before,
      pendingCompensations: pendingComp,
      enabled: settings.timeBankEnabled,
    };
  }

  /** Extracto de movimentos com saldo acumulado. */
  async ledger(user: CurrentUserData, q: LedgerQueryDto) {
    const settings = await this.ctx.settings();
    const target = q.userId ?? user.id;
    await this.ctx.assertCanAccessUser(user, target);
    const to = (q.to ?? this.ctx.today(settings)).slice(0, 10);
    const from = (q.from ?? addDays(to, -365)).slice(0, 10);
    if (!isYmd(from) || !isYmd(to)) throw new BadRequestException('Datas inválidas.');
    const opening = await this.prisma.attTimeBankLedger.aggregate({
      where: { tenantId: settings.tenantId, userId: target, date: { lt: ymdToDate(from) } },
      _sum: { minutes: true },
    });
    const rows = await this.prisma.attTimeBankLedger.findMany({
      where: {
        tenantId: settings.tenantId,
        userId: target,
        date: { gte: ymdToDate(from), lte: ymdToDate(to) },
      },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
      take: 2000,
    });
    let running = opening._sum.minutes ?? 0;
    const entries = rows.map(r => {
      running += r.minutes;
      return {
        ...r,
        date: dateToYmd(r.date),
        expiresAt: r.expiresAt ? dateToYmd(r.expiresAt) : null,
        balanceAfter: running,
      };
    });
    return {
      from,
      to,
      openingBalance: opening._sum.minutes ?? 0,
      closingBalance: running,
      entries,
    };
  }

  /** KPIs da empresa/equipa: saldo total, saldos elevados/negativos, horas a expirar. */
  async kpis(user: CurrentUserData) {
    const settings = await this.ctx.settings();
    const ids = await this.ctx.visibleUserIds(user);
    const grouped = await this.prisma.attTimeBankLedger.groupBy({
      by: ['userId'],
      where: { tenantId: settings.tenantId, ...(ids ? { userId: { in: ids } } : {}) },
      _sum: { minutes: true },
    });
    const today = this.ctx.today(settings);
    const soonLimit = addDays(today, settings.alertTimeBankExpiryDays);
    const expiringRows = await this.prisma.attTimeBankLedger.findMany({
      where: {
        tenantId: settings.tenantId,
        ...(ids ? { userId: { in: ids } } : {}),
        type: 'CREDIT',
        expiresAt: { gte: ymdToDate(today), lte: ymdToDate(soonLimit) },
      },
      select: { userId: true, minutes: true },
    });
    const sum = grouped.reduce((a, g) => a + (g._sum.minutes ?? 0), 0);
    return {
      totalMinutes: sum,
      collaborators: grouped.length,
      aboveMax: grouped.filter(g => (g._sum.minutes ?? 0) > settings.timeBankMaxBalanceMin).length,
      negative: grouped.filter(g => (g._sum.minutes ?? 0) < 0).length,
      expiringSoonMinutes: expiringRows.reduce((a, r) => a + r.minutes, 0),
      expiringWindowDays: settings.alertTimeBankExpiryDays,
    };
  }

  /** Colaboradores com saldo (lista da equipa), ordenados por saldo. */
  async balances(user: CurrentUserData, page?: number, limit?: number) {
    const settings = await this.ctx.settings();
    const users = await this.ctx.activeUsersInScope(user);
    const grouped = await this.prisma.attTimeBankLedger.groupBy({
      by: ['userId'],
      where: { tenantId: settings.tenantId, userId: { in: users.map(u => u.id) } },
      _sum: { minutes: true },
    });
    const by = new Map(grouped.map(g => [g.userId, g._sum.minutes ?? 0]));
    const all = users
      .map(u => ({
        userId: u.id,
        fullName: u.fullName,
        departmentId: u.departmentId,
        balanceMinutes: by.get(u.id) ?? 0,
      }))
      .sort((a, b) => b.balanceMinutes - a.balanceMinutes);
    const p = pageParams(page, limit ?? 50);
    return buildPaginatedResponse(all.slice(p.skip, p.skip + p.take), all.length, p.page, p.limit);
  }

  // ─── Ajuste manual (RH) ─────────────────────────────────────────────────────

  async adjust(user: CurrentUserData, dto: AdjustBalanceDto) {
    if (!isTaAdmin(user)) throw new ForbiddenException('Só o RH pode ajustar o saldo.');
    if (!dto.reason.trim()) throw new BadRequestException('O motivo é obrigatório.');
    const settings = await this.ctx.settings();
    await this.ctx.userOrThrow(dto.userId);
    await this.ctx.assertPeriodOpen(settings.tenantId, dto.userId, this.ctx.today(settings));
    const row = await this.post({
      tenantId: settings.tenantId,
      userId: dto.userId,
      date: this.ctx.today(settings),
      type: 'ADJUSTMENT',
      minutes: dto.minutes,
      source: 'MANUAL',
      approvedById: user.id,
      createdById: user.id,
      note: dto.reason,
      force: true,
    });
    await this.audit.log(user.id, 'ADJUST_BALANCE', TA_AUDIT.timeBank, row.id, {
      userId: dto.userId,
      minutes: dto.minutes,
      reason: dto.reason,
    });
    await this.notify.notify(
      [dto.userId],
      'Ajuste ao banco de horas',
      `O RH ajustou o seu saldo em ${dto.minutes > 0 ? '+' : ''}${(dto.minutes / 60).toFixed(1)} h. Motivo: ${dto.reason}`,
      { ledgerId: row.id },
    );
    return row;
  }

  // ─── Compensações (folga / saída antecipada) ────────────────────────────────

  async createCompensation(user: CurrentUserData, dto: CreateCompensationDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    if (!settings.timeBankEnabled)
      throw new ConflictException('O banco de horas não está activo na empresa.');
    const date = dto.date.slice(0, 10);
    if (!isYmd(date)) throw new BadRequestException('Data inválida.');
    if (date < this.ctx.today(settings))
      throw new BadRequestException('A compensação tem de ser para hoje ou para o futuro.');
    const balance = await this.balanceOf(settings.tenantId, user.id);
    const floor = settings.timeBankAllowNegative ? settings.timeBankMinBalanceMin : 0;
    if (balance - dto.minutes < floor) {
      throw new ConflictException('O seu saldo não chega para esta compensação.');
    }
    const row = await this.prisma.attTimeBankCompensation.create({
      data: {
        tenantId: settings.tenantId,
        userId: user.id,
        date: ymdToDate(date),
        minutes: dto.minutes,
        startTime: dto.startTime,
        endTime: dto.endTime,
        reason: dto.reason,
      },
    });
    await this.audit.log(user.id, 'REQUEST_COMPENSATION', TA_AUDIT.compensation, row.id, {
      date,
      minutes: dto.minutes,
    });
    const managers = await this.notify.managersOf(user.id);
    await this.notify.notify(
      managers.length ? managers : await this.notify.hrUserIds(),
      'Pedido de compensação de horas',
      `Um colaborador pediu ${(dto.minutes / 60).toFixed(1)} h de compensação para ${date}.`,
      { compensationId: row.id },
    );
    return row;
  }

  async listCompensations(user: CurrentUserData, q: CompensationQueryDto) {
    const settings = await this.ctx.settings();
    const ids = await this.ctx.visibleUserIds(user);
    const p = pageParams(q.page, q.limit);
    const where: Prisma.AttTimeBankCompensationWhereInput = {
      tenantId: settings.tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      ...(q.status ? { status: q.status } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.attTimeBankCompensation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: p.skip,
        take: p.take,
      }),
      this.prisma.attTimeBankCompensation.count({ where }),
    ]);
    const users = await this.ctx.usersByIds(rows.map(r => r.userId));
    return buildPaginatedResponse(
      rows.map(r => ({
        ...r,
        date: dateToYmd(r.date),
        userName: users.get(r.userId)?.fullName ?? `#${r.userId}`,
      })),
      total,
      p.page,
      p.limit,
    );
  }

  /** Aprovar debita o saldo e fica visível no calendário (8.9) e no apuramento (8.2). */
  async decideCompensation(user: CurrentUserData, id: string, dto: DecideCompensationDto) {
    assertCanWrite(user);
    const settings = await this.ctx.settings();
    const c = await this.prisma.attTimeBankCompensation.findFirst({
      where: { id, tenantId: settings.tenantId },
    });
    if (!c) throw new NotFoundException('Pedido não encontrado.');
    if (c.status !== 'PENDING') throw new ConflictException('Este pedido já foi decidido.');
    if (c.userId === user.id)
      throw new ForbiddenException('Não pode decidir o seu próprio pedido.');
    await this.ctx.assertCanManageUser(user, c.userId);
    let ledgerId: string | null = null;
    if (dto.approve) {
      await this.ctx.assertPeriodOpen(settings.tenantId, c.userId, dateToYmd(c.date));
      const entry = await this.post({
        tenantId: settings.tenantId,
        userId: c.userId,
        date: dateToYmd(c.date),
        type: 'DEBIT',
        minutes: -c.minutes,
        source: 'COMPENSATION_LEAVE',
        refType: 'AttTimeBankCompensation',
        refId: c.id,
        approvedById: user.id,
        createdById: user.id,
        note: c.reason,
      });
      ledgerId = entry.id;
    }
    const row = await this.prisma.attTimeBankCompensation.update({
      where: { id },
      data: {
        status: dto.approve ? 'APPROVED' : 'REJECTED',
        reviewedById: user.id,
        reviewedAt: new Date(),
        reviewNote: dto.note,
        ledgerId,
      },
    });
    await this.audit.log(
      user.id,
      dto.approve ? 'APPROVE_COMPENSATION' : 'REJECT_COMPENSATION',
      TA_AUDIT.compensation,
      id,
      {
        userId: c.userId,
        minutes: c.minutes,
        ledgerId,
        note: dto.note ?? null,
      },
    );
    await this.notify.notify(
      [c.userId],
      dto.approve ? 'Compensação aprovada' : 'Compensação rejeitada',
      dto.note ?? `O seu pedido de compensação de ${dateToYmd(c.date)} foi decidido.`,
      { compensationId: id },
    );
    return row;
  }

  async cancelCompensation(user: CurrentUserData, id: string) {
    const tenantId = await this.ctx.tenantId();
    const c = await this.prisma.attTimeBankCompensation.findFirst({ where: { id, tenantId } });
    if (!c) throw new NotFoundException('Pedido não encontrado.');
    if (c.userId !== user.id) throw new ForbiddenException('Só quem pediu pode cancelar.');
    if (c.status !== 'PENDING') throw new ConflictException('O pedido já foi decidido.');
    const row = await this.prisma.attTimeBankCompensation.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    await this.audit.log(user.id, 'CANCEL_COMPENSATION', TA_AUDIT.compensation, id, {});
    return row;
  }

  // ─── Expiração e transição de ano ───────────────────────────────────────────

  /**
   * Horas de crédito já vencidas e ainda por consumir (FIFO: débitos e expirações gastam primeiro
   * os créditos mais antigos).
   */
  async expiredUnconsumed(tenantId: string, userId: number, today: Ymd): Promise<number> {
    const rows = await this.prisma.attTimeBankLedger.findMany({
      where: { tenantId, userId },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    let consumed = rows.filter(r => r.minutes < 0).reduce((a, r) => a - r.minutes, 0);
    let expired = 0;
    for (const r of rows.filter(r => r.minutes > 0)) {
      const take = Math.min(consumed, r.minutes);
      consumed -= take;
      const left = r.minutes - take;
      if (left > 0 && r.expiresAt && dateToYmd(r.expiresAt) < today) expired += left;
    }
    return expired;
  }

  private async expiringFor(
    settings: TaSettings,
    userId: number,
    today: Ymd,
  ): Promise<{ minutes: number; before: Ymd | null }> {
    const limit = addDays(today, settings.alertTimeBankExpiryDays);
    const rows = await this.prisma.attTimeBankLedger.findMany({
      where: {
        tenantId: settings.tenantId,
        userId,
        type: 'CREDIT',
        expiresAt: { gte: ymdToDate(today), lte: ymdToDate(limit) },
      },
      orderBy: { expiresAt: 'asc' },
    });
    return {
      minutes: rows.reduce((a, r) => a + r.minutes, 0),
      before: rows[0]?.expiresAt ? dateToYmd(rows[0].expiresAt) : null,
    };
  }

  /** Expira, por colaborador, as horas vencidas (perda ou conversão em pagamento, conforme a política). */
  @Cron('30 3 * * *')
  async expireOverdue(): Promise<{ users: number; minutes: number }> {
    const settings = await this.ctx.settings();
    if (!settings.timeBankEnabled || settings.timeBankExpiryDays <= 0)
      return { users: 0, minutes: 0 };
    const today = this.ctx.today(settings);
    const candidates = await this.prisma.attTimeBankLedger.findMany({
      where: { tenantId: settings.tenantId, type: 'CREDIT', expiresAt: { lt: ymdToDate(today) } },
      distinct: ['userId'],
      select: { userId: true },
    });
    let users = 0;
    let total = 0;
    for (const { userId } of candidates) {
      try {
        const left = await this.expiredUnconsumed(settings.tenantId, userId, today);
        if (left <= 0) continue;
        await this.post({
          tenantId: settings.tenantId,
          userId,
          date: today,
          type: 'EXPIRATION',
          minutes: -left,
          source: 'EXPIRY',
          note:
            settings.timeBankExpiryPolicy === 'PAY'
              ? 'Horas expiradas convertidas em pagamento'
              : 'Horas expiradas (perdidas)',
          force: true,
        });
        if (settings.timeBankExpiryPolicy === 'PAY')
          await this.convertToPayment(settings.tenantId, userId, today, left);
        users++;
        total += left;
      } catch (e) {
        this.logger.error(`Expiração do utilizador ${userId} falhou: ${(e as Error).message}`);
      }
    }
    if (users) this.logger.log(`Banco de horas: ${total} min expirados em ${users} colaboradores`);
    return { users, minutes: total };
  }

  /** Transição de ano: o saldo acima do máximo é expirado (perda/pagamento) e fica registado no extracto. */
  async yearTransition(user: CurrentUserData, dto: YearTransitionDto) {
    if (!isTaAdmin(user))
      throw new ForbiddenException('Só o RH pode fechar o ano do banco de horas.');
    const settings = await this.ctx.settings();
    const date = `${dto.year}-12-31`;
    const grouped = await this.prisma.attTimeBankLedger.groupBy({
      by: ['userId'],
      where: { tenantId: settings.tenantId, date: { lte: ymdToDate(date) } },
      _sum: { minutes: true },
    });
    let adjusted = 0;
    let minutes = 0;
    for (const g of grouped) {
      const excess = (g._sum.minutes ?? 0) - settings.timeBankMaxBalanceMin;
      if (excess <= 0) continue;
      await this.post({
        tenantId: settings.tenantId,
        userId: g.userId,
        date,
        type: 'EXPIRATION',
        minutes: -excess,
        source: 'YEAR_TRANSITION',
        approvedById: user.id,
        createdById: user.id,
        note: `Transição de ${dto.year}: excesso sobre o máximo permitido`,
        force: true,
      });
      if (settings.timeBankExpiryPolicy === 'PAY')
        await this.convertToPayment(settings.tenantId, g.userId, date, excess);
      adjusted++;
      minutes += excess;
    }
    await this.audit.log(user.id, 'YEAR_TRANSITION', TA_AUDIT.timeBank, String(dto.year), {
      year: dto.year,
      adjusted,
      minutes,
      policy: settings.timeBankExpiryPolicy,
    });
    return {
      year: dto.year,
      adjustedUsers: adjusted,
      minutes,
      policy: settings.timeBankExpiryPolicy,
    };
  }

  /** Horas expiradas a pagar: viram um pedido de horas extra já aprovado, que segue para a folha no fecho. */
  private async convertToPayment(
    tenantId: string,
    userId: number,
    date: Ymd,
    minutes: number,
  ): Promise<void> {
    await this.prisma.attOvertimeRequest.create({
      data: {
        tenantId,
        userId,
        date: ymdToDate(date),
        minutes,
        origin: 'DETECTED',
        dayType: 'WORKDAY',
        target: 'PAYMENT',
        reason: 'Conversão de horas expiradas do banco de horas',
        status: 'APPROVED',
        history: [
          {
            at: new Date().toISOString(),
            by: null,
            action: 'AUTO_CONVERT',
            comment: 'Política de expiração: pagamento',
          },
        ],
      },
    });
  }
}
