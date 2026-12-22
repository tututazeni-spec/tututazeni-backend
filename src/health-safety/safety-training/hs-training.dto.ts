// src/health-safety/safety-training/hs-training.dto.ts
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
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HsRiskCategory } from '@prisma/client';

export const TRAINING_STATUSES = ['VALID', 'EXPIRING', 'EXPIRED', 'NEVER'] as const;
export type TrainingStatus = (typeof TRAINING_STATUSES)[number];

export class CreateRequirementDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ description: 'Curso existente que cumpre o requisito.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  courseId?: number;

  @ApiPropertyOptional({ description: 'Formação (Trainings) existente que cumpre o requisito.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  trainingId?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  departmentIds?: number[];

  @ApiPropertyOptional({ enum: HsRiskCategory, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(HsRiskCategory, { each: true })
  riskCategories?: HsRiskCategory[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional({ description: 'Validade em meses (configurável); vazio = não caduca.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  validityMonths?: number;

  @ApiPropertyOptional({
    description: 'Bloqueia/alerta a atribuição de postos de risco sem formação válida.',
  })
  @IsOptional()
  @IsBoolean()
  blocksAssignment?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateRequirementDto extends PartialType(CreateRequirementDto) {}

export class EnrollRequirementDto {
  @ApiProperty()
  @IsString()
  requirementId!: string;

  @ApiPropertyOptional({ type: [Number], description: 'Vazio = todos os que precisam.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  userIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  deadline?: Date;
}

export class CreateExternalTrainingDto {
  @ApiProperty()
  @IsString()
  requirementId!: string;

  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  entityName!: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  completedAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  validUntil?: Date;

  @ApiPropertyOptional({ description: 'Horas (Decimal, string).' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,5}(\.\d{1,2})?$/)
  hours?: string;

  @ApiPropertyOptional({ description: 'Certificado carregado em /uploads (HS_EVIDENCE).' })
  @IsOptional()
  @IsString()
  fileId?: string;
}

export class MatrixQueryDto {
  @ApiPropertyOptional({ enum: TRAINING_STATUSES })
  @IsOptional()
  @IsIn(TRAINING_STATUSES)
  status?: TrainingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  requirementId?: string;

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
