// src/compliance/risks/risks.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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
} from 'class-validator';
import { ComplianceRiskCategory, ComplianceRiskLevel, ComplianceRiskStatus } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { RISK_SOURCE } from '../compliance.constants';

export class CreateRiskDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: ComplianceRiskCategory })
  @IsOptional()
  @IsEnum(ComplianceRiskCategory)
  category?: ComplianceRiskCategory;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  probability!: number;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  impact!: number;

  @ApiPropertyOptional({ description: 'Obrigatório para risco ALTO/CRÍTICO.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  mitigationPlan?: string;

  @ApiPropertyOptional({ description: 'Obrigatório para risco ALTO/CRÍTICO.' })
  @IsOptional()
  @IsDateString()
  reviewDueAt?: string;
}

export class UpdateRiskDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: ComplianceRiskCategory })
  @IsOptional()
  @IsEnum(ComplianceRiskCategory)
  category?: ComplianceRiskCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  probability?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  impact?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  mitigationPlan?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  reviewDueAt?: string;
}

export class ChangeRiskStatusDto {
  @ApiProperty({ enum: ComplianceRiskStatus })
  @IsEnum(ComplianceRiskStatus)
  status!: ComplianceRiskStatus;
}

export class RiskQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: ComplianceRiskLevel })
  @IsOptional()
  @IsEnum(ComplianceRiskLevel)
  level?: ComplianceRiskLevel;

  @ApiPropertyOptional({ enum: ComplianceRiskStatus })
  @IsOptional()
  @IsEnum(ComplianceRiskStatus)
  status?: ComplianceRiskStatus;

  @ApiPropertyOptional({ enum: ComplianceRiskCategory })
  @IsOptional()
  @IsEnum(ComplianceRiskCategory)
  category?: ComplianceRiskCategory;

  @ApiPropertyOptional({ description: 'Célula da matriz: probabilidade.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  probability?: number;

  @ApiPropertyOptional({ description: 'Célula da matriz: impacto.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  impact?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class RiskFromSourceDto {
  @ApiProperty({ enum: Object.values(RISK_SOURCE) })
  @IsIn(Object.values(RISK_SOURCE))
  sourceType!: (typeof RISK_SOURCE)[keyof typeof RISK_SOURCE];

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  sourceId!: string;
}
