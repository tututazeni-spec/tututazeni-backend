// src/compliance/obligations/obligations.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  ComplianceFrequency,
  ComplianceObligationCategory,
  ComplianceObligationStatus,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';
import { FILE_POLICIES } from '../../common/files/file-policies';

export class CreateObligationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional({ enum: ComplianceObligationCategory })
  @IsOptional()
  @IsEnum(ComplianceObligationCategory)
  category?: ComplianceObligationCategory;

  @ApiPropertyOptional({ description: 'Lei/artigo de origem.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  legalSource?: string;

  @ApiPropertyOptional({ default: 'AO' })
  @IsOptional()
  @IsString()
  @MaxLength(8)
  jurisdiction?: string;

  @ApiPropertyOptional({ enum: ComplianceFrequency })
  @IsOptional()
  @IsEnum(ComplianceFrequency)
  frequency?: ComplianceFrequency;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Utilizador responsável.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional({ description: 'Norma do catálogo de legislação que a originou.' })
  @IsOptional()
  @IsString()
  lawItemId?: string;
}

export class UpdateObligationDto extends PartialType(CreateObligationDto) {}

export class ObligationQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: ComplianceObligationCategory })
  @IsOptional()
  @IsEnum(ComplianceObligationCategory)
  category?: ComplianceObligationCategory;

  @ApiPropertyOptional({ enum: ComplianceObligationStatus })
  @IsOptional()
  @IsEnum(ComplianceObligationStatus)
  status?: ComplianceObligationStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional({ description: 'Prazo a partir de (ISO).' })
  @IsOptional()
  @IsDateString()
  dueFrom?: string;

  @ApiPropertyOptional({ description: 'Prazo até (ISO).' })
  @IsOptional()
  @IsDateString()
  dueTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class ChangeObligationStatusDto {
  @ApiProperty({ enum: ['PENDING', 'IN_PROGRESS', 'FULFILLED'] })
  @IsEnum(ComplianceObligationStatus)
  status!: ComplianceObligationStatus;
}

export class AddEvidenceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ description: 'Ligação https ou ficheiro (PDF/imagem) em base64.' })
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.EVIDENCE })
  url?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
