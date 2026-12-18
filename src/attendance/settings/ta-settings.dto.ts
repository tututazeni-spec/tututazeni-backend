// src/attendance/settings/ta-settings.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AttEntrySource, AttHolidayKind } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class UpdateTaSettingsDto {
  @ApiPropertyOptional({ example: 'Africa/Luanda' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  // ── Regras legais (a validar contra a Lei Geral do Trabalho em vigor) ──
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(60) @Max(1440) dailyNormalMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(60) @Max(10080) weeklyNormalMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(1440) minRestBetweenShiftsMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(31) maxConsecutiveDays?: number;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) nightStart?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) nightEnd?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(500) nightPremiumPct?: number;
  @ApiPropertyOptional({
    description: 'Majorações por tipo de dia: {WORKDAY,REST_DAY,HOLIDAY,NIGHT}.',
  })
  @IsOptional()
  @IsObject()
  overtimeRates?: Record<string, number>;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) overtimeDailyLimitMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) overtimeWeeklyLimitMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) overtimeMonthlyLimitMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) overtimeAnnualLimitMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) overtimeHrThresholdMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) overtimeWarnPct?: number;
  @ApiPropertyOptional({ enum: ['BLOCK', 'REINFORCED'] })
  @IsOptional()
  @IsIn(['BLOCK', 'REINFORCED'])
  overtimeOverLimitPolicy?: string;

  // ── Registo de ponto ──
  @ApiPropertyOptional({ enum: AttEntrySource, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(AttEntrySource, { each: true })
  enabledMethods?: AttEntrySource[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() geoEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() geoRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(3600) duplicateWindowSeconds?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(240) lateToleranceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(240) earlyLeaveToleranceMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(60) roundingMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requireConsent?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) retentionDays?: number;

  // ── Banco de horas ──
  @ApiPropertyOptional() @IsOptional() @IsBoolean() timeBankEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() timeBankMinBalanceMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() timeBankMaxBalanceMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() timeBankAllowNegative?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) timeBankExpiryDays?: number;
  @ApiPropertyOptional({ enum: ['PAY', 'LOSE'] })
  @IsOptional()
  @IsIn(['PAY', 'LOSE'])
  timeBankExpiryPolicy?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() timeBankFactors?: Record<string, number>;

  // ── Turnos / escalas ──
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) swapMinNoticeHours?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) publishMinNoticeHours?: number;

  // ── Alertas ──
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) alertLateCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(365) alertLateWindowDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) alertAbsenceConsecutive?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) alertTimeBankExpiryDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(23) alertUnusualStartHour?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(23) alertUnusualEndHour?: number;
}

export class HolidayDto {
  @ApiProperty({ example: '2027-11-11' }) @IsDateString() date!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({ enum: AttHolidayKind })
  @IsOptional()
  @IsEnum(AttHolidayKind)
  kind?: AttHolidayKind;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) location?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() recurring?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class UpdateHolidayDto extends PartialType(HolidayDto) {}

export class HolidayQueryDto {
  @ApiPropertyOptional({ example: 2027 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class JustificationTypeDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Z0-9_]{2,30}$/, { message: 'código inválido (A-Z, 0-9, _)' })
  code!: string;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({
    description: 'Falta/atraso justificado com impacto remuneratório? true = pago.',
  })
  @IsOptional()
  @IsBoolean()
  paid?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() requiresAttachment?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}
