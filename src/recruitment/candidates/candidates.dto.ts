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
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  RecruitmentDocumentType,
  RecruitmentExperienceLevel,
  RecruitmentPriority,
  RecruitmentSource,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';
import { FILE_POLICIES } from '../../common/files/file-policies';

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

  @ApiPropertyOptional({ type: [String], description: 'Idiomas.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(15)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  languages?: string[];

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

  @ApiPropertyOptional({ description: 'Fotografia (data URL de imagem, até 150 KB).' })
  @IsOptional()
  @IsAllowedFileUrl({}, { inline: FILE_POLICIES.AVATAR })
  photoUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(300)
  linkedinUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(300)
  portfolioUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  currentCompany?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(150)
  professionalArea?: string;

  @ApiPropertyOptional({ enum: RecruitmentExperienceLevel })
  @IsOptional()
  @IsEnum(RecruitmentExperienceLevel)
  experienceLevel?: RecruitmentExperienceLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  @Type(() => Number)
  yearsOfExperience?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  academicLevel?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  academicBackground?: string;

  @ApiPropertyOptional({ description: 'Classificação inicial do recrutador (1 a 5).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  @Type(() => Number)
  initialRating?: number;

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

/** Registo manual: ficha do candidato + (opcional) candidatura, documentos e nota interna. */
export class RegisterCandidateDto extends CreateCandidateDto {
  @ApiPropertyOptional({
    description: 'Vaga a que o candidato se candidata (publicada ou pausada).',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  vacancyId?: string;

  @ApiPropertyOptional({ description: 'Etapa inicial (omissão: a primeira da vaga).' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  stageId?: string;

  @ApiPropertyOptional({ description: 'Recrutador responsável (utilizador).' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  recruiterId?: number;

  @ApiPropertyOptional({ enum: RecruitmentPriority })
  @IsOptional()
  @IsEnum(RecruitmentPriority)
  priority?: RecruitmentPriority;

  @ApiPropertyOptional({ description: 'Nota interna (privada) — fica na candidatura.' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  internalNote?: string;

  @ApiPropertyOptional({ description: 'CV em PDF ou DOCX (data URL base64, até 3 MB).' })
  @IsOptional()
  @IsAllowedFileUrl({}, { inline: FILE_POLICIES.CV })
  cv?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cvFileName?: string;
}

export class ParseCvDto {
  @ApiProperty({ description: 'CV em PDF ou DOCX (data URL base64, até 3 MB).' })
  @IsAllowedFileUrl({}, { inline: FILE_POLICIES.CV })
  cv!: string;
}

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

  @ApiProperty({ description: 'URL permitida ou ficheiro em data URL base64 (até 5 MB).' })
  @IsAllowedFileUrl({}, { inline: FILE_POLICIES.DOCUMENT })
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
