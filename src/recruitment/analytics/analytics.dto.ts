// src/recruitment/analytics/analytics.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsInt, IsOptional, IsString } from 'class-validator';
import { RecruitmentChannelType } from '@prisma/client';

export class AnalyticsQueryDto {
  @ApiPropertyOptional({ description: 'Início do período (por omissão: últimos 180 dias).' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  recruiterId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vacancyId?: string;

  @ApiPropertyOptional({ enum: RecruitmentChannelType })
  @IsOptional()
  @IsEnum(RecruitmentChannelType)
  channel?: RecruitmentChannelType;
}
