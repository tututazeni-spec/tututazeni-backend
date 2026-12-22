// src/labour-relations/disciplinary/lr-disciplinary.dto.ts
import { FILE_POLICIES } from '../../common/files/file-policies';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  LrChargeDeliveryMethod,
  LrDecisionOutcome,
  LrDiligenceKind,
  LrAppealStatus,
  LrDisciplinaryOrigin,
  LrDisciplinaryStatus,
  LrHearingStatus,
  LrPreliminaryOutcome,
  LrSeverity,
} from '@prisma/client';

const TEXT = 8000;

export class CreateDisciplinaryCaseDto {
  @ApiProperty({ description: 'Colaborador visado (User.id)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  employeeId!: number;

  @ApiProperty({ enum: LrDisciplinaryOrigin })
  @IsEnum(LrDisciplinaryOrigin)
  origin!: LrDisciplinaryOrigin;

  @ApiPropertyOptional({
    description: 'Ocorrência (11.3) de origem, já encaminhada para disciplinar',
  })
  @IsOptional()
  @IsString()
  originOccurrenceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  infractionTypeId?: string;

  @ApiPropertyOptional({ enum: LrSeverity })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;

  @ApiProperty({ description: 'Descrição factual e objetiva, sem juízos de valor' })
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  factsSummary!: string;

  @ApiPropertyOptional({
    description: 'Data em que a empresa teve conhecimento dos factos (por omissão, agora)',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  knowledgeAt?: Date;
}

export class ListDisciplinaryQueryDto {
  @IsOptional()
  @IsEnum(LrDisciplinaryStatus)
  status?: LrDisciplinaryStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  employeeId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  departmentId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class ReasonDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason!: string;
}

export class PreliminaryDecisionDto {
  @ApiProperty({ enum: LrPreliminaryOutcome })
  @IsEnum(LrPreliminaryOutcome)
  outcome!: LrPreliminaryOutcome;

  @ApiProperty({ description: 'Fundamentação (obrigatória para abrir e para arquivar)' })
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  notes!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  infractionTypeId?: string;

  @ApiPropertyOptional({ enum: LrSeverity })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;
}

export class AssignUserDto {
  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  userId!: number;
}

export class CreateDiligenceDto {
  @ApiProperty({ enum: LrDiligenceKind })
  @IsEnum(LrDiligenceKind)
  kind!: LrDiligenceKind;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEXT)
  description!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  personName?: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  performedAt!: Date;
}

export class CreateEvidenceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Ficheiro carregado em POST /uploads (finalidade LR_DISCIPLINARY_EVIDENCE)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  fileId?: string;

  @ApiPropertyOptional({ description: 'URL externa do ficheiro (alternativa a fileId)' })
  @IsOptional()
  @IsString()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.ATTACHMENT })
  fileUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  mimeType?: string;

  @ApiPropertyOptional({
    description: 'SHA-256 do ficheiro (64 hexadecimais), para a cadeia de custódia',
  })
  @IsOptional()
  @Matches(/^[a-fA-F0-9]{64}$/, { message: 'O SHA-256 tem 64 caracteres hexadecimais.' })
  sha256?: string;

  @ApiPropertyOptional({ description: 'Mostrar ao colaborador visado (contraditório)' })
  @IsOptional()
  @IsBoolean()
  sharedWithParty?: boolean;
}

export class IssueChargeDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  factsText!: string;

  @ApiProperty({ description: 'Normas violadas' })
  @IsString()
  @MinLength(3)
  @MaxLength(TEXT)
  violatedRules!: string;
}

export class DeliverChargeDto {
  @ApiProperty({ enum: LrChargeDeliveryMethod })
  @IsEnum(LrChargeDeliveryMethod)
  method!: LrChargeDeliveryMethod;

  @ApiPropertyOptional({ description: 'Data da entrega (por omissão, agora)' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  deliveredAt?: Date;

  @ApiPropertyOptional({ description: 'Referência do comprovativo de receção' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  receiptProof?: string;
}

export class SubmitResponseDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(TEXT)
  text!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(TEXT)
  requestedEvidence?: string;
}

class HearingParticipantDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  externalName?: string;

  @IsString()
  @MaxLength(80)
  role!: string;
}

export class CreateHearingDto {
  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  scheduledAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiPropertyOptional({ type: [HearingParticipantDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HearingParticipantDto)
  participants?: HearingParticipantDto[];
}

export class UpdateHearingDto {
  @ApiPropertyOptional({ enum: LrHearingStatus })
  @IsOptional()
  @IsEnum(LrHearingStatus)
  status?: LrHearingStatus;

  @ApiPropertyOptional({ description: 'Ata da audiência' })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT)
  minutes?: string;
}

export class FinalReportDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  findings!: string;

  @ApiProperty({ enum: LrDecisionOutcome })
  @IsEnum(LrDecisionOutcome)
  proposedOutcome!: LrDecisionOutcome;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  proposedSanctionTypeId?: string;
}

export class OpinionDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(TEXT)
  text!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.ATTACHMENT })
  fileUrl?: string;
}

export class DecideDto {
  @ApiProperty({ enum: LrDecisionOutcome })
  @IsEnum(LrDecisionOutcome)
  outcome!: LrDecisionOutcome;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sanctionTypeId?: string;

  @ApiPropertyOptional({ description: 'Duração em dias (suspensões)' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number;

  @ApiProperty({ description: 'Fundamentação da decisão' })
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  justification!: string;
}

export class FileAppealDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  grounds!: string;
}

export class ResolveAppealDto {
  @ApiProperty({ enum: [LrAppealStatus.UPHELD, LrAppealStatus.REVERSED, LrAppealStatus.WITHDRAWN] })
  @IsEnum(LrAppealStatus)
  status!: LrAppealStatus;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  resolution!: string;
}

export class ExtendDeadlineDto {
  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  newDueAt!: Date;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  reason!: string;
}

export class ProposeSuspensionDto {
  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(TEXT)
  reason!: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  startDate!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endDate?: Date;
}

export class ResolveSuspensionDto {
  @ApiProperty({ description: 'true = aprovar, false = rejeitar' })
  @IsBoolean()
  approve!: boolean;
}

export class ResolveProposalDto {
  @ApiProperty({ description: 'true = confirmar, false = rejeitar' })
  @IsBoolean()
  confirm!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @ApiPropertyOptional({
    description: 'Propostas de Assiduidade: início da suspensão (obrigatório ao confirmar)',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveFrom?: Date;

  @ApiPropertyOptional({ description: 'Fim da suspensão; omitido = início + duração da decisão' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveTo?: Date;
}
