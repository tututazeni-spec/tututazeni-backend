// src/recruitment/careers-portal/careers-portal.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { ContractType, WorkMode } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';
import { FILE_POLICIES } from '../../common/files/file-policies';
import { ApplicationAnswerDto } from '../applications/applications.dto';

export class PublicVacancyQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ description: 'Pesquisa no título e na descrição.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

  @ApiPropertyOptional({ enum: WorkMode })
  @IsOptional()
  @IsEnum(WorkMode)
  workMode?: WorkMode;

  @ApiPropertyOptional({ enum: ContractType })
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType;

  @ApiPropertyOptional({ description: 'Área/departamento (id).' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  departmentId?: string;
}

/** Dados comuns a candidatura a vaga e candidatura espontânea. */
export class PublicApplicantDto {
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
  @IsString()
  @MaxLength(100)
  nationality?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  residence?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  coverLetter?: string;

  @ApiPropertyOptional({ description: 'Ligação para portefólio (http/https).' })
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(500)
  portfolioUrl?: string;

  @ApiProperty({ description: 'CV em PDF ou DOCX (data URL base64, até 3 MB).' })
  @IsAllowedFileUrl({}, { inline: FILE_POLICIES.CV })
  cv!: string;

  @ApiProperty({ description: 'Nome do ficheiro do CV.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  cvFileName!: string;

  @ApiProperty({
    description: 'Consentimento explícito para o tratamento dos dados (Lei n.º 22/11).',
  })
  @IsBoolean()
  @Equals(true, { message: 'O consentimento para o tratamento dos dados é obrigatório.' })
  consent!: boolean;

  /** Campo-isco (honeypot): invisível para pessoas; se vier preenchido é um robô. */
  @ApiPropertyOptional({ description: 'Deixar vazio.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}

export class PublicApplyDto extends PublicApplicantDto {
  @ApiPropertyOptional({ type: [ApplicationAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ApplicationAnswerDto)
  answers?: ApplicationAnswerDto[];
}

export class PublicSpontaneousDto extends PublicApplicantDto {
  @ApiPropertyOptional({ description: 'Área de interesse.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  areaOfInterest?: string;
}
