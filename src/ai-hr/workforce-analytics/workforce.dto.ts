// src/ai-hr/workforce-analytics/workforce.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class AnalyzeWorkforceDto {
  @ApiPropertyOptional({ description: 'Meses a prever (1–12). Por omissão 6.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  horizon?: number;

  @ApiPropertyOptional({
    description: 'Restringe a um departamento (mínimo de pessoas aplica-se).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;

  @ApiPropertyOptional({ description: 'Ignora a análise recente e recalcula.' })
  @IsOptional()
  @IsBoolean()
  refresh?: boolean;
}

export class WorkforceHistoryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;
}
