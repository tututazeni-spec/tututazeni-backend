// src/ai-hr/risk-detection/risk.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { AiRiskStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const RISK_CATEGORIES = ['CONFORMIDADE', 'PESSOAS', 'PROCESSOS', 'DADOS'] as const;
export const RISK_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;

export class RiskSignalsQueryDto {
  @ApiPropertyOptional({ enum: AiRiskStatus })
  @IsOptional()
  @IsEnum(AiRiskStatus)
  status?: AiRiskStatus;

  @ApiPropertyOptional({ enum: RISK_CATEGORIES })
  @IsOptional()
  @IsIn(RISK_CATEGORIES)
  category?: (typeof RISK_CATEGORIES)[number];

  @ApiPropertyOptional({ enum: RISK_SEVERITIES })
  @IsOptional()
  @IsIn(RISK_SEVERITIES)
  severity?: (typeof RISK_SEVERITIES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class ReviewRiskSignalDto {
  @ApiPropertyOptional({ enum: AiRiskStatus })
  @IsEnum(AiRiskStatus)
  toStatus!: AiRiskStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @ApiPropertyOptional({ description: 'Evidência (referência ou nota); nunca dados clínicos.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  evidence?: string;
}

export class AssignRiskSignalDto {
  @ApiPropertyOptional({ description: 'Id do utilizador responsável (ADMIN/RH).' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  assigneeId!: number;
}

export class UpdateRiskConfigDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  sensitivity?: Record<string, string>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  thresholds?: Record<string, number>;

  @ApiPropertyOptional()
  @IsOptional()
  disabled?: string[];
}
