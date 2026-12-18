// src/compliance/incidents/incidents.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { RiskLevel, SecurityIncidentStatus } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export const REPORT_TYPES = ['DATA_BREACH', 'POLICY_BREACH', 'FRAUD', 'OTHER'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

/** O colaborador indica uma gravidade provisória; a CRÍTICA só a atribui quem trata o incidente. */
export const REPORT_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;

export class ReportIncidentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  description!: string;

  @ApiProperty({ enum: REPORT_TYPES })
  @IsIn(REPORT_TYPES)
  type!: ReportType;

  @ApiPropertyOptional({ enum: REPORT_SEVERITIES, default: 'MEDIUM' })
  @IsOptional()
  @IsIn(REPORT_SEVERITIES)
  severity?: (typeof REPORT_SEVERITIES)[number];

  @ApiPropertyOptional({ description: 'Quando se detectou (por omissão, agora).' })
  @IsOptional()
  @IsDateString()
  detectedAt?: string;

  @ApiPropertyOptional({ description: 'Anónimo: não se guarda quem reportou.' })
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;
}

export class AssessIncidentDto {
  @ApiPropertyOptional({ description: 'O incidente envolve dados pessoais (violação de dados)?' })
  @IsOptional()
  @IsBoolean()
  personalDataBreach?: boolean;

  @ApiPropertyOptional({ description: 'Há obrigação de notificar a autoridade (APD)?' })
  @IsOptional()
  @IsBoolean()
  authorityNotifyRequired?: boolean;

  @ApiPropertyOptional({ description: 'Quando a autoridade foi notificada.' })
  @IsOptional()
  @IsDateString()
  authorityNotifiedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  authorityReference?: string;

  @ApiPropertyOptional({ description: 'Quando os titulares foram informados.' })
  @IsOptional()
  @IsDateString()
  subjectsNotifiedAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  correctiveActions?: string;
}

export class IncidentQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: SecurityIncidentStatus })
  @IsOptional()
  @IsEnum(SecurityIncidentStatus)
  status?: SecurityIncidentStatus;

  @ApiPropertyOptional({ enum: RiskLevel })
  @IsOptional()
  @IsEnum(RiskLevel)
  severity?: RiskLevel;

  @ApiPropertyOptional({ description: 'true = só violações de dados pessoais.' })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @Type(() => Boolean)
  personalDataBreach?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}
