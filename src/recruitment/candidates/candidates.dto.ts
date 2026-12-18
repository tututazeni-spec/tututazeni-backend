// src/recruitment/candidates/candidates.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { RecruitmentDocumentType, RecruitmentSource } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';

export class CreateCandidateDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fullName!: string;

  @ApiProperty()
  @IsEmail()
  @MaxLength(200)
  email!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  birthDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nationality?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  residence?: string;

  @ApiPropertyOptional({ description: 'BI/passaporte — guardado cifrado.' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  documentNumber?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  headline?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  summary?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  skills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  expectedSalary?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  availability?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  mobility?: string;

  @ApiPropertyOptional({ enum: RecruitmentSource })
  @IsOptional()
  @IsEnum(RecruitmentSource)
  source?: RecruitmentSource;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  sourceDetail?: string;

  @ApiPropertyOptional({ description: 'Colaborador que indicou o candidato.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  referredById?: number;

  @ApiProperty({
    description:
      'Confirma que o candidato deu consentimento para o tratamento dos dados (Lei n.º 22/11).',
  })
  @IsBoolean()
  @Equals(true, { message: 'É obrigatório confirmar o consentimento do candidato.' })
  consentObtained!: boolean;

  @ApiPropertyOptional({ description: 'Prazo de retenção em dias (omissão: definição do tenant).' })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3650)
  @Type(() => Number)
  retentionDays?: number;
}

export class UpdateCandidateDto extends PartialType(CreateCandidateDto) {}

export class CandidateQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ description: 'Pesquisa por nome ou e-mail.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Competências (separadas por vírgula) — qualquer uma.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  skills?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  tag?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

  @ApiPropertyOptional({ enum: RecruitmentSource })
  @IsOptional()
  @IsEnum(RecruitmentSource)
  source?: RecruitmentSource;
}

export class AddConsentDto {
  @ApiProperty({ example: 'RECRUITMENT_PROCESS' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  purpose!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  policyVersion?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3650)
  @Type(() => Number)
  retentionDays?: number;
}

export class AddDocumentDto {
  @ApiProperty({ enum: RecruitmentDocumentType })
  @IsEnum(RecruitmentDocumentType)
  type!: RecruitmentDocumentType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fileName!: string;

  @ApiProperty()
  @IsAllowedFileUrl()
  fileUrl!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  mimeType?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  sizeBytes?: number;
}

export class MergeCandidatesDto {
  @ApiProperty({ description: 'Perfil duplicado que será absorvido (fica anonimizado).' })
  @IsString()
  @IsNotEmpty()
  sourceId!: string;
}

export class AnonymizeCandidateDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
