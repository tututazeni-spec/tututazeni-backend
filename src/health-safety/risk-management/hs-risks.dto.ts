// src/health-safety/risk-management/hs-risks.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { HsActionStatus, HsControlHierarchy, HsRiskCategory, HsRiskLevel } from '@prisma/client';

export class MeasureInputDto {
  @ApiProperty({ enum: HsControlHierarchy })
  @IsEnum(HsControlHierarchy)
  hierarchy!: HsControlHierarchy;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  responsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueAt?: Date;

  @ApiPropertyOptional({ description: 'Custo (Decimal, string).' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cost?: string;
}

export class UpdateMeasureDto {
  @ApiPropertyOptional({ enum: HsActionStatus })
  @IsOptional()
  @IsEnum(HsActionStatus)
  status?: HsActionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  responsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueAt?: Date;
}

export class HazardInputDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;

  @ApiProperty({ enum: HsRiskCategory })
  @IsEnum(HsRiskCategory)
  category!: HsRiskCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  @Type(() => Number)
  exposedCount?: number;

  @ApiProperty({ description: 'Probabilidade inerente (1..escala).' })
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  inherentProb!: number;

  @ApiProperty({ description: 'Severidade inerente (1..escala).' })
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  inherentSev!: number;

  @ApiPropertyOptional({ description: 'Probabilidade residual (após controlo).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  residualProb?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  residualSev?: number;

  @ApiPropertyOptional({ type: [MeasureInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => MeasureInputDto)
  measures?: MeasureInputDto[];
}

export class UpdateHazardDto extends PartialType(HazardInputDto) {}

export class CreateRiskAssessmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  activity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({
    type: [Number],
    description: 'Cargos expostos (alimenta exames/EPI/formação).',
  })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  nextReviewAt?: Date;

  @ApiProperty({ type: [HazardInputDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => HazardInputDto)
  hazards!: HazardInputDto[];
}

export class UpdateRiskAssessmentDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  activity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  nextReviewAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ReviseRiskDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  nextReviewAt?: Date;
}

export class ImportHazardDto {
  @ApiProperty({ enum: ['FINDING', 'INCIDENT'] })
  @IsIn(['FINDING', 'INCIDENT'])
  source!: 'FINDING' | 'INCIDENT';

  @ApiProperty()
  @IsString()
  sourceId!: string;

  @ApiPropertyOptional({ description: 'Avaliação de destino; vazio cria uma nova.' })
  @IsOptional()
  @IsString()
  assessmentId?: string;

  @ApiProperty({ enum: HsRiskCategory })
  @IsEnum(HsRiskCategory)
  category!: HsRiskCategory;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  probability!: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(10)
  @Type(() => Number)
  severity!: number;
}

export class ListRisksQueryDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({ enum: HsRiskLevel })
  @IsOptional()
  @IsEnum(HsRiskLevel)
  level?: HsRiskLevel;

  @ApiPropertyOptional({ enum: HsRiskCategory })
  @IsOptional()
  @IsEnum(HsRiskCategory)
  category?: HsRiskCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'true = só avaliações com revisão vencida' })
  @IsOptional()
  @IsString()
  overdue?: string;
}
