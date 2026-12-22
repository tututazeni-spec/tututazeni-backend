// src/health-safety/occupational-health/hs-occupational.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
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
} from 'class-validator';
import { HsExamKind, HsFitnessResult } from '@prisma/client';

export const OCC_VIEWS = ['ALL', 'FIT', 'RESTRICTED', 'UNFIT', 'PENDING'] as const;
export type OccView = (typeof OCC_VIEWS)[number];

export class ListOccupationalQueryDto {
  @ApiPropertyOptional({ enum: OCC_VIEWS })
  @IsOptional()
  @IsIn(OCC_VIEWS)
  view?: OccView;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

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

export class IssueCertificateDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty({ enum: HsExamKind })
  @IsEnum(HsExamKind)
  kind!: HsExamKind;

  @ApiProperty({ enum: HsFitnessResult })
  @IsEnum(HsFitnessResult)
  result!: HsFitnessResult;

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

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  providerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  scheduleId?: string;
}

export class CreateConsultationDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  consultedAt!: Date;

  @ApiProperty({ description: 'Notas clínicas (cifradas em repouso).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  notes!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  referral?: string;
}

export class UpdateRestrictionsDto {
  @ApiProperty({ description: 'Restrição/adaptação de posto genérica; vazio limpa.' })
  @IsString()
  @MaxLength(1000)
  genericRestrictions!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  restrictionsUntil?: Date;
}
