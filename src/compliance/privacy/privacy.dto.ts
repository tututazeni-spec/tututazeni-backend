// src/compliance/privacy/privacy.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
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
  ValidateIf,
} from 'class-validator';
import { ComplianceLegalBasis, DsrStatus, DsrType } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export class CreatePrivacyActivityDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ description: 'Finalidade do tratamento.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  purpose!: string;

  @ApiProperty({ enum: ComplianceLegalBasis })
  @IsEnum(ComplianceLegalBasis)
  legalBasis!: ComplianceLegalBasis;

  @ApiProperty({ type: [String], description: 'Ex.: identificação, contactos, salário, saúde.' })
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  dataCategories!: string[];

  @ApiProperty({ description: 'Quem são os titulares: colaboradores, candidatos, clientes…' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  dataSubjects!: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  recipients?: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  internationalTransfer?: boolean;

  @ApiPropertyOptional({ description: 'Obrigatório se há transferência internacional.' })
  @ValidateIf(o => o.internationalTransfer === true)
  @IsString()
  @IsNotEmpty({ message: 'Indique o país de destino da transferência internacional.' })
  @MaxLength(100)
  destinationCountry?: string;

  @ApiPropertyOptional({
    description: 'Garantias da transferência (cláusulas, autorização da APD…).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  transferSafeguards?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  retentionPeriod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  securityMeasures?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdatePrivacyActivityDto extends PartialType(CreatePrivacyActivityDto) {}

export class PrivacyActivityQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: ComplianceLegalBasis })
  @IsOptional()
  @IsEnum(ComplianceLegalBasis)
  legalBasis?: ComplianceLegalBasis;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  internationalTransfer?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class PrivacyRequestQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: DsrStatus })
  @IsOptional()
  @IsEnum(DsrStatus)
  status?: DsrStatus;

  @ApiPropertyOptional({ enum: DsrType })
  @IsOptional()
  @IsEnum(DsrType)
  type?: DsrType;
}
