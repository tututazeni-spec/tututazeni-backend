import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class ReviewCompetencyLevelDto {
  @ApiProperty() @IsInt() @Min(1) competencyId: number;
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) evaluatedLevel: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) feedback?: string;
}

/** Avaliação do gestor: ao submeter fica publicada e alimenta a matriz 9 box. */
export class SubmitManagerReviewDto {
  @ApiProperty({ description: 'Nota geral, de 0 até à escala do ciclo (omissão 5)' })
  @IsNumber()
  @Min(0)
  score: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'Potencial geral' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  potentialScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  learningAgilityScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  adaptabilityScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  ambitionScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  responsibilityReadinessScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  mobilityFlexibilityScore?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  futureRoleReadinessScore?: number;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) feedback?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) justification?: string;

  @ApiPropertyOptional({ type: [ReviewCompetencyLevelDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReviewCompetencyLevelDto)
  competencyEvaluations?: ReviewCompetencyLevelDto[];
}

// ── Ciclo de desempenho, geração de avaliações e metas ────────────────────

export const PERFORMANCE_CYCLE_TYPES = ['QUARTERLY', 'SEMESTER', 'ANNUAL', 'AD_HOC'] as const;
export type PerformanceCycleTypeInput = (typeof PERFORMANCE_CYCLE_TYPES)[number];

export class CreatePerformanceCycleDto {
  @ApiProperty() @IsString() @MaxLength(150) name: string;
  @ApiProperty({ enum: PERFORMANCE_CYCLE_TYPES })
  @IsIn(PERFORMANCE_CYCLE_TYPES as unknown as string[])
  type: PerformanceCycleTypeInput;
  @ApiProperty() @IsDateString() startDate: string;
  @ApiProperty() @IsDateString() endDate: string;
  @ApiPropertyOptional({ minimum: 3, maximum: 10, description: 'Escala da nota (omissão 5)' })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(10)
  scoreScale?: number;
}

export class CreatePerformanceGoalDto {
  @ApiProperty() @IsInt() @Min(1) userId: number;
  @ApiProperty() @IsInt() @Min(1) cycleId: number;
  @ApiProperty() @IsString() @MaxLength(200) title: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @ApiProperty({ description: 'Valor-alvo (> 0)' }) @IsNumber() @Min(0.0001) targetValue: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) unit?: string;
  @ApiPropertyOptional({ description: 'Peso relativo (omissão 100)' })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(1000)
  weight?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueDate?: string;
}

export class UpdatePerformanceGoalProgressDto {
  @ApiProperty() @IsNumber() @Min(0) currentValue: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class PerformanceGoalQueryDto {
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) userId: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) cycleId?: number;
}
