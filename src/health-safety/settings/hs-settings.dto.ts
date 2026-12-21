// src/health-safety/settings/hs-settings.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HsIncidentKind, HsStaffRole } from '@prisma/client';

export class UpdateHsSettingsDto {
  @ApiPropertyOptional({
    type: [Number],
    description: 'Antecedência (dias) dos alertas de validade.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(6)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(365, { each: true })
  expiryAlertDays?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(10)
  riskScaleSize?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  riskMediumFrom?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  riskHighFrom?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  riskCriticalFrom?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Horas estimadas por colaborador/mês (sem Assiduidade).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(400)
  estimatedHoursPerWorkerMonth?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(100)
  wellbeingMinGroupSize?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  blockUntrainedAssignment?: boolean;

  @ApiPropertyOptional({
    description:
      'Modelo do motor de Processos que aprova as políticas. Vazio/null = aprovação direta por Admin/RH.',
    nullable: true,
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  policyApprovalProcessId?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireHealthConsent?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1200)
  retentionMonths?: number | null;

  @ApiPropertyOptional({
    description: 'Metas dos indicadores (semáforo): { frequencyRate, severityRate, ... }',
  })
  @IsOptional()
  @IsObject()
  kpiTargets?: Record<string, number>;
}

export class CreateStaffDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty({ enum: HsStaffRole })
  @IsEnum(HsStaffRole)
  role!: HsStaffRole;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  licenceNo?: string;
}

export class CreateProviderDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ example: 'Clínica' })
  @IsString()
  @MaxLength(60)
  kind!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  contactName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  contractRef?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  contractEnd?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateProviderDto extends PartialType(CreateProviderDto) {}

export class CreateNotifiableEntityDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ example: 'Seguro' })
  @IsString()
  @MaxLength(60)
  kind!: string;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Prazo legal (horas). Vazio = por configurar.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(8760)
  deadlineHours?: number | null;

  @ApiPropertyOptional({ enum: HsIncidentKind, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(HsIncidentKind, { each: true })
  incidentKinds?: HsIncidentKind[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateNotifiableEntityDto extends PartialType(CreateNotifiableEntityDto) {}
