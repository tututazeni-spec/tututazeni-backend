// src/administration/adm.dto.ts
// DTOs do módulo 20 (class-validator + Swagger). Textos de erro vêm do class-validator; as regras
// de negócio (ciclos, unicidade, imutabilidade) ficam nos serviços.
import { PLATFORM_CURRENCIES } from '../settings/currencies';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { UnitType } from '@prisma/client';
import { IsAllowedFileUrl } from '../common/validators/is-allowed-file-url.validator';
import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_TYPES,
  TEMPLATE_KINDS,
  TEMPLATE_LOCALES,
  TRANSFER_ENTITIES,
} from './adm.constants';

const NIF = /^[A-Za-z0-9]{8,20}$/;

export class PageQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) search?: string;
}

// ─── 20.1 Empresas ────────────────────────────────────────────────────────
export class CreateCompanyDto {
  @ApiProperty({ example: 'EMPRESA_XYZ' })
  @IsString()
  @Matches(/^[A-Z0-9_]{3,40}$/, { message: 'O código usa só maiúsculas, números e _ (3 a 40).' })
  tenantCode!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) tenantName!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(NIF, { message: 'NIF inválido.' })
  nif?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) sector?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) defaultTimezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(PLATFORM_CURRENCIES) defaultCurrency?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['pt', 'en', 'fr']) defaultLanguage?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() parentTenantId?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() contactEmail?: string;
}

export class UpdateCompanyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  tenantName?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(NIF, { message: 'NIF inválido.' })
  nif?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) sector?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() contactEmail?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) website?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) defaultTimezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(PLATFORM_CURRENCIES) defaultCurrency?: string;
  @ApiPropertyOptional() @IsOptional() @IsIn(['pt', 'en', 'fr']) defaultLanguage?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(400)
  @IsAllowedFileUrl()
  logoUrl?: string;
  @ApiPropertyOptional({ description: 'Só Super Admin.' })
  @IsOptional()
  @IsString()
  parentTenantId?: string;
}

export class CompanyStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED', 'CLOSED'] })
  @IsIn(['ACTIVE', 'SUSPENDED', 'CLOSED'])
  status!: 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(400) reason!: string;
}

// ─── 20.3 Unidades organizacionais ────────────────────────────────────────
export class CreateOrgUnitDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{2,30}$/, { message: 'Código inválido.' })
  code!: string;
  @ApiProperty({ enum: UnitType }) @IsIn(Object.values(UnitType)) type!: UnitType;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() parentId?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() managerId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() facilityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
}

export class UpdateOrgUnitDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(160) name?: string;
  @ApiPropertyOptional({ enum: UnitType })
  @IsOptional()
  @IsIn(Object.values(UnitType))
  type?: UnitType;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Type(() => Number) @IsInt() parentId?:
    number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Type(() => Number) @IsInt() managerId?:
    number | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsString() facilityId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) province?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) country?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) address?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
}

// ─── 20.4 Localizações ────────────────────────────────────────────────────
export class CreateCountryDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Z]{2}$/, { message: 'Código ISO de 2 letras maiúsculas.' })
  code!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^(SADC|CPLP)(,(SADC|CPLP))?$/)
  bloc?: string;
}
export class CreateProvinceDto {
  @ApiProperty() @IsString() countryId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
}
export class CreateCityDto {
  @ApiProperty() @IsString() provinceId!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
}
export class FacilityDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiProperty({ enum: ['OFFICE', 'WAREHOUSE', 'FACTORY', 'TRAINING_ROOM', 'OTHER'] })
  @IsIn(['OFFICE', 'WAREHOUSE', 'FACTORY', 'TRAINING_ROOM', 'OTHER'])
  type!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() cityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(250) address?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

// ─── 20.5 / 20.6 Configurações ────────────────────────────────────────────
export class SettingValueDto {
  @ApiProperty({ description: 'Texto, número ou booleano conforme o parâmetro.' })
  @IsNotEmpty()
  value!: string | number | boolean;
}
export class ModuleActivationDto {
  @ApiProperty({ description: 'PermissionSubject (ex.: LMS, HR, PAYROLL).' })
  @IsString()
  subject!: string;
  @ApiProperty() @IsBoolean() enabled!: boolean;
}

// ─── 20.7 Formulários ─────────────────────────────────────────────────────
export class CreateFormDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) module?: string;
  @ApiProperty({ description: 'Esquema: { sections: [{ title, fields: [...] }] }' })
  @IsObject()
  schema!: Record<string, unknown>;
}
export class UpdateFormDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(160) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(40) module?: string;
  @ApiPropertyOptional() @IsOptional() @IsObject() schema?: Record<string, unknown>;
}
export class SubmitFormDto {
  @ApiProperty() @IsObject() answers!: Record<string, unknown>;
}

