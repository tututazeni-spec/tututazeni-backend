// src/attendance/settings/ta-settings.service.ts
// Definições por tenant (regras legais e políticas), feriados e tipos de justificação.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AttHoliday, AttJustificationType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { TaAuditService } from '../core/ta-audit.service';
import { TaContextService, TaSettings } from '../core/ta-context.service';
import { DEFAULT_JUSTIFICATION_TYPES, TA_AUDIT } from '../core/ta.constants';
import { dateToYmd, ymdToDate } from '../core/ta-time.util';
import {
  HolidayDto,
  HolidayQueryDto,
  JustificationTypeDto,
  UpdateHolidayDto,
  UpdateTaSettingsDto,
} from './ta-settings.dto';

function assertTimezone(tz: string): void {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    throw new BadRequestException('Fuso horário inválido (ex.: Africa/Luanda).');
  }
}

function assertRates(map: Record<string, number> | undefined, label: string): void {
  if (!map) return;
  for (const [k, v] of Object.entries(map)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10) {
      throw new BadRequestException(`${label}: valor inválido para «${k}».`);
    }
  }
}

@Injectable()
export class TaSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: TaContextService,
    private readonly audit: TaAuditService,
  ) {}

  get(): Promise<TaSettings> {
    return this.ctx.settings();
  }

  async update(userId: number, dto: UpdateTaSettingsDto): Promise<TaSettings> {
    const tenantId = await this.ctx.tenantId();
    if (dto.timezone) assertTimezone(dto.timezone);
    assertRates(dto.overtimeRates, 'Majorações');
    assertRates(dto.timeBankFactors, 'Factores do banco de horas');
    const before = await this.ctx.settings(tenantId);
    if (
      (dto.timeBankMinBalanceMin ?? before.timeBankMinBalanceMin) >
      (dto.timeBankMaxBalanceMin ?? before.timeBankMaxBalanceMin)
    ) {
      throw new BadRequestException('O saldo mínimo do banco de horas excede o máximo.');
    }

    const { overtimeRates, timeBankFactors, nightPremiumPct, ...rest } = dto;
    const data: Prisma.AttSettingsUncheckedUpdateInput = { ...rest, updatedById: userId };
    if (overtimeRates) data.overtimeRates = overtimeRates;
    if (timeBankFactors) data.timeBankFactors = timeBankFactors;
    if (nightPremiumPct !== undefined) data.nightPremiumPct = nightPremiumPct;

    const row = await this.prisma.attSettings.update({ where: { tenantId }, data });
    const after = this.ctx.toSettings(row);
    await this.audit.log(userId, 'UPDATE', TA_AUDIT.settings, row.id, {
      changed: Object.keys(dto),
      before: pick(before, dto),
      after: pick(after, dto),
    });
    return after;
  }

  // ─── Feriados ───────────────────────────────────────────────────────────────

  async listHolidays(q: HolidayQueryDto): Promise<AttHoliday[]> {
    const tenantId = await this.ctx.tenantId();
    const where: Prisma.AttHolidayWhereInput = { tenantId };
    if (q.year) {
      where.OR = [
        { date: { gte: ymdToDate(`${q.year}-01-01`), lte: ymdToDate(`${q.year}-12-31`) } },
        { recurring: true },
      ];
    }
    return this.prisma.attHoliday.findMany({ where, orderBy: { date: 'asc' } });
  }

  async createHoliday(userId: number, dto: HolidayDto): Promise<AttHoliday> {
    const tenantId = await this.ctx.tenantId();
    const date = ymdToDate(dto.date.slice(0, 10));
    const dup = await this.prisma.attHoliday.findFirst({
      where: { tenantId, date, name: dto.name, location: dto.location ?? null },
    });
    if (dup) throw new ConflictException('Já existe um feriado igual nessa data.');
    const row = await this.prisma.attHoliday.create({
      data: {
        tenantId,
        date,
        name: dto.name,
        kind: dto.kind ?? 'NATIONAL',
        location: dto.location,
        recurring: dto.recurring ?? false,
        active: dto.active ?? true,
      },
    });
    await this.audit.log(userId, 'CREATE', TA_AUDIT.holiday, row.id, {
      date: dateToYmd(row.date),
      name: row.name,
      kind: row.kind,
    });
    return row;
  }

  async updateHoliday(userId: number, id: string, dto: UpdateHolidayDto): Promise<AttHoliday> {
    const tenantId = await this.ctx.tenantId();
    const current = await this.prisma.attHoliday.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Feriado não encontrado.');
    const row = await this.prisma.attHoliday.update({
      where: { id },
      data: {
        ...(dto.date ? { date: ymdToDate(dto.date.slice(0, 10)) } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.kind ? { kind: dto.kind } : {}),
        ...(dto.location !== undefined ? { location: dto.location } : {}),
        ...(dto.recurring !== undefined ? { recurring: dto.recurring } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
    await this.audit.log(userId, 'UPDATE', TA_AUDIT.holiday, id, { changed: Object.keys(dto) });
    return row;
  }

  async removeHoliday(userId: number, id: string): Promise<{ ok: true }> {
    const tenantId = await this.ctx.tenantId();
    const current = await this.prisma.attHoliday.findFirst({ where: { id, tenantId } });
    if (!current) throw new NotFoundException('Feriado não encontrado.');
    await this.prisma.attHoliday.delete({ where: { id } });
    await this.audit.log(userId, 'DELETE', TA_AUDIT.holiday, id, {
      date: dateToYmd(current.date),
      name: current.name,
    });
    return { ok: true };
  }

  // ─── Tipos de justificação ──────────────────────────────────────────────────

  async listJustificationTypes(): Promise<AttJustificationType[]> {
    const tenantId = await this.ctx.tenantId();
    const count = await this.prisma.attJustificationType.count({ where: { tenantId } });
    if (count === 0) {
      await this.prisma.attJustificationType.createMany({
        data: DEFAULT_JUSTIFICATION_TYPES.map(t => ({ ...t, tenantId })),
        skipDuplicates: true,
      });
    }
    return this.prisma.attJustificationType.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
  }

  async upsertJustificationType(
    userId: number,
    dto: JustificationTypeDto,
  ): Promise<AttJustificationType> {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.attJustificationType.upsert({
      where: { tenantId_code: { tenantId, code: dto.code } },
      update: {
        name: dto.name,
        ...(dto.paid !== undefined ? { paid: dto.paid } : {}),
        ...(dto.requiresAttachment !== undefined
          ? { requiresAttachment: dto.requiresAttachment }
          : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
      create: {
        tenantId,
        code: dto.code,
        name: dto.name,
        paid: dto.paid ?? true,
        requiresAttachment: dto.requiresAttachment ?? false,
        active: dto.active ?? true,
      },
    });
    await this.audit.log(userId, 'UPSERT', TA_AUDIT.justificationType, row.id, {
      code: row.code,
      paid: row.paid,
    });
    return row;
  }
}

function pick(obj: object, keysFrom: object): Record<string, unknown> {
  const src = obj as Record<string, unknown>;
  return Object.fromEntries(Object.keys(keysFrom).map(k => [k, src[k]]));
}
