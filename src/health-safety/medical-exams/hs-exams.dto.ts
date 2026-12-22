// src/health-safety/medical-exams/hs-exams.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HsExamKind, HsExamStatus, HsFitnessResult, HsRiskCategory } from '@prisma/client';

export class CreateExamTypeDto {
  @ApiProperty({ example: 'AUDIOMETRIA' })
  @IsString()
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'O código usa letras maiúsculas, números e _.' })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ enum: HsExamKind })
  @IsEnum(HsExamKind)
  kind!: HsExamKind;

  @ApiPropertyOptional({ description: 'Periodicidade em meses (configurável; vazio = única).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  periodicityMonths?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional({ enum: HsRiskCategory, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(HsRiskCategory, { each: true })
  riskCategories?: HsRiskCategory[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateExamTypeDto extends PartialType(CreateExamTypeDto) {}

export class CreateScheduleDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty()
  @IsString()
  examTypeId!: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  scheduledAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerId?: string;
}

export class RescheduleDto {
  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  scheduledAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;
}

export class BulkRescheduleDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  departmentId!: number;

  @ApiProperty({ description: 'Novo dia (a hora de cada exame mantém-se).' })
  @Type(() => Date)
  @IsDate()
  newDate!: Date;

  @ApiPropertyOptional({ description: 'Só os exames a partir desta data.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;
}

export class CompleteExamDto {
  @ApiProperty({ enum: HsFitnessResult })
  @IsEnum(HsFitnessResult)
  fitness!: HsFitnessResult;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  validUntil?: Date;

  @ApiPropertyOptional({ description: 'Restrições funcionais genéricas (sem diagnóstico).' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  genericRestrictions?: string;

  @ApiPropertyOptional({ description: 'Resumo clínico (cifrado, só o médico lê).' })
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  clinicalSummary?: string;

  @ApiPropertyOptional({
    description: 'Anexo clínico carregado em /uploads (HS_CLINICAL_ATTACHMENT).',
  })
  @IsOptional()
  @IsString()
  fileId?: string;
}

export class ListSchedulesQueryDto {
  @ApiPropertyOptional({ enum: HsExamStatus })
  @IsOptional()
  @IsEnum(HsExamStatus)
  status?: HsExamStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional({ description: 'true = só os vencidos/em atraso' })
  @IsOptional()
  @IsString()
  overdue?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number;
}
