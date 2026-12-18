// src/attendance/core/ta-context.service.ts
// Contexto partilhado por todos os serviços do módulo: tenant, definições (com valores por
// omissão), feriados, directório de utilizadores e verificação de âmbito/ownership por colaborador.
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttHoliday, AttSettings } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { DEFAULT_OVERTIME_RATES } from './ta.constants';
import { isTaAdmin, taScopeOf, taUserScopeWhere } from './ta-access';
import { Ymd, dateToYmd, eachDay, localDateOf, weekdayOf, ymdToDate } from './ta-time.util';

/** Definições devolvidas à API: JSON sempre preenchido e Decimal como número. */
export type TaSettings = Omit<
  AttSettings,
  'nightPremiumPct' | 'overtimeRates' | 'timeBankFactors'
> & {
  nightPremiumPct: number;
  overtimeRates: Record<string, number>;
  timeBankFactors: Record<string, number>;
};

export interface TaUserLite {
  id: number;
  fullName: string;
  departmentId: number | null;
  managerId: number | null;
  positionId: number | null;
  unitId: number | null;
  active: boolean;
}

const USER_LITE = {
  id: true,
  fullName: true,
  departmentId: true,
  managerId: true,
  positionId: true,
  unitId: true,
  active: true,
} as const;

@Injectable()
export class TaContextService {
  constructor(private readonly prisma: PrismaService) {}

  /** Id do tenant corrente — TODA query do módulo filtra por este valor. */
  tenantId(): Promise<string> {
    return resolveDefaultTenantId(this.prisma);
  }

  async settings(tenantId?: string): Promise<TaSettings> {
    const tid = tenantId ?? (await this.tenantId());
    const row = await this.prisma.attSettings.upsert({
      where: { tenantId: tid },
      update: {},
      create: { tenantId: tid },
    });
    return this.toSettings(row);
  }

  toSettings(row: AttSettings): TaSettings {
    const rates = (row.overtimeRates ?? {}) as Record<string, number>;
    const factors = (row.timeBankFactors ?? {}) as Record<string, number>;
    return {
      ...row,
      nightPremiumPct: Number(row.nightPremiumPct),
      overtimeRates: { ...DEFAULT_OVERTIME_RATES, ...rates },
      timeBankFactors: { WORKDAY: 1, REST_DAY: 1, HOLIDAY: 1, NIGHT: 1, ...factors },
    };
  }

  /** Dia civil de «hoje» no fuso do tenant. */
  today(settings: Pick<TaSettings, 'timezone'>): Ymd {
    return localDateOf(new Date(), settings.timezone);
  }

  /** Feriados/encerramentos activos no intervalo, indexados por dia (recorrentes por mês-dia). */
  async holidayMap(tenantId: string, from: Ymd, to: Ymd): Promise<Map<Ymd, AttHoliday>> {
    const rows = await this.prisma.attHoliday.findMany({
      where: {
        tenantId,
        active: true,
        OR: [{ date: { gte: ymdToDate(from), lte: ymdToDate(to) } }, { recurring: true }],
      },
    });
    const map = new Map<Ymd, AttHoliday>();
    const days = eachDay(from, to);
    for (const h of rows) {
      const hy = dateToYmd(h.date);
      if (!h.recurring) {
        map.set(hy, h);
        continue;
      }
      const md = hy.slice(5);
      for (const d of days) if (d.slice(5) === md) map.set(d, h);
    }
    return map;
  }

  /** Dia útil não feriado? (usado para classificar horas extra e folgas). */
  isRestWeekday(weekday: number, workdays: ReadonlySet<number>): boolean {
    return !workdays.has(weekday);
  }

  weekdayOf = weekdayOf;

  async usersByIds(ids: number[]): Promise<Map<number, TaUserLite>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: USER_LITE,
    });
    return new Map(rows.map(u => [u.id, u]));
  }

  async userOrThrow(id: number): Promise<TaUserLite> {
    const u = await this.prisma.user.findUnique({ where: { id }, select: USER_LITE });
    if (!u) throw new NotFoundException('Colaborador não encontrado.');
    return u;
  }

  /**
   * Ids que o utilizador pode ver: `null` = toda a organização (admin/RH/auditor);
   * lista = ele próprio + a sua equipa (chefia) ou só ele (colaborador).
   */
  async visibleUserIds(user: CurrentUserData): Promise<number[] | null> {
    if (isTaAdmin(user) || user.role?.name === 'AUDITOR') return null;
    const scope = taScopeOf(user);
    if (scope === 'SELF') return [user.id];
    const rows = await this.prisma.user.findMany({
      where: taUserScopeWhere(user),
      select: { id: true },
    });
    return rows.map(r => r.id);
  }

  /** Falha com 403 se o utilizador não pode ver/gerir o colaborador (regra 14: por método). */
  async assertCanAccessUser(user: CurrentUserData, targetUserId: number): Promise<void> {
    if (user.id === targetUserId) return;
    const ids = await this.visibleUserIds(user);
    if (ids === null || ids.includes(targetUserId)) return;
    throw new ForbiddenException('Sem acesso aos dados deste colaborador.');
  }

  /** O utilizador é o gestor directo (ou chefe do departamento) do colaborador, ou admin/RH. */
  async canManageUser(user: CurrentUserData, targetUserId: number): Promise<boolean> {
    if (isTaAdmin(user)) return true;
    if (user.id === targetUserId) return false;
    const ids = await this.visibleUserIds(user);
    return ids !== null && ids.includes(targetUserId) && taScopeOf(user) === 'TEAM';
  }

  async assertCanManageUser(user: CurrentUserData, targetUserId: number): Promise<void> {
    if (!(await this.canManageUser(user, targetUserId))) {
      throw new ForbiddenException(
        'Só o gestor da equipa ou o RH podem decidir sobre este colaborador.',
      );
    }
  }

  /** Impede alterações num dia pertencente a um período fechado (as correcções exigem reabertura auditada). */
  async assertPeriodOpen(tenantId: string, userId: number, ymd: Ymd): Promise<void> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true },
    });
    const closed = await this.prisma.attPeriodClose.findFirst({
      where: {
        tenantId,
        status: 'CLOSED',
        startDate: { lte: ymdToDate(ymd) },
        endDate: { gte: ymdToDate(ymd) },
        OR: [{ departmentId: null }, { departmentId: u?.departmentId ?? -1 }],
      },
    });
    if (closed) {
      throw new ConflictException(
        'Este dia pertence a um período fechado; peça a reabertura ao RH (com motivo).',
      );
    }
  }

  /** Utilizadores activos do âmbito (para apuramento em lote, escalas, relatórios). */
  async activeUsersInScope(
    user: CurrentUserData | null,
    filter: { departmentId?: number; userId?: number } = {},
  ): Promise<TaUserLite[]> {
    const ids = user ? await this.visibleUserIds(user) : null;
    return this.prisma.user.findMany({
      where: {
        active: true,
        ...(ids ? { id: { in: ids } } : {}),
        ...(filter.departmentId ? { departmentId: filter.departmentId } : {}),
        ...(filter.userId ? { id: filter.userId } : {}),
      },
      select: USER_LITE,
      orderBy: { fullName: 'asc' },
    });
  }
}
