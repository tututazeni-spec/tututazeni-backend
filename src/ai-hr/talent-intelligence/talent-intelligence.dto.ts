// src/ai-hr/talent-intelligence/talent-intelligence.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  ValidateNested,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export const TALENT_TARGET_TYPES = ['ROLE', 'CRITICAL', 'SKILLS'] as const;
export type TalentTargetType = (typeof TALENT_TARGET_TYPES)[number];
export const POOL_PURPOSES = ['MENTORING', 'DEVELOPMENT', 'ROTATION'] as const;

/** Posição-alvo: uma função da carreira, uma posição crítica ou um conjunto de competências (projecto). */
export class TalentTargetDto {
  @ApiProperty({ enum: TALENT_TARGET_TYPES })
  @IsIn(TALENT_TARGET_TYPES)
  type!: TalentTargetType;

  @ApiPropertyOptional({ description: 'Função da carreira (type = ROLE).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  roleId?: number;

  @ApiPropertyOptional({ description: 'Posição crítica (type = CRITICAL).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  criticalPositionId?: number;

  @ApiPropertyOptional({ description: 'Competências do catálogo (type = SKILLS, projectos).' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @Type(() => Number)
  @IsInt({ each: true })
  skillIds?: number[];

  @ApiPropertyOptional({ minimum: 1, maximum: 5, description: 'Nível exigido (type = SKILLS).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  minLevel?: number;

  @ApiPropertyOptional({ maxLength: 120, description: 'Nome do projecto (type = SKILLS).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  title?: string;
}

export class TalentCandidatesDto {
  @ApiProperty({ type: TalentTargetDto })
  @ValidateNested()
  @Type(() => TalentTargetDto)
  target!: TalentTargetDto;

  @ApiPropertyOptional({ description: 'Restringir a um departamento.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  departmentId?: number;

  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma consulta recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class CompareDto {
  @ApiProperty({ type: TalentTargetDto })
  @ValidateNested()
  @Type(() => TalentTargetDto)
  target!: TalentTargetDto;

  @ApiProperty({ type: [Number], minItems: 2, maxItems: 4 })
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(4)
  @Type(() => Number)
  @IsInt({ each: true })
  userIds!: number[];
}

export class TalentDecisionDto {
  @ApiProperty({ enum: ['SHORTLIST', 'DISMISS'] })
  @IsIn(['SHORTLIST', 'DISMISS'])
  action!: 'SHORTLIST' | 'DISMISS';

  @ApiPropertyOptional({ maxLength: 300, description: 'Motivo (opcional, fica registado).' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class HiddenQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  departmentId?: number;
}

export class PoolDto {
  @ApiProperty({ enum: POOL_PURPOSES })
  @IsIn(POOL_PURPOSES)
  purpose!: (typeof POOL_PURPOSES)[number];

  @ApiProperty({ type: [Number], minItems: 1, maxItems: 8 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @Type(() => Number)
  @IsInt({ each: true })
  skillIds!: number[];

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
  departmentId?: number;
}

export class TalentSearchQueryDto {
  @ApiProperty({ minLength: 2, maxLength: 80 })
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

  @ApiPropertyOptional({ description: 'Só quem declarou abertura a mobilidade (disponibilidade).' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  availableOnly?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  departmentId?: number;
}

export class TalentFeedbackDto {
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
