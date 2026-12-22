// src/integrations/int.dto.ts
// DTOs do módulo 19. Validação estrita (whitelist global do ValidationPipe) e limites de tamanho
// (§10: limitar payloads) — listas com ArrayMaxSize, textos com MaxLength.
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
}

// ─── 19.4 Conectores ──────────────────────────────────────────────────────
export class CreateConnectorDto {
  @IsString() @MaxLength(60) code!: string;
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsIn(['INNOVA', 'EXTERNAL', 'MANUAL']) conflictPolicy?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(10080) syncFrequencyMinutes?: number;
}

export class UpdateConnectorDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsIn(['INNOVA', 'EXTERNAL', 'MANUAL']) conflictPolicy?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(5) @Max(10080) syncFrequencyMinutes?: number;
}

export class ConnectorListQueryDto {
  @IsOptional() @IsString() @MaxLength(20) category?: string;
}

// ─── 19.12 Sincronização ──────────────────────────────────────────────────
export class SyncJobsQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() connectorId?: string;
  @IsOptional() @IsIn(['PENDING', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED']) status?: string;
  @IsOptional() @IsDateString() from?: string;
  @IsOptional() @IsDateString() to?: string;
}

export class CreateSyncJobDto {
  @IsUUID() connectorId!: string;
  @IsIn(['PUSH', 'PULL']) direction!: string;
  @IsString() @MaxLength(40) entity!: string;
  @IsOptional() @IsObject() params?: Record<string, unknown>;
}

export class RetryJobDto {
  @IsOptional() @IsBoolean() onlyFailed?: boolean;
}

export class MappingDto {
  @IsUUID() connectorId!: string;
  @IsString() @MaxLength(40) entity!: string;
  @IsString() @MaxLength(80) internalId!: string;
  @IsString() @MaxLength(160) externalId!: string;
}

export class MappingQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() connectorId?: string;
  @IsOptional() @IsString() @MaxLength(40) entity?: string;
}

export class ResolveErrorDto {
  @IsOptional() @IsBoolean() resolved?: boolean;
}

// ─── 19.6 Bancária ────────────────────────────────────────────────────────
export class CreateBatchDto {
  @Type(() => Number) @IsInt() @Min(1) payrollRunId!: number;
  @IsOptional() @IsUUID() connectorId?: string;
  @IsOptional() @IsString() @MaxLength(60) reference?: string;
}

export class ImportReturnDto {
  /** CSV do banco: `referencia;estado;motivo` (referência = código da linha do lote). */
  @IsString() @MaxLength(2_000_000) content!: string;
}

export class BatchQueryDto extends PageQueryDto {
  @IsOptional()
  @IsIn(['DRAFT', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIAL', 'REJECTED'])
  status?: string;
}

// ─── 19.5 Financeira ──────────────────────────────────────────────────────
export class PostingsQueryDto {
  @Type(() => Number) @IsInt() @Min(1) payrollRunId!: number;
  @IsOptional() @IsUUID() connectorId?: string;
}

// ─── 19.7 E-mail ──────────────────────────────────────────────────────────
export class TestSendDto {
  @IsEmail() @MaxLength(200) to!: string;
}

export class SuppressionDto {
  @IsEmail() @MaxLength(200) email!: string;
  @IsOptional() @IsIn(['BOUNCE', 'UNSUBSCRIBE', 'MANUAL']) reason?: string;
}

// ─── 19.11 Biometria ──────────────────────────────────────────────────────
export class CreateDeviceDto {
  @IsString() @MinLength(2) @MaxLength(120) name!: string;
  @IsIn(['ZKTECO', 'HIKVISION', 'SUPREMA', 'OTHER']) brand!: string;
  @IsString() @MinLength(3) @MaxLength(80) serialNumber!: string;
  @IsOptional() @IsString() @MaxLength(60) facilityId?: string;
  @IsOptional() @IsIn(['PUSH', 'PULL', 'LOCAL_AGENT']) mode?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
}

export class UpdateDeviceDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(60) facilityId?: string;
  @IsOptional() @IsIn(['PUSH', 'PULL', 'LOCAL_AGENT']) mode?: string;
  @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class UserMapDto {
  @IsUUID() deviceId!: string;
  @IsString() @MaxLength(60) deviceUserId!: string;
  @Type(() => Number) @IsInt() @Min(1) userId!: number;
}

export class UserMapQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() deviceId?: string;
}

export class RawEventDto {
  @IsString() @MaxLength(60) @Matches(/^[\w.\-@]+$/) userId!: string;
  @IsDateString() timestamp!: string;
  @IsOptional() @IsIn(['IN', 'OUT', 'UNKNOWN']) type?: string;
}

export class IngestEventsDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RawEventDto)
  events!: RawEventDto[];
}

export class UnmatchedQueryDto extends PageQueryDto {
  @IsOptional() @IsUUID() deviceId?: string;
}

// ─── 19.8 Calendário ──────────────────────────────────────────────────────
export class CreateFeedDto {
  @IsOptional() @IsIn(['MINE', 'COMPANY']) scope?: string;
}

// ─── 19.9 LMS ─────────────────────────────────────────────────────────────
export class LmsResultItemDto {
  @IsString() @MaxLength(160) externalUserId!: string;
  @IsString() @MaxLength(160) externalCourseId!: string;
  @IsIn(['COMPLETED', 'IN_PROGRESS', 'FAILED']) status!: string;
  @IsOptional() @Type(() => Number) score?: number;
  @IsOptional() @IsDateString() completedAt?: string;
}

export class LmsResultsDto {
  @IsOptional() @IsUUID() connectorId?: string;
  @IsArray()
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => LmsResultItemDto)
  results!: LmsResultItemDto[];
}

export class XapiStatementsDto {
  @IsOptional() @IsUUID() connectorId?: string;
  @IsArray() @ArrayMaxSize(500) @IsObject({ each: true }) statements!: Record<string, unknown>[];
}

// ─── 19.10 BI ─────────────────────────────────────────────────────────────
export class BiQueryDto {
  @IsOptional() @IsIn(['json', 'csv']) format?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}$/) to?: string;
}

// ─── 19.1 API ─────────────────────────────────────────────────────────────
export class UsageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(90) days?: number;
}
