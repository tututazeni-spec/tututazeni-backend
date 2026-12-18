// src/attendance/time-clock/time-clock.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AttEntrySource, AttEntryType, AttRequestStatus } from '@prisma/client';

export class PunchDto {
  @ApiPropertyOptional({
    enum: AttEntryType,
    description: 'Se omitido, assume-se a próxima marcação válida.',
  })
  @IsOptional()
  @IsEnum(AttEntryType)
  type?: AttEntryType;
  @ApiPropertyOptional({ enum: ['WEB', 'MOBILE', 'QR'] })
  @IsOptional()
  @IsIn(['WEB', 'MOBILE', 'QR'])
  source?: 'WEB' | 'MOBILE' | 'QR';
  @ApiPropertyOptional({ description: 'QR do local: id do terminal lido pelo colaborador.' })
  @IsOptional()
  @IsString()
  deviceId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
  @ApiPropertyOptional() @IsOptional() @IsLatitude() latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() longitude?: number;
  @ApiPropertyOptional({
    description: 'O colaborador autorizou a recolha da localização nesta marcação.',
  })
  @IsOptional()
  @IsBoolean()
  consentGeo?: boolean;
  @ApiPropertyOptional({ description: 'Marcação feita sem rede: hora original (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;
  @ApiPropertyOptional({ description: 'true quando a marcação vem da fila offline.' })
  @IsOptional()
  @IsBoolean()
  offline?: boolean;
}

export class ManualEntryDto {
  @ApiProperty() @IsInt() userId!: number;
  @ApiProperty({ enum: AttEntryType }) @IsEnum(AttEntryType) type!: AttEntryType;
  @ApiProperty({ description: 'Instante da marcação (ISO 8601).' })
  @IsDateString()
  occurredAt!: string;
  @ApiProperty({ description: 'Motivo obrigatório.' }) @IsString() @MaxLength(500) reason!: string;
}

export class BulkManualDto {
  @ApiProperty({ type: [ManualEntryDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => ManualEntryDto)
  items!: ManualEntryDto[];
}

export class DevicePunchDto {
  @ApiProperty({ description: 'Número de colaborador (User.employeeNumber).' })
  @IsString()
  @MaxLength(60)
  employeeNumber!: string;
  @ApiPropertyOptional({ enum: AttEntryType })
  @IsOptional()
  @IsEnum(AttEntryType)
  type?: AttEntryType;
  @ApiPropertyOptional({ description: 'Hora lida pelo terminal (ISO 8601); por omissão, agora.' })
  @IsOptional()
  @IsDateString()
  occurredAt?: string;
}

export class ImportEntriesDto {
  @ApiProperty({
    description:
      'CSV: employeeNumber,timestamp[,type] (timestamp ISO ou «AAAA-MM-DD HH:mm» no fuso do tenant).',
  })
  @IsString()
  @MaxLength(2_000_000)
  csv!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() deviceId?: string;
}

export class CreateDeviceDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional({ enum: ['QR', 'BIOMETRIC', 'TERMINAL'] })
  @IsOptional()
  @IsIn(['QR', 'BIOMETRIC', 'TERMINAL'])
  kind?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) location?: string;
}

export class CorrectionRequestDto {
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() date!: string;
  @ApiProperty({ enum: ['ADD', 'CHANGE', 'VOID'] }) @IsIn(['ADD', 'CHANGE', 'VOID']) action!:
    'ADD' | 'CHANGE' | 'VOID';
  @ApiPropertyOptional({ description: 'Marcação a alterar/anular (CHANGE/VOID).' })
  @IsOptional()
  @IsString()
  entryId?: string;
  @ApiPropertyOptional({ enum: AttEntryType })
  @IsOptional()
  @IsEnum(AttEntryType)
  proposedType?: AttEntryType;
  @ApiPropertyOptional({ description: 'Hora proposta (ISO 8601).' })
  @IsOptional()
  @IsDateString()
  proposedAt?: string;
  @ApiProperty({ description: 'Justificação do pedido.' })
  @IsString()
  @MaxLength(500)
  reason!: string;
}

export class DecideDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class CorrectionQueryDto {
  @ApiPropertyOptional({ enum: AttRequestStatus })
  @IsOptional()
  @IsEnum(AttRequestStatus)
  status?: AttRequestStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class DayBoardQueryDto {
  @ApiPropertyOptional({ example: '2027-01-04', description: 'Dia (por omissão, hoje).' })
  @IsOptional()
  @IsDateString()
  date?: string;
  @ApiPropertyOptional({ enum: ['ALL', 'WORKING', 'ABSENT', 'PENDING'] })
  @IsOptional()
  @IsIn(['ALL', 'WORKING', 'ABSENT', 'PENDING'])
  filter?: 'ALL' | 'WORKING' | 'ABSENT' | 'PENDING';
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}

export class EntriesQueryDto {
  @ApiPropertyOptional({ description: 'Colaborador (por omissão, o próprio).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;
  @ApiPropertyOptional({ example: '2027-01-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-01-31' }) @IsOptional() @IsDateString() to?: string;
}

export class SourceFilterDto {
  @ApiPropertyOptional({ enum: AttEntrySource })
  @IsOptional()
  @IsEnum(AttEntrySource)
  source?: AttEntrySource;
}
