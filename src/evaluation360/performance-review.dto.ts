import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
