// src/labour-relations/catalogs/lr-catalogs.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { LrSanctionKind, LrSeverity } from '@prisma/client';

export class CreateInfractionTypeDto {
  @ApiProperty({ example: 'ABANDONO_POSTO' })
  @IsString()
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'O código usa letras maiúsculas, números e _.' })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: LrSeverity })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;

  @ApiPropertyOptional({
    description: 'Prescrição específica (dias); vazio = usa a das definições.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(36500)
  @Type(() => Number)
  prescriptionDays?: number;

  @ApiPropertyOptional({ description: 'Base legal (texto livre, validada por jurista).' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  legalBasis?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  @Type(() => Number)
  sortOrder?: number;
}

export class UpdateInfractionTypeDto extends PartialType(CreateInfractionTypeDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSanctionTypeDto {
  @ApiProperty({ example: 'ADVERTENCIA_ESCRITA' })
  @IsString()
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'O código usa letras maiúsculas, números e _.' })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: LrSanctionKind })
  @IsOptional()
  @IsEnum(LrSanctionKind)
  kind?: LrSanctionKind;

  @ApiPropertyOptional({ description: 'Duração máxima (dias), p.ex. suspensão.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  @Type(() => Number)
  maxDurationDays?: number;

  @ApiPropertyOptional({ description: 'Meses em que a sanção conta para reincidência.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  @Type(() => Number)
  relevanceMonths?: number;

  @ApiPropertyOptional({ description: 'Gera apenas uma PROPOSTA para Payroll/Assiduidade.' })
  @IsOptional()
  @IsBoolean()
  generatesPayrollProposal?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  @Type(() => Number)
  sortOrder?: number;
}

export class UpdateSanctionTypeDto extends PartialType(CreateSanctionTypeDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
