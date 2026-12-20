// src/ai-hr/document-processing/document-processing.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { DOC_TYPE_CODES, DocTypeCode } from './document-logic';

export class ExtractDocumentDto {
  @ApiProperty({
    description: 'Ficheiro já carregado em POST /uploads (finalidade AI_DOCUMENT_EXTRACTION).',
  })
  @IsString()
  @MaxLength(60)
  fileId!: string;

  @ApiPropertyOptional({
    description: 'Colaborador a quem o documento diz respeito (só ADMIN/RH).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subjectUserId?: number;
}

export class ExtractBatchDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  fileIds!: string[];

  @ApiPropertyOptional({
    description: 'Colaborador a quem os documentos dizem respeito (só ADMIN/RH).',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  subjectUserId?: number;
}

export class FieldCorrectionDto {
  @ApiProperty()
  @IsString()
  @MaxLength(60)
  fieldId!: string;

  @ApiProperty({ maxLength: 300 })
  @IsString()
  @MaxLength(300)
  value!: string;
}

export class ConfirmExtractionDto {
  @ApiPropertyOptional({ description: 'Tipo correcto, se a classificação estava errada.' })
  @IsOptional()
  @IsIn(DOC_TYPE_CODES)
  docType?: DocTypeCode;

  @ApiPropertyOptional({ type: [FieldCorrectionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => FieldCorrectionDto)
  corrections?: FieldCorrectionDto[];
}

export class RejectExtractionDto {
  @ApiPropertyOptional({ maxLength: 300 })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}

export class ListExtractionsQueryDto {
  @ApiPropertyOptional({ enum: ['PENDING_REVIEW', 'CONFIRMED', 'REJECTED'] })
  @IsOptional()
  @IsIn(['PENDING_REVIEW', 'CONFIRMED', 'REJECTED'])
  status?: 'PENDING_REVIEW' | 'CONFIRMED' | 'REJECTED';
}
