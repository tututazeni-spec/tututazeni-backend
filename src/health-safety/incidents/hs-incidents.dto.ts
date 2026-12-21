// src/health-safety/incidents/hs-incidents.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDate,
  IsEnum,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  HsActionStatus,
  HsCauseFactor,
  HsCauseLevel,
  HsIncidentKind,
  HsIncidentPersonRole,
  HsIncidentStatus,
  HsInvestigationMethod,
  HsNotificationStatus,
  HsRiskLevel,
  HsSickLeaveStatus,
} from '@prisma/client';

export class IncidentPersonDto {
  @ApiProperty({ enum: HsIncidentPersonRole })
  @IsEnum(HsIncidentPersonRole)
  role!: HsIncidentPersonRole;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  externalName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  statement?: string;
}

export class CreateIncidentDto {
  @ApiProperty({ enum: HsIncidentKind })
  @IsEnum(HsIncidentKind)
  kind!: HsIncidentKind;

  @ApiProperty({ description: 'Data e hora (ISO, UTC).' })
  @Type(() => Date)
  @IsDate()
  occurredAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiProperty({ description: 'Registo factual e objetivo.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000)
  description!: string;

  @ApiPropertyOptional({ enum: HsRiskLevel })
  @IsOptional()
  @IsEnum(HsRiskLevel)
  severity?: HsRiskLevel;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  immediateMeasures?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  equipment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  activity?: string;

  @ApiPropertyOptional({ type: [IncidentPersonDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => IncidentPersonDto)
  people?: IncidentPersonDto[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Fotos carregadas em /uploads (HS_EVIDENCE).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  photoFileIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsLatitude()
  @Type(() => Number)
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLongitude()
  @Type(() => Number)
  longitude?: number;
}

export class UpdateIncidentDto {
  @ApiPropertyOptional({ enum: HsIncidentKind })
  @IsOptional()
  @IsEnum(HsIncidentKind)
  kind?: HsIncidentKind;

  @ApiPropertyOptional({ enum: HsRiskLevel })
  @IsOptional()
  @IsEnum(HsRiskLevel)
  severity?: HsRiskLevel;

  @ApiPropertyOptional({ description: 'Natureza da lesão (lista controlada).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  injuryNature?: string;

  @ApiPropertyOptional({ description: 'Parte do corpo afetada (lista controlada).' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bodyPart?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  materialAgent?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  activity?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  equipment?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3650)
  lostDays?: number;

  @ApiPropertyOptional({ description: 'Custo (Decimal, string).' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'Custo inválido.' })
  cost?: string;

  @ApiPropertyOptional({ enum: HsSickLeaveStatus })
  @IsOptional()
  @IsEnum(HsSickLeaveStatus)
  sickLeave?: HsSickLeaveStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  returnedAt?: Date;

  @ApiPropertyOptional({ description: 'Restrições temporárias genéricas após o regresso.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  restrictionsNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  immediateMeasures?: string;
}

export class AdvanceIncidentDto {
  @ApiProperty({ enum: HsIncidentStatus })
  @IsEnum(HsIncidentStatus)
  status!: HsIncidentStatus;
}

export class UpsertInvestigationDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  responsibleId!: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  teamIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueAt?: Date;

  @ApiPropertyOptional({ enum: HsInvestigationMethod })
  @IsOptional()
  @IsEnum(HsInvestigationMethod)
  method?: HsInvestigationMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(8000)
  summary?: string;
}

export class AddCauseDto {
  @ApiProperty({ enum: HsCauseLevel })
  @IsEnum(HsCauseLevel)
  level!: HsCauseLevel;

  @ApiProperty({ enum: HsCauseFactor })
  @IsEnum(HsCauseFactor)
  factor!: HsCauseFactor;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;
}

export class UpdateNotificationDto {
  @ApiProperty({ enum: HsNotificationStatus })
  @IsEnum(HsNotificationStatus)
  status!: HsNotificationStatus;

  @ApiPropertyOptional({ description: 'Referência/n.º do comprovativo.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reference?: string;

  @ApiPropertyOptional({ description: 'Comprovativo carregado em /uploads (HS_EVIDENCE).' })
  @IsOptional()
  @IsString()
  proofFileId?: string;
}

export class CreateActionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  incidentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  findingId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  hazardId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  responsibleId!: number;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  dueAt!: Date;
}

export class UpdateActionDto {
  @ApiPropertyOptional({ enum: HsActionStatus })
  @IsOptional()
  @IsEnum(HsActionStatus)
  status?: HsActionStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  responsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  dueAt?: Date;

  @ApiPropertyOptional({ description: 'Evidência de conclusão (texto).' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  evidenceNote?: string;

  @ApiPropertyOptional({ description: 'Evidência carregada em /uploads (HS_EVIDENCE).' })
  @IsOptional()
  @IsString()
  evidenceFileId?: string;

  @ApiPropertyOptional({ description: 'Verificação de eficácia (exigida para passar a VERIFIED).' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  effectivenessNote?: string;
}

export class ListIncidentsQueryDto {
  @ApiPropertyOptional({ enum: HsIncidentStatus })
  @IsOptional()
  @IsEnum(HsIncidentStatus)
  status?: HsIncidentStatus;

  @ApiPropertyOptional({ enum: HsIncidentKind })
  @IsOptional()
  @IsEnum(HsIncidentKind)
  kind?: HsIncidentKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;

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

  @ApiPropertyOptional({ description: 'true = só os meus' })
  @IsOptional()
  @IsString()
  mine?: string;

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

export class ListActionsQueryDto {
  @ApiPropertyOptional({ enum: HsActionStatus })
  @IsOptional()
  @IsEnum(HsActionStatus)
  status?: HsActionStatus;

  @ApiPropertyOptional({ description: 'true = só em atraso' })
  @IsOptional()
  @IsString()
  overdue?: string;

  @ApiPropertyOptional({ description: 'true = só as minhas' })
  @IsOptional()
  @IsString()
  mine?: string;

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

export class UpdateIncidentPartialDto extends PartialType(UpdateIncidentDto) {}
