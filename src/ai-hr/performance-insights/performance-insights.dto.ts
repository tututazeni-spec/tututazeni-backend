// src/ai-hr/performance-insights/performance-insights.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class AnalyzePerformanceDto {
  @ApiPropertyOptional({ description: 'Ciclo mais recente a analisar; sem valor, o último ciclo.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleId?: number;

  @ApiPropertyOptional({ description: 'Limitar a um departamento (só perfis com visão global).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;

  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma análise recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class PersonCycleDto {
  @ApiProperty({ description: 'Colaborador avaliado.' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId!: number;

  @ApiPropertyOptional({ description: 'Ciclo; sem valor, o último ciclo com avaliação.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleId?: number;
}

export class PerformanceHistoryQueryDto {
  @ApiPropertyOptional({ description: 'Dia (AAAA-MM-DD) em que a análise foi gerada.' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  day?: string;
}

export class PerformanceFeedbackDto {
  @ApiProperty()
  @Transform(toBool)
  @IsBoolean()
  helpful!: boolean;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  comment?: string;
}

export class PerformancePeopleQueryDto {
  @ApiPropertyOptional({ description: 'Parte do nome a pesquisar.' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  q?: string;
}
