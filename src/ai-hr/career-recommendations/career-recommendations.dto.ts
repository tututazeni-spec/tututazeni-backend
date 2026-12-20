// src/ai-hr/career-recommendations/career-recommendations.dto.ts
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
} from 'class-validator';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class UpdateCareerPreferencesDto {
  @ApiPropertyOptional({ description: 'Aderir (ou sair) das recomendações de carreira por IA.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  optedIn?: boolean;

  @ApiPropertyOptional({ description: 'Partilhar as recomendações com a chefia directa.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  shareWithManager?: boolean;
}

export class GenerateCareerDto {
  @ApiPropertyOptional({ description: 'Gerar de novo mesmo que exista uma recomendação recente.' })
  @IsOptional()
  @Transform(toBool)
  @IsBoolean()
  refresh?: boolean;
}

export class CareerSimulationDto {
  @ApiProperty({ description: 'Função-alvo (CareerRole.id).' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetRoleId!: number;
}

export class CareerGuideDto {
  @ApiProperty({ enum: ['EMPLOYEE', 'MANAGER'] })
  @IsIn(['EMPLOYEE', 'MANAGER'])
  audience!: 'EMPLOYEE' | 'MANAGER';

  @ApiPropertyOptional({
    description: 'Colaborador da equipa (só para a chefia directa, e só se tiver partilhado).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  employeeId?: number;
}

export class AddToPdiDto {
  @ApiPropertyOptional({ description: 'PDI de destino; por omissão o PDI activo mais recente.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  planId?: number;

  @ApiProperty({ description: 'Funções (roleId) cujas acções se pretende adicionar.' })
  @IsArray()
  @ArrayMaxSize(10)
  @Type(() => Number)
  @IsInt({ each: true })
  roleIds!: number[];

  @ApiPropertyOptional({ description: 'Índices das acções a adicionar; omitir = todas.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(50, { each: true })
  actionIndexes?: number[];
}

export class CareerFeedbackDto {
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
