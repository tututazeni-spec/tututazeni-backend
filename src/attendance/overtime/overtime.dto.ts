// src/attendance/overtime/overtime.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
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
import { AttCompensationTarget, AttOvertimeOrigin, AttOvertimeStatus } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateOvertimeDto {
  @ApiPropertyOptional({
    description: 'Colaborador (por omissão, o próprio; a chefia pode pedir em nome da equipa).',
  })
  @IsOptional()
  @IsInt()
  userId?: number;
  @ApiProperty({ example: '2027-02-10' }) @IsDateString() date!: string;
  @ApiProperty({ example: '17:00' }) @Matches(HHMM) startTime!: string;
  @ApiProperty({ example: '19:30' }) @Matches(HHMM) endTime!: string;
  @ApiProperty() @IsString() @MaxLength(500) reason!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) project?: string;
  @ApiProperty({ enum: AttCompensationTarget, description: 'Pagamento ou banco de horas.' })
  @IsEnum(AttCompensationTarget)
  target!: AttCompensationTarget;
}

export class UpdateOvertimeDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() date?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) startTime?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) project?: string;
  @ApiPropertyOptional({ enum: AttCompensationTarget })
  @IsOptional()
  @IsEnum(AttCompensationTarget)
  target?: AttCompensationTarget;
}

export class OvertimeDecisionDto {
  @ApiProperty({ enum: ['APPROVE', 'REJECT', 'RETURN'] })
  @Matches(/^(APPROVE|REJECT|RETURN)$/)
  decision!: 'APPROVE' | 'REJECT' | 'RETURN';
  @ApiPropertyOptional({ description: 'Comentário (obrigatório ao rejeitar/devolver).' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
  @ApiPropertyOptional({
    description: 'Detectadas: destino de compensação a aplicar na aprovação.',
    enum: AttCompensationTarget,
  })
  @IsOptional()
  @IsEnum(AttCompensationTarget)
  target?: AttCompensationTarget;
}

export class OvertimeQueryDto {
  @ApiPropertyOptional({ enum: AttOvertimeStatus })
  @IsOptional()
  @IsEnum(AttOvertimeStatus)
  status?: AttOvertimeStatus;
  @ApiPropertyOptional({ enum: AttOvertimeOrigin })
  @IsOptional()
  @IsEnum(AttOvertimeOrigin)
  origin?: AttOvertimeOrigin;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() userId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional({ example: '2027-02-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-02-28' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ description: 'Só os que aguardam a minha decisão.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  awaitingMe?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class DetectOvertimeDto {
  @ApiProperty({ example: '2027-02-01' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-02-28' }) @IsDateString() to!: string;
}

export class OvertimeKpiQueryDto {
  @ApiPropertyOptional({ example: '2027-02-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-02-28' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
}
