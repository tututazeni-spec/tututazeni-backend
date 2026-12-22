// src/ai-hr/sentiment/sentiment.dto.ts
import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class AnalyzeSentimentDto {
  @ApiPropertyOptional({ description: 'Inquérito a analisar; sem valor, todos os inquéritos.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  surveyId?: number;

  @ApiPropertyOptional({
    minimum: 7,
    maximum: 730,
    description: 'Janela em dias (por omissão 180).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(730)
  days?: number;

  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma análise recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class SentimentHistoryQueryDto {
  @ApiPropertyOptional({ description: 'Dia (AAAA-MM-DD) em que a análise foi gerada.' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  day?: string;

  @ApiPropertyOptional({ description: 'Âmbito: "all" ou "survey:<id>".' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  scope?: string;
}

export class SentimentFeedbackDto {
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
