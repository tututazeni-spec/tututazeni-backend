// src/uploads/uploads.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { IsSafeFileName } from '../common/files/sanitize-file-name';

/** Políticas que o upload genérico aceita (a política decide tipos e tamanho máximo). */
export const UPLOAD_POLICIES = ['DOCUMENT', 'EVIDENCE', 'ATTACHMENT', 'OFFICE', 'PDF'] as const;
export type UploadPolicyName = (typeof UPLOAD_POLICIES)[number];

/** Finalidades conhecidas: cada módulo consumidor só reclama ficheiros da sua finalidade. */
export const UPLOAD_PURPOSES = [
  'LR_DISCIPLINARY_EVIDENCE',
  'LR_GENERATED_DOCUMENT',
  'AI_DOCUMENT_EXTRACTION',
  'HS_CLINICAL_ATTACHMENT',
  'HS_EVIDENCE',
  'HS_POLICY_ATTACHMENT',
] as const;

export class UploadFileDto {
  @ApiProperty({ example: 'ata-reuniao.pdf' })
  @IsString()
  @MaxLength(255)
  @IsSafeFileName()
  fileName!: string;

  @ApiProperty({ description: 'Ficheiro em data URL base64 (data:<mime>;base64,...)' })
  @IsString()
  @MaxLength(7_200_000)
  dataUrl!: string;

  @ApiPropertyOptional({ enum: UPLOAD_POLICIES, default: 'DOCUMENT' })
  @IsOptional()
  @IsIn(UPLOAD_POLICIES)
  policy?: UploadPolicyName;

  @ApiProperty({ enum: UPLOAD_PURPOSES, example: 'LR_DISCIPLINARY_EVIDENCE' })
  @IsString()
  @Matches(/^[A-Z_]{3,60}$/)
  @IsIn(UPLOAD_PURPOSES)
  purpose!: string;
}
