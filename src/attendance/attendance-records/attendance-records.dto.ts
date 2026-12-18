// src/attendance/attendance-records/attendance-records.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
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
import { AttDayStatus, AttRequestStatus } from '@prisma/client';

export class DaysQueryDto {
  @ApiPropertyOptional({ example: '2027-01-04' }) @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-01-31' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() userId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional({ enum: AttDayStatus })
  @IsOptional()
  @IsEnum(AttDayStatus)
  status?: AttDayStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class RecalculateDto {
  @ApiProperty({ example: '2027-01-01' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() userId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
}

export class CreateJustificationDto {
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() date!: string;
  @ApiProperty({ enum: ['ABSENCE', 'LATE', 'EARLY_LEAVE'] })
  @IsIn(['ABSENCE', 'LATE', 'EARLY_LEAVE'])
  kind!: 'ABSENCE' | 'LATE' | 'EARLY_LEAVE';
  @ApiProperty({ description: 'Código do tipo de justificação (configurável).' })
  @IsString()
  typeCode!: string;
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
  @ApiPropertyOptional({
    description: 'Anexos (atestado, declaração) como URLs/data URLs do repositório.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsString({ each: true })
  attachments?: string[];
}

export class MassJustifyDto {
  @ApiProperty({ type: [Number] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  userIds!: number[];
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() date!: string;
  @ApiProperty() @IsString() typeCode!: string;
  @ApiProperty() @IsString() @MaxLength(1000) reason!: string;
}

export class ReviewJustificationDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class JustificationQueryDto {
  @ApiPropertyOptional({ enum: AttRequestStatus })
  @IsOptional()
  @IsEnum(AttRequestStatus)
  status?: AttRequestStatus;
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

export class ClosePeriodDto {
  @ApiProperty({ example: '2027-01-01' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional({
    description: 'Fechar mesmo com dias «Incompleto» (ficam assinalados no resumo).',
  })
  @IsOptional()
  @IsBoolean()
  acceptIncomplete?: boolean;
}

export class ReopenPeriodDto {
  @ApiProperty({ description: 'Motivo da reabertura (obrigatório).' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class DecideReopenDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ClosePreviewQueryDto {
  @ApiProperty({ example: '2027-01-01' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
}
