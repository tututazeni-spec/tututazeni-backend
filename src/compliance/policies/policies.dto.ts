// src/compliance/policies/policies.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { CompliancePolicyCategory, CompliancePolicyStatus } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';
import { FILE_POLICIES } from '../../common/files/file-policies';

class PolicyAudienceFields {
  @ApiPropertyOptional({ description: 'Departamentos-alvo (vazio nos dois campos = todos).' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Type(() => Number)
  audienceDepartmentIds?: number[];

  @ApiPropertyOptional({ description: 'Perfis-alvo (ex.: GESTOR, COLABORADOR).' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  audienceRoles?: string[];
}

export class CreatePolicyDto extends PolicyAudienceFields {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: CompliancePolicyCategory })
  @IsOptional()
  @IsEnum(CompliancePolicyCategory)
  category?: CompliancePolicyCategory;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  requiresAcceptance?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiProperty({ description: 'Texto da versão 1 (HTML limpo ou Markdown).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200_000)
  content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.DOCUMENT })
  fileUrl?: string;
}

export class UpdatePolicyDto extends PolicyAudienceFields {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: CompliancePolicyCategory })
  @IsOptional()
  @IsEnum(CompliancePolicyCategory)
  category?: CompliancePolicyCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiresAcceptance?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;
}

export class CreateVersionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200_000)
  content!: string;

  @ApiPropertyOptional({ description: 'O que mudou nesta versão.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  changeNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.DOCUMENT })
  fileUrl?: string;
}

export class UpdateVersionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200_000)
  content?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  changeNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.DOCUMENT })
  fileUrl?: string;
}

export class PolicyQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: CompliancePolicyStatus })
  @IsOptional()
  @IsEnum(CompliancePolicyStatus)
  status?: CompliancePolicyStatus;

  @ApiPropertyOptional({ enum: CompliancePolicyCategory })
  @IsOptional()
  @IsEnum(CompliancePolicyCategory)
  category?: CompliancePolicyCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class AcceptancesQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ description: 'true = só quem ainda não aceitou.' })
  @IsOptional()
  @Type(() => String)
  @IsString()
  pending?: string;
}
