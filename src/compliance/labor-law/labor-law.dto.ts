// src/compliance/labor-law/labor-law.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
} from 'class-validator';
import { ComplianceLawStatus, ComplianceLawTopic } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export class CreateLawItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  title!: string;

  @ApiProperty({ description: 'Ex.: «Art. 98.º».' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reference!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  summary!: string;

  @ApiPropertyOptional({ default: 'AO' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  jurisdiction?: string;

  @ApiPropertyOptional({ enum: ComplianceLawTopic })
  @IsOptional()
  @IsEnum(ComplianceLawTopic)
  topic?: ComplianceLawTopic;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  effectiveFrom?: string;

  @ApiPropertyOptional({ enum: ComplianceLawStatus })
  @IsOptional()
  @IsEnum(ComplianceLawStatus)
  status?: ComplianceLawStatus;

  @ApiPropertyOptional({
    description: 'Módulo de RH afectado (ex.: LEAVE, CONTRACTS, ATTENDANCE).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  linkedModule?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  sourceUrl?: string;

  @ApiPropertyOptional({ description: 'Catálogo global (só o super administrador).' })
  @IsOptional()
  @IsBoolean()
  global?: boolean;
}

export class UpdateLawItemDto extends PartialType(CreateLawItemDto) {}

export class LawItemQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: ComplianceLawTopic })
  @IsOptional()
  @IsEnum(ComplianceLawTopic)
  topic?: ComplianceLawTopic;

  @ApiPropertyOptional({ enum: ComplianceLawStatus })
  @IsOptional()
  @IsEnum(ComplianceLawStatus)
  status?: ComplianceLawStatus;

  @ApiPropertyOptional({ description: 'Pesquisa por título, artigo ou resumo.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class GenerateObligationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;
}
