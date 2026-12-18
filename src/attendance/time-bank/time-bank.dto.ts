// src/attendance/time-bank/time-bank.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AttRequestStatus } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class LedgerQueryDto {
  @ApiPropertyOptional({ description: 'Colaborador (por omissão, o próprio).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-12-31' }) @IsOptional() @IsDateString() to?: string;
}

export class AdjustBalanceDto {
  @ApiProperty() @IsInt() userId!: number;
  @ApiProperty({ description: 'Minutos assinados: positivo credita, negativo debita.' })
  @IsInt()
  @Min(-100_000)
  @Max(100_000)
  minutes!: number;
  @ApiProperty({ description: 'Motivo obrigatório (auditado).' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class CreateCompensationDto {
  @ApiProperty({ example: '2027-02-10' }) @IsDateString() date!: string;
  @ApiProperty({ description: 'Duração a compensar (min).' })
  @IsInt()
  @Min(15)
  @Max(1440)
  minutes!: number;
  @ApiPropertyOptional({ example: '15:00' }) @IsOptional() @Matches(HHMM) startTime?: string;
  @ApiPropertyOptional({ example: '17:00' }) @IsOptional() @Matches(HHMM) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class DecideCompensationDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CompensationQueryDto {
  @ApiPropertyOptional({ enum: AttRequestStatus })
  @IsOptional()
  @IsEnum(AttRequestStatus)
  status?: AttRequestStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class YearTransitionDto {
  @ApiProperty({ example: 2027 }) @IsInt() @Min(2000) @Max(2100) year!: number;
}
