// src/recruitment/references/references.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  RecruitmentCheckKind,
  RecruitmentCheckStatus,
  RecruitmentCheckVerdict,
} from '@prisma/client';

export class CreateCheckDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  applicationId!: string;

  @ApiProperty({ enum: RecruitmentCheckKind })
  @IsEnum(RecruitmentCheckKind)
  kind!: RecruitmentCheckKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refereeName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refereeCompany?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refereePosition?: string;

  @ApiPropertyOptional({ description: 'E-mail ou telefone do referente.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  refereeContact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  relationship?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  mandatory?: boolean;
}

export class RequestCheckDto {
  @ApiProperty({ description: 'E-mail do referente (o questionário vai por link único).' })
  @IsEmail()
  @MaxLength(200)
  email!: string;
}

/** Registo manual (contacto telefónico, validação documental) ou fecho do pedido. */
export class RecordCheckDto {
  @ApiProperty({ enum: RecruitmentCheckStatus })
  @IsEnum(RecruitmentCheckStatus)
  status!: RecruitmentCheckStatus;

  @ApiPropertyOptional({ enum: RecruitmentCheckVerdict })
  @IsOptional()
  @IsEnum(RecruitmentCheckVerdict)
  verdict?: RecruitmentCheckVerdict;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  notes?: string;
}

export const REFERENCE_QUESTIONS = [
  { id: 'relationship', text: 'Como conheceu o candidato e durante quanto tempo?', type: 'TEXT' },
  { id: 'role', text: 'Que funções desempenhou na sua equipa?', type: 'TEXT' },
  { id: 'strengths', text: 'Quais são os principais pontos fortes?', type: 'TEXT' },
  { id: 'improve', text: 'Que aspetos poderia melhorar?', type: 'TEXT' },
  {
    id: 'rehire',
    text: 'Voltaria a trabalhar com esta pessoa?',
    type: 'CHOICE',
    options: ['YES', 'RESERVATIONS', 'NO'],
  },
  { id: 'comments', text: 'Comentários adicionais', type: 'TEXT' },
] as const;

export class SubmitReferenceDto {
  @ApiProperty({ description: 'Respostas por id de pergunta.' })
  @IsObject()
  answers!: Record<string, string>;

  @ApiPropertyOptional({ enum: ['YES', 'RESERVATIONS', 'NO'] })
  @IsOptional()
  @IsIn(['YES', 'RESERVATIONS', 'NO'])
  rehire?: 'YES' | 'RESERVATIONS' | 'NO';
}
