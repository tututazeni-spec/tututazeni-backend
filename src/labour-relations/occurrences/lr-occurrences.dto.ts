// src/labour-relations/occurrences/lr-occurrences.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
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
  LrOccurrenceStatus,
  LrParticipantKind,
  LrSeverity,
  LrTriageDecision,
} from '@prisma/client';

export class CreateOccurrenceTypeDto {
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

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;
}

export class UpdateOccurrenceTypeDto extends PartialType(CreateOccurrenceTypeDto) {}

export class ParticipantInputDto {
  @ApiProperty({ enum: LrParticipantKind })
  @IsEnum(LrParticipantKind)
  kind!: LrParticipantKind;

  @ApiPropertyOptional({ description: 'Colaborador interno. Alternativa a externalName.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @ApiPropertyOptional({ description: 'Pessoa externa (nome livre).' })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  externalName?: string;

  @ApiPropertyOptional({ description: 'Depoimento/declaração, em linguagem factual.' })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  statement?: string;
}

export class CreateOccurrenceDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  typeId!: string;

  @ApiProperty({ description: 'Data e hora dos factos (ISO, UTC).' })
  @Type(() => Date)
  @IsDate()
  occurredAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional({ description: 'Por omissão, o departamento de quem regista.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({ enum: LrSeverity })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;

  @ApiProperty({ description: 'Descrição factual e objetiva, sem juízos de valor.' })
  @IsString()
  @MinLength(10)
  @MaxLength(10000)
  description!: string;

  @ApiPropertyOptional({ type: [ParticipantInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ParticipantInputDto)
  participants?: ParticipantInputDto[];
}

export class ListOccurrencesQueryDto {
  @ApiPropertyOptional({ enum: LrOccurrenceStatus })
  @IsOptional()
  @IsEnum(LrOccurrenceStatus)
  status?: LrOccurrenceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  typeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({ enum: LrSeverity })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number;
}

export class TriageOccurrenceDto {
  @ApiProperty({ enum: LrTriageDecision })
  @IsEnum(LrTriageDecision)
  decision!: LrTriageDecision;

  @ApiProperty({ description: 'Fundamentação da decisão (fica auditada).' })
  @IsString()
  @MinLength(5)
  @MaxLength(5000)
  notes!: string;

  @ApiPropertyOptional({ enum: LrSeverity, description: 'Reclassificação de gravidade.' })
  @IsOptional()
  @IsEnum(LrSeverity)
  severity?: LrSeverity;
}

export class ResolveOccurrenceDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(5000)
  notes!: string;
}

export class VoidOccurrenceDto {
  @ApiProperty({ description: 'Anular exige motivo; o registo nunca é apagado.' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}

export class CreateFollowUpDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(5000)
  action!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  responsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueDate?: Date;
}

export class UpdateFollowUpDto {
  @ApiPropertyOptional({ description: 'Marca o seguimento como concluído.' })
  @IsOptional()
  @IsBoolean()
  done?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  outcome?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueDate?: Date;
}

export class CreateLinkDto {
  @ApiProperty({
    example: 'CONFLICT',
    description: 'Tipo do registo ligado (livre, ex.: SAFETY_INCIDENT).',
  })
  @IsString()
  @Matches(/^[A-Z_]{2,40}$/)
  targetType!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  targetId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
