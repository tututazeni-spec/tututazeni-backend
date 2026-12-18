// src/attendance/attendance-control/attendance-control.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AttAlertKind, AttAlertStatus } from '@prisma/client';

export const REPORT_TYPES = [
  'ABSENTEEISM',
  'LATENESS',
  'OVERTIME',
  'TIMEBANK',
  'PAYROLL_CLOSE',
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export class AlertQueryDto {
  @ApiPropertyOptional({ enum: AttAlertStatus })
  @IsOptional()
  @IsEnum(AttAlertStatus)
  status?: AttAlertStatus;
  @ApiPropertyOptional({ enum: AttAlertKind })
  @IsOptional()
  @IsEnum(AttAlertKind)
  kind?: AttAlertKind;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() userId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class ResolveAlertDto {
  @ApiProperty({ enum: ['IN_REVIEW', 'RESOLVED', 'IGNORED'] })
  @IsIn(['IN_REVIEW', 'RESOLVED', 'IGNORED'])
  status!: 'IN_REVIEW' | 'RESOLVED' | 'IGNORED';
  @ApiPropertyOptional({ description: 'Obrigatório ao resolver ou ignorar.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ReportQueryDto {
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-01-31' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() userId?: number;
}

export class ReportTableQueryDto extends ReportQueryDto {
  @ApiProperty({ enum: REPORT_TYPES }) @IsIn(REPORT_TYPES as unknown as string[]) type!: ReportType;
  @ApiPropertyOptional({ description: 'Fecho de período (PAYROLL_CLOSE).' })
  @IsOptional()
  @IsString()
  closeId?: string;
}