// ─── 20.8 Campos personalizados ───────────────────────────────────────────
export class CreateCustomFieldDto {
  @ApiProperty({ enum: CUSTOM_FIELD_ENTITIES })
  @IsIn(CUSTOM_FIELD_ENTITIES as readonly string[])
  entity!: string;
  @ApiProperty({ example: 'numero_cartao_refeicao' })
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,59}$/, {
    message: 'Identificador: minúsculas, números e _ (2 a 60), começando por letra.',
  })
  key!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(120) label!: string;
  @ApiProperty({ enum: CUSTOM_FIELD_TYPES })
  @IsIn(CUSTOM_FIELD_TYPES as readonly string[])
  type!: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sensitive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
}
export class UpdateCustomFieldDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) label?: string;
  @ApiPropertyOptional({ enum: CUSTOM_FIELD_TYPES })
  @IsOptional()
  @IsIn(CUSTOM_FIELD_TYPES as readonly string[])
  type?: string;
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  options?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() required?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() sensitive?: boolean;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) position?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class SetCustomValuesDto {
  @ApiProperty({ description: '{ chave: valor }' }) @IsObject() values!: Record<string, unknown>;
}

// ─── 20.9 Modelos ─────────────────────────────────────────────────────────
export class CreateTemplateDto {
  @ApiProperty({ enum: TEMPLATE_KINDS }) @IsIn(TEMPLATE_KINDS as readonly string[]) kind!: string;
  @ApiProperty({ example: 'CERT_CONCLUSAO_CURSO' })
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{2,59}$/, { message: 'Código: maiúsculas, números e _ (3 a 60).' })
  code!: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(160) name!: string;
  @ApiProperty({ enum: TEMPLATE_LOCALES })
  @IsIn(TEMPLATE_LOCALES as readonly string[])
  locale!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) subject?: string;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(100_000) body!: string;
  @ApiPropertyOptional({ description: 'Criar como modelo global (só Super Admin).' })
  @IsOptional()
  @IsBoolean()
  global?: boolean;
}
export class UpdateTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(160) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) subject?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(100_000) body?: string;
  @ApiPropertyOptional({ enum: ['ACTIVE', 'INACTIVE'] })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE'])
  status?: string;
}
export class PreviewTemplateDto {
  @ApiPropertyOptional({ description: 'Corpo ainda não gravado a pré-visualizar.' })
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  body?: string;
}

export class RenderTemplatePdfDto {
  @ApiPropertyOptional({
    description:
      'Valores reais das variáveis permitidas (ex.: user.fullName, certificate.code). Sem isto o PDF sai com dados de exemplo.',
  })
  @IsOptional()
  @IsObject()
  values?: Record<string, string>;
}

// ─── 20.10 Importação / exportação ────────────────────────────────────────
export class ImportValidateDto {
  @ApiProperty({ enum: TRANSFER_ENTITIES })
  @IsIn(TRANSFER_ENTITIES as readonly string[])
  entity!: string;
  @ApiProperty({ enum: ['CSV', 'XLSX'] }) @IsIn(['CSV', 'XLSX']) format!: 'CSV' | 'XLSX';
  @ApiProperty({ description: 'CSV: texto. XLSX: base64.' })
  @IsString()
  @IsNotEmpty()
  content!: string;
  @ApiProperty({ enum: ['SKIP', 'UPDATE'], description: 'O que fazer com registos já existentes.' })
  @IsIn(['SKIP', 'UPDATE'])
  mode!: 'SKIP' | 'UPDATE';
  @ApiPropertyOptional({ description: 'Mapeamento coluna do ficheiro → coluna do modelo.' })
  @IsOptional()
  @IsObject()
  mapping?: Record<string, string>;
}
export class ExportDto {
  @ApiProperty({ enum: TRANSFER_ENTITIES })
  @IsIn(TRANSFER_ENTITIES as readonly string[])
  entity!: string;
  @ApiProperty({ enum: ['CSV', 'XLSX'] }) @IsIn(['CSV', 'XLSX']) format!: 'CSV' | 'XLSX';
}

// ─── 20.11 Versões ────────────────────────────────────────────────────────
class ReleaseNotesDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) pt?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) en?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) fr?: string;
}
export class CreateReleaseDto {
  @ApiProperty({ example: '1.4.0' })
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/, { message: 'Use o formato MAJOR.MINOR.PATCH (ex.: 1.4.0).' })
  version!: string;
  @ApiPropertyOptional({ enum: ['STABLE', 'BETA'] })
  @IsOptional()
  @IsIn(['STABLE', 'BETA'])
  channel?: string;
  @ApiProperty({ type: ReleaseNotesDto }) @IsObject() notes!: ReleaseNotesDto;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/)
  minAppVersion?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() maintenanceStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() maintenanceEnd?: string;
}
export class UpdateReleaseDto {
  @ApiPropertyOptional({ type: ReleaseNotesDto }) @IsOptional() @IsObject() notes?: ReleaseNotesDto;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Matches(/^\d+\.\d+\.\d+$/)
  minAppVersion?: string;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() maintenanceStart?:
    string | null;
  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsDateString() maintenanceEnd?:
    string | null;
}
export class FeatureFlagDto {
  @ApiProperty()
  @IsString()
  @Matches(/^[a-z][a-z0-9._-]{2,60}$/, {
    message: 'Chave: minúsculas, números, ponto, hífen ou _.',
  })
  key!: string;
  @ApiPropertyOptional({ description: 'Vazio = global.' })
  @IsOptional()
  @IsString()
  tenantId?: string;
  @ApiProperty() @IsBoolean() enabled!: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  rollout?: number;
}
