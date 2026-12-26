// src/recruitment/applications/applications.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RecruitmentApplicationStatus, RecruitmentPriority } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export class ApplicationAnswerDto {
  @ApiProperty()
  @IsString()
  @MaxLength(300)
  question!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(1000)
  answer!: string;
}

export class CreateApplicationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  candidateId!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  vacancyId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  coverLetter?: string;

  @ApiPropertyOptional({ type: [ApplicationAnswerDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => ApplicationAnswerDto)
  answers?: ApplicationAnswerDto[];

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
}

export class ApplicationQueryDto extends BaseFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vacancyId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  stageId?: string;

  @ApiPropertyOptional({ enum: RecruitmentApplicationStatus })
  @IsOptional()
  @IsEnum(RecruitmentApplicationStatus)
  status?: RecruitmentApplicationStatus;

  @ApiPropertyOptional({ description: 'Pesquisa por nome ou e-mail do candidato.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Pontuação mínima (0–100).' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  minScore?: number;

  @ApiPropertyOptional({ description: 'Só candidaturas paradas além do SLA.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  stalled?: boolean;
}

export class BoardQueryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  vacancyId!: string;
}

export class MoveApplicationDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  stageId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RejectApplicationDto {
  @ApiProperty({ description: 'Motivo obrigatório.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @ApiPropertyOptional({ description: 'Enviar e-mail ao candidato.' })
  @IsOptional()
  @IsBoolean()
  notifyCandidate?: boolean;
}

export class StatusReasonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class SetScoreDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  score!: number;
}

export class AddNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  body!: string;

  @ApiPropertyOptional({ default: true, description: 'Privada: só o autor e o RH a veem.' })
  @IsOptional()
  @IsBoolean()
  isPrivate?: boolean;
}

export class BulkMoveDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids!: string[];

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  stageId!: string;
}

export class BulkRejectDto extends RejectApplicationDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  ids!: string[];
}
