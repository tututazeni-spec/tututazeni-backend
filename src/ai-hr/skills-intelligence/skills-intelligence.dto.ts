// src/ai-hr/skills-intelligence/skills-intelligence.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export const SKILL_SOURCES = ['PROFILE', 'ROLE', 'TRAINING', 'DOCUMENT', 'TEXT'] as const;
export type SkillSourceCode = (typeof SKILL_SOURCES)[number];

export class ExtractSkillsDto {
  @ApiPropertyOptional({
    enum: SKILL_SOURCES,
    isArray: true,
    description: 'Fontes a usar; por omissão todas as disponíveis.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(SKILL_SOURCES, { each: true })
  sources?: SkillSourceCode[];

  @ApiPropertyOptional({
    maxLength: 6000,
    description: 'Texto livre (CV, projectos). Usado para a análise e nunca guardado.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(6000)
  text?: string;

  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma análise recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class SkillDecisionDto {
  @ApiProperty({ enum: ['CONFIRM', 'DISMISS'] })
  @IsIn(['CONFIRM', 'DISMISS'])
  action!: 'CONFIRM' | 'DISMISS';

  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'Nível corrigido ao confirmar.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  level?: number;
}

export class SkillFeedbackDto {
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

export class MapQueryDto {
  @ApiPropertyOptional({ description: 'Departamento (só ADMIN/RH/DIRECTOR).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;
}

export class SearchPeopleQueryDto {
  @ApiProperty({ description: 'Competência (nome ou sinónimo).', minLength: 2, maxLength: 80 })
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  skill!: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  minLevel?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  departmentId?: number;
}

export class CatalogDecisionDto {
  @ApiProperty({ enum: ['CREATE', 'DISMISS'] })
  @IsIn(['CREATE', 'DISMISS'])
  action!: 'CREATE' | 'DISMISS';

  @ApiPropertyOptional({ description: 'Nome corrigido antes de criar.', maxLength: 60 })
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional({
    enum: ['TECHNICAL', 'BEHAVIORAL', 'LEADERSHIP', 'LANGUAGE', 'CERTIFICATION', 'TOOL'],
  })
  @IsOptional()
  @IsIn(['TECHNICAL', 'BEHAVIORAL', 'LEADERSHIP', 'LANGUAGE', 'CERTIFICATION', 'TOOL'])
  type?: 'TECHNICAL' | 'BEHAVIORAL' | 'LEADERSHIP' | 'LANGUAGE' | 'CERTIFICATION' | 'TOOL';
}

export class GenerateCatalogDto {
  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma proposta recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}
