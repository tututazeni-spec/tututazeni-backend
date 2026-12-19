// src/labour-relations/disciplinary/lr-disciplinary-documents.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { LrDocumentKind } from '@prisma/client';

export class CreateTemplateDto {
  @ApiProperty({ enum: LrDocumentKind })
  @IsEnum(LrDocumentKind)
  kind!: LrDocumentKind;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ description: 'Texto com variáveis {{grupo.campo}} (ver GET templates/variables)' })
  @IsString()
  @MinLength(10)
  @MaxLength(20000)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

// O tipo de documento não muda depois de criado (as variáveis dependem dele).
export class UpdateTemplateDto extends PartialType(
  OmitType(CreateTemplateDto, ['kind'] as const),
) {}

export class GenerateDocumentDto {
  @ApiProperty({ enum: LrDocumentKind })
  @IsEnum(LrDocumentKind)
  kind!: LrDocumentKind;

  @ApiPropertyOptional({
    description: 'Modelo a usar; omitido = o ativo mais recente ou o texto por omissão',
  })
  @IsOptional()
  @IsString()
  templateId?: string;

  @ApiPropertyOptional({ description: 'Obrigatório para a ata: audiência realizada' })
  @IsOptional()
  @IsString()
  hearingId?: string;
}
