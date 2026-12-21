// src/attendance/schedules/schedules.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
  ValidateNested,
} from 'class-validator';
import { AttAssignmentScope, AttScheduleType } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class ScheduleDayDto {
  @ApiProperty({ description: '0 = domingo … 6 = sábado' })
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;
  @ApiProperty() @IsBoolean() isWorkday!: boolean;
  @ApiPropertyOptional({ example: '08:00' }) @IsOptional() @Matches(HHMM) startTime?: string;
  @ApiPropertyOptional({ example: '17:00' }) @IsOptional() @Matches(HHMM) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) breakStart?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) breakEnd?: string;
  @ApiPropertyOptional({
    description: 'Duração do intervalo em minutos (por omissão, de breakStart/breakEnd).',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(480)
  breakMinutes?: number;
  @ApiPropertyOptional({ description: 'Intervalo pago (conta como tempo de trabalho)?' })
  @IsOptional()
  @IsBoolean()
  breakPaid?: boolean;
  @ApiPropertyOptional({ description: 'Horário flexível: início da janela de entrada.' })
  @IsOptional()
  @Matches(HHMM)
  flexStartFrom?: string;
  @ApiPropertyOptional({ description: 'Horário flexível: fim da janela de entrada.' })
  @IsOptional()
  @Matches(HHMM)
  flexStartTo?: string;
}

export class CreateScheduleDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiProperty({ enum: AttScheduleType }) @IsEnum(AttScheduleType) type!: AttScheduleType;
  @ApiProperty({ example: '2027-01-01' }) @IsDateString() validFrom!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(240) toleranceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(60) roundingMinutes?: number;
  @ApiPropertyOptional({ enum: ['NONE', 'AUTO_DEDUCT'] })
  @IsOptional()
  @Matches(/^(NONE|AUTO_DEDUCT)$/)
  breakDeductionMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minDailyMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minWeeklyMinutes?: number;
  @ApiProperty({ type: [ScheduleDayDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ScheduleDayDto)
  days!: ScheduleDayDto[];
}

export class UpdateScheduleDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional({ enum: AttScheduleType })
  @IsOptional()
  @IsEnum(AttScheduleType)
  type?: AttScheduleType;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validFrom?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() validTo?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(240) toleranceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(60) roundingMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @Matches(/^(NONE|AUTO_DEDUCT)$/) breakDeductionMode?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minDailyMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) minWeeklyMinutes?: number;
  @ApiPropertyOptional({ type: [ScheduleDayDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ScheduleDayDto)
  days?: ScheduleDayDto[];
}

export class ScheduleQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional({ description: 'Incluir arquivados.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeArchived?: boolean;
}

export class AssignmentTargetDto {
  @ApiProperty({ enum: AttAssignmentScope }) @IsEnum(AttAssignmentScope) scope!: AttAssignmentScope;
  @ApiPropertyOptional({
    description: 'userId / departmentId / managerId / positionId / unitId conforme o âmbito.',
  })
  @IsOptional()
  @IsInt()
  scopeRefId?: number;
}

export class AssignScheduleDto {
  @ApiProperty() @IsString() scheduleId!: string;
  @ApiProperty({ type: [AssignmentTargetDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => AssignmentTargetDto)
  targets!: AssignmentTargetDto[];
  @ApiProperty({ example: '2027-01-01' }) @IsDateString() startDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endDate?: string;
  @ApiPropertyOptional({ description: 'Obrigatório nas excepções individuais.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class EndAssignmentDto {
  @ApiProperty({ example: '2027-03-31' }) @IsDateString() endDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AssignmentQueryDto {
  @ApiPropertyOptional({ enum: AttAssignmentScope })
  @IsOptional()
  @IsEnum(AttAssignmentScope)
  scope?: AttAssignmentScope;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() scopeRefId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() scheduleId?: string;
  @ApiPropertyOptional({ description: 'Só atribuições em vigor hoje.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  activeOnly?: boolean;
}

export class WeekPreviewQueryDto {
  @ApiPropertyOptional({ description: 'Colaborador (por omissão, o próprio).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;
  @ApiPropertyOptional({
    example: '2027-01-04',
    description: 'Primeiro dia da semana a mostrar (por omissão, hoje).',
  })
  @IsOptional()
  @IsDateString()
  from?: string;
  @ApiPropertyOptional({ description: 'Número de dias (1–35, por omissão 7).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(35)
  days?: number;
}

export class ConflictQueryDto {
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-12-31' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional({ description: 'Filtra por departamento' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;
}
