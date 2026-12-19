// src/compliance/retention/retention.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  ComplianceRetentionAction,
  ComplianceRetentionCandidateStatus,
  ComplianceRetentionTarget,
  DocCategoryType,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export const HOLD_TARGET_TYPES = ['DOCUMENT', 'COMPANY_DOCUMENT', 'USER'] as const;

export class CreateRetentionRuleDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ enum: ComplianceRetentionTarget })
  @IsEnum(ComplianceRetentionTarget)
  target!: ComplianceRetentionTarget;

  @ApiPropertyOptional({ enum: DocCategoryType, description: 'Vazio = todas as categorias.' })
  @IsOptional()
  @IsEnum(DocCategoryType)
  documentCategory?: DocCategoryType;

  @ApiProperty({ minimum: 1, maximum: 1200 })
  @IsInt()
  @Min(1)
  @Max(1200)
  @Type(() => Number)
  retentionMonths!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  legalBasis?: string;

  @ApiPropertyOptional({ enum: ComplianceRetentionAction, default: 'ARCHIVE' })
  @IsOptional()
  @IsEnum(ComplianceRetentionAction)
  action?: ComplianceRetentionAction;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateRetentionRuleDto extends PartialType(CreateRetentionRuleDto) {}

export class RunRetentionDto {
  @ApiProperty({ enum: ['MARK', 'EXECUTE'] })
  @IsIn(['MARK', 'EXECUTE'])
  phase!: 'MARK' | 'EXECUTE';
}

export class CreateLegalHoldDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  reason!: string;

  @ApiPropertyOptional({
    enum: HOLD_TARGET_TYPES,
    description: 'Vazio = suspende toda a retenção.',
  })
  @IsOptional()
  @IsIn(HOLD_TARGET_TYPES)
  targetType?: (typeof HOLD_TARGET_TYPES)[number];

  @ApiPropertyOptional({
    description: 'Id do documento ou do utilizador (obrigatório com targetType).',
  })
  @ValidateIf(o => o.targetType !== undefined)
  @IsString()
  @IsNotEmpty()
  targetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  activeUntil?: string;
}

export class CandidateQueryDto extends BaseFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ruleId?: string;

  @ApiPropertyOptional({ enum: ComplianceRetentionCandidateStatus })
  @IsOptional()
  @IsEnum(ComplianceRetentionCandidateStatus)
  status?: ComplianceRetentionCandidateStatus;
}

export class HoldQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ description: 'true = só os em vigor.' })
  @IsOptional()
  @IsString()
  activeOnly?: string;
}
