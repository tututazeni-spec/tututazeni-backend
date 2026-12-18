// src/compliance/consents/consents.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ComplianceConsentAction } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export const CONSENT_CHANNELS = ['WEB', 'MOBILE'] as const;

export class CreateConsentPurposeDto {
  @ApiProperty({ description: 'Código estável, ex.: BIOMETRIA_ISIS, FOTO_PERFIL.' })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{2,59}$/, {
    message: 'O código usa só maiúsculas, números e «_» (3 a 60 caracteres).',
  })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ description: 'Texto que o colaborador lê antes de consentir.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description!: string;

  @ApiPropertyOptional({
    description: 'Necessário para usar a funcionalidade (não para o contrato).',
  })
  @IsOptional()
  @IsBoolean()
  required?: boolean;
}

export class UpdateConsentPurposeDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional({ description: 'Alterar o texto sobe a versão e pede novo consentimento.' })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  required?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class ConsentActionDto {
  @ApiPropertyOptional({ enum: CONSENT_CHANNELS })
  @IsOptional()
  @IsIn(CONSENT_CHANNELS)
  channel?: (typeof CONSENT_CHANNELS)[number];
}

export class ConsentRecordQueryDto extends BaseFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  purposeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @ApiPropertyOptional({ enum: ComplianceConsentAction })
  @IsOptional()
  @IsEnum(ComplianceConsentAction)
  action?: ComplianceConsentAction;
}
