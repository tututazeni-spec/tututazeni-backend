// src/ai-hr/learning-recommendations/learning-recommendations.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class GenerateLearningDto {
  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma recomendação recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class HideLearningItemDto {
  @ApiProperty({ description: 'Chave do item (COURSE:12, EVENT:3, LIBRARY:abc).' })
  @IsString()
  @MaxLength(60)
  @Matches(/^(COURSE|EVENT|LIBRARY):[A-Za-z0-9_-]+$/)
  key!: string;

  @ApiPropertyOptional({ description: 'Voltar a mostrar o item.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  restore?: boolean;
}

export class LearningFeedbackDto {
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

export class TeamNeedsQueryDto {
  @ApiPropertyOptional({ description: 'Departamento (só ADMIN/RH/DIRECTOR).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;
}
