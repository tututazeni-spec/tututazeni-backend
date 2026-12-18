// src/attendance/attendance-control/alerts.service.ts
// Aba 8.12 — Alertas de irregularidades. REGRA IMPORTANTE: os alertas SINALIZAM, NÃO SANCIONAM —
// nenhuma acção disciplinar ou desconto é aplicada aqui; exige decisão humana e fica registada.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AttAlertKind, AttAlertStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { TaNotifyService } from '../core/ta-notify.service';
import { TA_AUDIT } from '../core/ta.constants';
import { assertCanWrite, isTaAdmin, pageParams } from '../core/ta-access';
import { Ymd, addDays, dateToYmd, diffDays, ymdToDate, zonedParts } from '../core/ta-time.util';
import { validateShiftDays } from '../shifts/ta-shift.rules';
import { AlertQueryDto, ResolveAlertDto } from './attendance-control.dto';

interface NewAlert {
  userId: number | null;
  kind: AttAlertKind;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  date: Ymd;
  message: string;
  dedupKey: string;
  data?: Record<string, unknown>;
}

export const ALERT_KIND_LABEL: Readonly<Record<AttAlertKind, string>> = {
  RECURRENT_LATE: 'Atrasos recorrentes',
  CONSECUTIVE_ABSENCE: 'Faltas injustificadas consecutivas',
  MISSING_ENTRY: 'Marcação em falta ou incompleta',
  SUSPICIOUS_ENTRY: 'Marcação suspeita',
  OVERTIME_EXCESS: 'Excesso de horas extra',
  REST_VIOLATION: 'Violação do descanso mínimo',
  TIMEBANK_EXPIRING: 'Banco de horas a expirar',
  TIMEBANK_LIMIT: 'Banco de horas fora dos limites',
};

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
    private readonly notify: TaNotifyService,
  ) {}

  // ─── Detecção ───────────────────────────────────────────────────────────────

  @Cron('0 4 * * *')
  async scheduledScan(): Promise<void> {
    try {
      const r = await this.scan();
      this.logger.log(`Alertas de assiduidade: ${r.created} novos`);
    } catch (e) {
      this.logger.error(`Varrimento de alertas falhou: ${(e as Error).message}`);
    }
  }

  /** Varre os dados recentes e cria os alertas em falta (idempotente graças ao `dedupKey`). */
  async scan(): Promise<{ created: number; byKind: Record<string, number> }> {
    const settings = await this.ctx.settings();
    const today = this.ctx.today(settings);
    const found: NewAlert[] = [];
    found.push(
      ...(await this.lateAlerts(settings, today)),
      ...(await this.absenceAlerts(settings, today)),
      ...(await this.missingEntryAlerts(settings, today)),
      ...(await this.suspiciousAlerts(settings, today)),
      ...(await this.overtimeAlerts(settings, today)),
      ...(await this.restAlerts(settings, today)),
      ...(await this.timeBankAlerts(settings, today)),
    );
    const byKind: Record<string, number> = {};
    const created: Array<{ userId: number | null; kind: AttAlertKind; message: string }> = [];
    for (const a of found) {
      const exists = await this.prisma.attAlert.findUnique({
        where: { tenantId_dedupKey: { tenantId: settings.tenantId, dedupKey: a.dedupKey } },
        select: { id: true },
      });
      if (exists) continue;
      await this.prisma.attAlert.create({
        data: {
          tenantId: settings.tenantId,
          userId: a.userId,
          kind: a.kind,
          severity: a.severity,
          date: ymdToDate(a.date),
          message: a.message,
          dedupKey: a.dedupKey,
          data: (a.data ?? {}) as Prisma.InputJsonValue,
        },
      });
      byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;
      created.push(a);
    }
    await this.notifyNew(created);
    return { created: created.length, byKind };
  }

  private async lateAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const from = addDays(today, -s.alertLateWindowDays);
    const rows = await this.prisma.attDay.groupBy({
      by: ['userId'],
      where: {
        tenantId: s.tenantId,
        status: 'LATE',
        date: { gte: ymdToDate(from), lte: ymdToDate(today) },
      },
      _count: { _all: true },
    });
    return rows
      .filter(r => r._count._all >= s.alertLateCount)
      .map(r => ({
        userId: r.userId,
        kind: 'RECURRENT_LATE' as const,
        severity: 'WARNING' as const,
        date: today,
        message: `${r._count._all} atrasos nos últimos ${s.alertLateWindowDays} dias (limite configurado: ${s.alertLateCount}).`,
        dedupKey: `RL:${r.userId}:${today.slice(0, 7)}`,
        data: { count: r._count._all, windowDays: s.alertLateWindowDays },
      }));
  }

  private async absenceAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const from = addDays(today, -30);
    const rows = await this.prisma.attDay.findMany({
      where: {
        tenantId: s.tenantId,
        status: 'UNJUSTIFIED_ABSENCE',
        date: { gte: ymdToDate(from), lte: ymdToDate(today) },
      },
      select: { userId: true, date: true },
      orderBy: [{ userId: 'asc' }, { date: 'asc' }],
    });
    const byUser = new Map<number, Ymd[]>();
    for (const r of rows)
      byUser.set(r.userId, [...(byUser.get(r.userId) ?? []), dateToYmd(r.date)]);
    const out: NewAlert[] = [];
    for (const [userId, dates] of byUser) {
      // Considera «consecutivos» os dias de falta sem dia útil intermédio presente (fins-de-semana não quebram).
      let run = 1;
      for (let i = 1; i <= dates.length; i++) {
        const cont = i < dates.length && diffDays(dates[i - 1], dates[i]) <= 3;
        if (cont) run++;
        else {
          if (run >= s.alertAbsenceConsecutive) {
            out.push({
              userId,
              kind: 'CONSECUTIVE_ABSENCE',
              severity: run >= s.alertAbsenceConsecutive * 2 ? 'CRITICAL' : 'WARNING',
              date: dates[i - 1],
              message: `${run} faltas injustificadas seguidas até ${dates[i - 1]}.`,
              dedupKey: `CA:${userId}:${dates[i - 1]}`,
              data: { run },
            });
          }
          run = 1;
        }
      }
    }
    return out;
  }

  private async missingEntryAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const rows = await this.prisma.attDay.findMany({
      where: {
        tenantId: s.tenantId,
        status: 'INCOMPLETE',
        locked: false,
        date: { gte: ymdToDate(addDays(today, -14)), lt: ymdToDate(today) },
      },
      select: { userId: true, date: true },
    });
    return rows.map(r => ({
      userId: r.userId,
      kind: 'MISSING_ENTRY' as const,
      severity: 'WARNING' as const,
      date: dateToYmd(r.date),
      message: `Marcações incompletas em ${dateToYmd(r.date)} — falta corrigir o registo.`,
      dedupKey: `ME:${r.userId}:${dateToYmd(r.date)}`,
    }));
  }

  /** Fora do local, horário improvável, hora offline antiga e padrões repetidos (mesmo minuto exacto). */
  private async suspiciousAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const since = new Date(Date.now() - 3 * 86_400_000);
    const rows = await this.prisma.attTimeEntry.findMany({
      where: { tenantId: s.tenantId, suspicious: true, isVoid: false, occurredAt: { gte: since } },
      select: { id: true, userId: true, occurredAt: true, outsideLocation: true },
    });
    const out: NewAlert[] = rows.map(r => ({
      userId: r.userId,
      kind: 'SUSPICIOUS_ENTRY' as const,
      severity: 'INFO' as const,
      date: zonedParts(r.occurredAt, s.timezone).ymd,
      message: r.outsideLocation
        ? 'Marcação feita fora do local de trabalho permitido.'
        : 'Marcação a uma hora improvável.',
      dedupKey: `SE:${r.id}`,
      data: { entryId: r.id },
    }));
    const recent = await this.prisma.attTimeEntry.findMany({
      where: {
        tenantId: s.tenantId,
        type: 'CLOCK_IN',
        isVoid: false,
        source: { in: ['WEB', 'MOBILE', 'QR'] },
        occurredAt: { gte: new Date(Date.now() - 6 * 86_400_000) },
      },
      select: { userId: true, occurredAt: true },
    });
    const byUser = new Map<number, Map<number, number>>();
    for (const r of recent) {
      const mod = zonedParts(r.occurredAt, s.timezone).minuteOfDay;
      const m = byUser.get(r.userId) ?? new Map<number, number>();
      m.set(mod, (m.get(mod) ?? 0) + 1);
      byUser.set(r.userId, m);
    }
    for (const [userId, m] of byUser) {
      const worst = Math.max(...m.values());
      if (worst >= 4) {
        out.push({
          userId,
          kind: 'SUSPICIOUS_ENTRY',
          severity: 'INFO',
          date: today,
          message: `${worst} entradas no mesmo minuto exacto nos últimos dias (padrão repetido) — convém confirmar.`,
          dedupKey: `SP:${userId}:${today}`,
          data: { pattern: worst },
        });
      }
    }
    return out;
  }

  private async overtimeAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const out: NewAlert[] = [];
    const active: Array<'PENDING' | 'PENDING_HR' | 'APPROVED'> = [
      'PENDING',
      'PENDING_HR',
      'APPROVED',
    ];
    const scopes: Array<{ name: string; limit: number; from: Ymd; key: string }> = [
      {
        name: 'mensal',
        limit: s.overtimeMonthlyLimitMin,
        from: `${today.slice(0, 7)}-01`,
        key: today.slice(0, 7),
      },
      {
        name: 'anual',
        limit: s.overtimeAnnualLimitMin,
        from: `${today.slice(0, 4)}-01-01`,
        key: today.slice(0, 4),
      },
    ];
    for (const sc of scopes) {
      if (sc.limit <= 0) continue;
      const rows = await this.prisma.attOvertimeRequest.groupBy({
        by: ['userId'],
        where: {
          tenantId: s.tenantId,
          status: { in: active },
          date: { gte: ymdToDate(sc.from), lte: ymdToDate(today) },
        },
        _sum: { minutes: true },
      });
      for (const r of rows) {
        const used = r._sum.minutes ?? 0;
        if (used * 100 < sc.limit * s.overtimeWarnPct) continue;
        out.push({
          userId: r.userId,
          kind: 'OVERTIME_EXCESS',
          severity: used > sc.limit ? 'CRITICAL' : 'WARNING',
          date: today,
          message: `Horas extra ${sc.name}: ${(used / 60).toFixed(1)} h de ${(sc.limit / 60).toFixed(1)} h permitidas.`,
          dedupKey: `OT:${r.userId}:${sc.name}:${sc.key}:${used > sc.limit ? 'X' : 'N'}`,
          data: { used, limit: sc.limit },
        });
      }
    }
    return out;
  }

  private async restAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    const from = addDays(today, -7);
    const to = addDays(today, 14);
    const [assignments, templates] = await Promise.all([
      this.prisma.attShiftAssignment.findMany({
        where: {
          tenantId: s.tenantId,
          status: 'PUBLISHED',
          date: { gte: ymdToDate(from), lte: ymdToDate(to) },
        },
      }),
      this.prisma.attShiftTemplate.findMany({ where: { tenantId: s.tenantId } }),
    ]);
    const tplBy = new Map(templates.map(t => [t.id, t]));
    const byUser = new Map<number, typeof assignments>();
    for (const a of assignments) byUser.set(a.userId, [...(byUser.get(a.userId) ?? []), a]);
    const out: NewAlert[] = [];
    for (const [userId, list] of byUser) {
      const days = list.map(a => {
        const t = a.templateId ? tplBy.get(a.templateId) : undefined;
        return {
          date: dateToYmd(a.date),
          start: t && t.kind !== 'OFF' ? t.startTime : null,
          end: t && t.kind !== 'OFF' ? t.endTime : null,
          breakMinutes: t?.breakMinutes ?? 0,
          kind: t?.kind ?? null,
        };
      });
      const violations = validateShiftDays(days, {
        minRestMinutes: s.minRestBetweenShiftsMin,
        maxConsecutiveDays: s.maxConsecutiveDays,
        weeklyMaxMinutes: s.weeklyNormalMinutes,
      }).filter(v => v.rule === 'MIN_REST');
      for (const v of violations) {
        out.push({
          userId,
          kind: 'REST_VIOLATION',
          severity: 'WARNING',
          date: v.date,
          message: v.message,
          dedupKey: `RV:${userId}:${v.date}`,
        });
      }
    }
    return out;
  }

  private async timeBankAlerts(s: TaSettings, today: Ymd): Promise<NewAlert[]> {
    if (!s.timeBankEnabled) return [];
    const out: NewAlert[] = [];
    const soon = addDays(today, s.alertTimeBankExpiryDays);
    const expiring = await this.prisma.attTimeBankLedger.groupBy({
      by: ['userId'],
      where: {
        tenantId: s.tenantId,
        type: 'CREDIT',
        expiresAt: { gte: ymdToDate(today), lte: ymdToDate(soon) },
      },
      _sum: { minutes: true },
    });
    for (const r of expiring) {
      out.push({
        userId: r.userId,
        kind: 'TIMEBANK_EXPIRING',
        severity: 'WARNING',
        date: today,
        message: `${((r._sum.minutes ?? 0) / 60).toFixed(1)} h do banco de horas expiram nos próximos ${s.alertTimeBankExpiryDays} dias.`,
        dedupKey: `TE:${r.userId}:${today.slice(0, 7)}`,
        data: { minutes: r._sum.minutes },
      });
    }
    const balances = await this.prisma.attTimeBankLedger.groupBy({
      by: ['userId'],
      where: { tenantId: s.tenantId },
      _sum: { minutes: true },
    });
    for (const b of balances) {
      const bal = b._sum.minutes ?? 0;
      if (
        bal > s.timeBankMaxBalanceMin ||
        bal < (s.timeBankAllowNegative ? s.timeBankMinBalanceMin : 0)
      ) {
        out.push({
          userId: b.userId,
          kind: 'TIMEBANK_LIMIT',
          severity: 'WARNING',
          date: today,
          message:
            bal > s.timeBankMaxBalanceMin
              ? `Saldo de ${(bal / 60).toFixed(1)} h acima do máximo permitido.`
              : `Saldo de ${(bal / 60).toFixed(1)} h abaixo do mínimo permitido.`,
          dedupKey: `TL:${b.userId}:${today.slice(0, 7)}`,
          data: { balance: bal },
        });
      }
    }
    return out;
  }

  /** Notifica o gestor/RH (um aviso agregado por destinatário) — nunca o colaborador com acusações. */
  private async notifyNew(
    created: Array<{ userId: number | null; kind: AttAlertKind }>,
  ): Promise<void> {
    if (created.length === 0) return;
    const perManager = new Map<number, number>();
    for (const a of created) {
      if (!a.userId) continue;
      const mgr = await this.notify.managersOf(a.userId);
      for (const m of mgr) perManager.set(m, (perManager.get(m) ?? 0) + 1);
    }
    for (const [managerId, n] of perManager) {
      await this.notify.notify(
        [managerId],
        'Alertas de assiduidade',
        `Há ${n} alerta(s) novo(s) na sua equipa. São sinalizações para análise — nenhuma sanção é aplicada automaticamente.`,
        { alerts: n },
      );
    }
    await this.notify.notify(
      await this.notify.hrUserIds(),
      'Alertas de assiduidade',
      `Foram sinalizadas ${created.length} irregularidade(s) para análise. Nenhuma sanção é aplicada automaticamente.`,
      { alerts: created.length },
    );
  }

  // ─── Gestão dos alertas ─────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: AlertQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const ids = await this.ctx.visibleUserIds(user);
    const p = pageParams(q.page, q.limit);
    const where: Prisma.AttAlertWhereInput = {
      tenantId,
      ...(ids ? { userId: { in: ids } } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
    };
    const [rows, total, counts] = await Promise.all([
      this.prisma.attAlert.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }],
        skip: p.skip,
        take: p.take,
      }),
      this.prisma.attAlert.count({ where }),
      this.prisma.attAlert.groupBy({
        by: ['status'],
        where: { ...where, status: undefined },
        _count: { _all: true },
      }),
    ]);
    const users = await this.ctx.usersByIds(
      rows.map(r => r.userId).filter((v): v is number => !!v),
    );
    const data = rows.map(r => ({
      ...r,
      date: dateToYmd(r.date),
      kindLabel: ALERT_KIND_LABEL[r.kind],
      userName: r.userId ? (users.get(r.userId)?.fullName ?? `#${r.userId}`) : null,
    }));
    return {
      ...buildPaginatedResponse(data, total, p.page, p.limit),
      counts: Object.fromEntries(counts.map(c => [c.status, c._count._all])),
    };
  }

  /** Mudança de estado com decisão humana: Em análise · Resolvido · Ignorado (motivo obrigatório). */
  async setStatus(user: CurrentUserData, id: string, dto: ResolveAlertDto) {
    assertCanWrite(user);
    const tenantId = await this.ctx.tenantId();
    const a = await this.prisma.attAlert.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Alerta não encontrado.');
    if (a.userId) await this.ctx.assertCanManageUser(user, a.userId);
    else if (!isTaAdmin(user)) throw new ConflictException('Só o RH pode tratar este alerta.');
    const next = dto.status as AttAlertStatus;
    if (next === 'IGNORED' && !dto.note?.trim())
      throw new BadRequestException('Indique o motivo para ignorar o alerta.');
    if (next === 'RESOLVED' && !dto.note?.trim())
      throw new BadRequestException('Indique como o alerta foi resolvido.');
    const row = await this.prisma.attAlert.update({
      where: { id },
      data: {
        status: next,
        resolutionNote: dto.note,
        ...(next === 'RESOLVED' || next === 'IGNORED'
          ? { resolvedById: user.id, resolvedAt: new Date() }
          : {}),
      },
    });
    await this.audit.log(user.id, `ALERT_${next}`, TA_AUDIT.alert, id, {
      kind: a.kind,
      userId: a.userId,
      note: dto.note ?? null,
    });
    return row;
  }
}
