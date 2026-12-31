// src/roi-impact/roi-impact.dto.ts
import {
  IsOptional,
  IsInt,
  IsNumber,
  IsDateString,
  IsString,
  IsBoolean,
  IsEnum,
  IsArray,
  IsObject,
  ValidateNested,
  ArrayMaxSize,
  MaxLength,
  MinLength,
  Min,
  Max,
  ValidateIf,
  IsNotEmpty,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, Transform } from 'class-transformer';
import {
  RoiInitiativeType,
  RoiAnalysisStatus,
  RoiBenefitType,
  ImpactSubjectType,
  ImpactCategory,
  RoiModelStatus,
  CostCategory,
  CostSubCategory,
  KpiCategory,
  KpiFrequency,
  KpiDefinitionStatus,
  CorrelationType,
  BenchmarkType,
} from '@prisma/client';

export {
  RoiInitiativeType,
  RoiAnalysisStatus,
  RoiBenefitType,
  ImpactSubjectType,
  ImpactCategory,
  RoiModelStatus,
  CostCategory,
  CostSubCategory,
  KpiCategory,
  KpiFrequency,
  KpiDefinitionStatus,
  CorrelationType,
  BenchmarkType,
};

export enum RoiConfidence {
  HIGH = 'HIGH',
  MEDIUM = 'MEDIUM',
  LOW = 'LOW',
}

export class RoiFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) courseId?: number;
}

export class CalculateRoiDto {
  @ApiPropertyOptional({ default: 200 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costPerEnrollment?: number;
  @ApiPropertyOptional({ default: 500 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  benefitPerCompletion?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() avgSalaryPerDay?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

export class WhatIfDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsNumber()
  @Min(0)
  @Max(100)
  targetCompletionRate!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) targetEnrollments?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) costPerEnrollment?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) benefitPerCompletion?: number;
}

// ─────────────────────────────────────────────────────────────────
// ROI DA FORMAÇÃO — "Nova Análise de ROI" (docs/roi-impact.md §2)
// ─────────────────────────────────────────────────────────────────

export class RoiAnalysisFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  @ApiPropertyOptional({ enum: RoiAnalysisStatus })
  @IsOptional()
  @IsEnum(RoiAnalysisStatus)
  status?: RoiAnalysisStatus;
}

// Etapa 1 — Identificação
export class CreateRoiAnalysisDto {
  @ApiProperty()
  @IsString({ message: 'O nome da análise: valor inválido.' })
  @MaxLength(200, { message: 'O nome da análise: máximo de 200 caracteres.' })
  name!: string;
  @ApiProperty({ enum: RoiInitiativeType })
  @IsEnum(RoiInitiativeType, { message: 'O tipo de iniciativa: valor inválido.' })
  initiativeType!: RoiInitiativeType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'A iniciativa: indique um número válido.' })
  @Type(() => Number)
  initiativeId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O departamento: indique um número válido.' })
  @Type(() => Number)
  departmentId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'A unidade: valor inválido.' })
  @MaxLength(120, { message: 'A unidade: máximo de 120 caracteres.' })
  unit?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O responsável: indique um número válido.' })
  @Type(() => Number)
  responsibleId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({}, { message: 'O início do período de referência: data inválida.' })
  referencePeriodStart?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({}, { message: 'O fim do período de referência: data inválida.' })
  referencePeriodEnd?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O período de medição: indique um número válido.' })
  @Min(1, { message: 'O período de medição: o valor mínimo é 1.' })
  measurementPeriodDays?: number;
}

// Item de um dos três tipos de custo (escolhido da lista ou escrito à mão)
export class RoiCostItemDto {
  @ApiProperty({ enum: CostCategory })
  @IsEnum(CostCategory, { message: 'O tipo de custo: valor inválido.' })
  category!: CostCategory;
  @ApiProperty()
  @IsString({ message: 'O nome do item de custo: valor inválido.' })
  @MinLength(1, { message: 'O nome do item de custo: preenchimento obrigatório.' })
  @MaxLength(200, { message: 'O nome do item de custo: máximo de 200 caracteres.' })
  label!: string;
  @ApiProperty()
  @IsNumber({}, { message: 'O valor do item de custo: indique um número válido.' })
  @Min(0, { message: 'O valor do item de custo: o valor mínimo é 0.' })
  amount!: number;
}

// Etapas 2–4 — Custos, Benefícios esperados, Metodologia (edição incremental)
export class UpdateRoiAnalysisDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'O nome da análise: valor inválido.' })
  @MaxLength(200, { message: 'O nome da análise: máximo de 200 caracteres.' })
  name?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O departamento: indique um número válido.' })
  @Type(() => Number)
  departmentId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'A unidade: valor inválido.' })
  @MaxLength(120, { message: 'A unidade: máximo de 120 caracteres.' })
  unit?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O responsável: indique um número válido.' })
  @Type(() => Number)
  responsibleId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({}, { message: 'O início do período de referência: data inválida.' })
  referencePeriodStart?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({}, { message: 'O fim do período de referência: data inválida.' })
  referencePeriodEnd?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O período de medição: indique um número válido.' })
  @Min(1, { message: 'O período de medição: o valor mínimo é 1.' })
  measurementPeriodDays?: number;

  // Etapa 2 — Custos
  // `null` limpa o total (todos os itens desse tipo foram desmarcados)
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'Os custos diretos: indique um número válido.' })
  @Min(0, { message: 'Os custos diretos: o valor mínimo é 0.' })
  costDirect?: number | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'Os custos indiretos: indique um número válido.' })
  @Min(0, { message: 'Os custos indiretos: o valor mínimo é 0.' })
  costIndirect?: number | null;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'Os custos de oportunidade: indique um número válido.' })
  @Min(0, { message: 'Os custos de oportunidade: o valor mínimo é 0.' })
  costOpportunity?: number | null;
  // Máximo de 15 itens por tipo × 3 tipos
  @ApiPropertyOptional({ type: [RoiCostItemDto] })
  @IsOptional()
  @IsArray({ message: 'A lista de itens de custo: valor inválido.' })
  @ArrayMaxSize(45, { message: 'A lista de itens de custo: máximo de 45 itens.' })
  @ValidateNested({ each: true, message: 'A lista de itens de custo: valor inválido.' })
  @Type(() => RoiCostItemDto)
  costItems?: RoiCostItemDto[];

  // Etapa 3 — Benefícios esperados
  @ApiPropertyOptional({ enum: RoiBenefitType })
  @IsOptional()
  @IsEnum(RoiBenefitType, { message: 'O tipo de benefício: valor inválido.' })
  benefitType?: RoiBenefitType;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'O indicador associado: valor inválido.' })
  @MaxLength(200, { message: 'O indicador associado: máximo de 200 caracteres.' })
  benefitIndicator?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'O valor de referência (antes): indique um número válido.' })
  benefitBaselineValue?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'O valor esperado (depois): indique um número válido.' })
  benefitExpectedValue?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'A forma de conversão: valor inválido.' })
  @MaxLength(500, { message: 'A forma de conversão: máximo de 500 caracteres.' })
  benefitConversionNote?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt({ message: 'O responsável pela validação: indique um número válido.' })
  @Type(() => Number)
  benefitValidatorId?: number;

  // Etapa 4 — Metodologia
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'O modelo de avaliação: valor inválido.' })
  @MaxLength(120, { message: 'O modelo de avaliação: máximo de 120 caracteres.' })
  evaluationModelUsed?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'O fator de isolamento: indique um número válido.' })
  @Min(0, { message: 'O fator de isolamento deve estar entre 0 e 1 (ex.: 0,3 para 30%).' })
  @Max(1, { message: 'O fator de isolamento deve estar entre 0 e 1 (ex.: 0,3 para 30%).' })
  isolationFactor?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'A fonte de dados: valor inválido.' })
  @MaxLength(200, { message: 'A fonte de dados: máximo de 200 caracteres.' })
  dataSource?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'O grupo de controlo: valor inválido.' })
  hasControlGroup?: boolean;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'As premissas: valor inválido.' })
  @MaxLength(1000, { message: 'As premissas: máximo de 1000 caracteres.' })
  assumptions?: string;
}

// Etapa 5 — Resultado (cálculo)
export class ComputeRoiAnalysisDto {
  // Sobrepõe o benefício monetário quando o RH já validou um valor
  // definitivo; caso contrário é derivado de benefitExpectedValue/baseline ×
  // isolationFactor (ver RoiImpactService#computeRoiAnalysisResult).
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({}, { message: 'O benefício monetário: indique um número válido.' })
  @Min(0, { message: 'O benefício monetário: o valor mínimo é 0.' })
  monetaryBenefitOverride?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString({ message: 'As observações: valor inválido.' })
  @MaxLength(1000, { message: 'As observações: máximo de 1000 caracteres.' })
  observations?: string;
}

// Etapa 5 — Aprovação
export class ApproveRoiAnalysisDto {
  @ApiProperty({ enum: [RoiAnalysisStatus.VALIDADO, RoiAnalysisStatus.REVISTO] })
  @IsEnum(RoiAnalysisStatus)
  status!: RoiAnalysisStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) observations?: string;
}

// ─────────────────────────────────────────────────────────────────
// IMPACTO NO NEGÓCIO (docs/roi-impact.md §3)
// ─────────────────────────────────────────────────────────────────

export class ImpactRecordFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional({ enum: ImpactCategory })
  @IsOptional()
  @IsEnum(ImpactCategory)
  category?: ImpactCategory;
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  @ApiPropertyOptional({ enum: ImpactSubjectType })
  @IsOptional()
  @IsEnum(ImpactSubjectType)
  subjectType?: ImpactSubjectType;
}

export class CreateImpactRecordDto {
  @ApiProperty({ enum: ImpactSubjectType })
  @IsEnum(ImpactSubjectType)
  subjectType!: ImpactSubjectType;
  // Só um dos três deve vir preenchido, conforme subjectType — o backend
  // não valida a exclusividade, quem preenche o formulário é o wizard/UI.
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) userId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) team?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;

  @ApiProperty({ enum: RoiInitiativeType })
  @IsEnum(RoiInitiativeType)
  initiativeType!: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) initiativeId?: number;

  @ApiProperty({ enum: ImpactCategory }) @IsEnum(ImpactCategory) category!: ImpactCategory;
  @ApiProperty() @IsString() @MaxLength(200) indicatorName!: string;

  @ApiPropertyOptional() @IsOptional() @IsNumber() valueBefore?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() valueAfter?: number;

  @ApiPropertyOptional() @IsOptional() @IsDateString() observationPeriodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() observationPeriodEnd?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  attributionPercent?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) dataSource?: string;
}

export class UpdateImpactRecordDto {
  @ApiPropertyOptional({ enum: ImpactSubjectType })
  @IsOptional()
  @IsEnum(ImpactSubjectType)
  subjectType?: ImpactSubjectType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) userId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) team?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;

  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) initiativeId?: number;

  @ApiPropertyOptional({ enum: ImpactCategory })
  @IsOptional()
  @IsEnum(ImpactCategory)
  category?: ImpactCategory;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) indicatorName?: string;

  @ApiPropertyOptional() @IsOptional() @IsNumber() valueBefore?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() valueAfter?: number;

  @ApiPropertyOptional() @IsOptional() @IsDateString() observationPeriodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() observationPeriodEnd?: string;

  @ApiPropertyOptional({ minimum: 0, maximum: 100 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  attributionPercent?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) dataSource?: string;
}

export class ValidateImpactRecordDto {
  @ApiProperty() @IsInt() @Type(() => Number) validatedById!: number;
}

// ─────────────────────────────────────────────────────────────────
// MODELOS DE AVALIAÇÃO (docs/roi-impact.md §4)
// ─────────────────────────────────────────────────────────────────

export class RoiEvaluationLevelDto {
  @ApiProperty({ minimum: 1, maximum: 5 }) @IsInt() @Min(1) @Max(5) level!: number;
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiProperty() @IsBoolean() mandatory!: boolean;
  @ApiProperty({ minimum: 0, maximum: 100 }) @IsNumber() @Min(0) @Max(100) weight!: number;
}

export class RoiEvaluationApplicabilityDto {
  @ApiPropertyOptional({ enum: RoiInitiativeType, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(RoiInitiativeType, { each: true })
  initiativeTypes?: RoiInitiativeType[];
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  criticality?: string[];
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) minCost?: number;
}

export class CreateRoiEvaluationModelDto {
  @ApiProperty() @IsString() @MaxLength(150) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiProperty({ type: [RoiEvaluationLevelDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RoiEvaluationLevelDto)
  levels!: RoiEvaluationLevelDto[];
  @ApiPropertyOptional({ type: RoiEvaluationApplicabilityDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoiEvaluationApplicabilityDto)
  applicability?: RoiEvaluationApplicabilityDto;
}

export class UpdateRoiEvaluationModelDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional({ type: [RoiEvaluationLevelDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RoiEvaluationLevelDto)
  levels?: RoiEvaluationLevelDto[];
  @ApiPropertyOptional({ type: RoiEvaluationApplicabilityDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RoiEvaluationApplicabilityDto)
  applicability?: RoiEvaluationApplicabilityDto;
  @ApiPropertyOptional({ enum: RoiModelStatus })
  @IsOptional()
  @IsEnum(RoiModelStatus)
  status?: RoiModelStatus;
}

// ─────────────────────────────────────────────────────────────────
// CUSTOS & INVESTIMENTO (docs/roi-impact.md §5)
// ─────────────────────────────────────────────────────────────────

export class CostEntryFilterDto {
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) initiativeId?: number;
  @ApiPropertyOptional({ enum: CostCategory })
  @IsOptional()
  @IsEnum(CostCategory)
  category?: CostCategory;
  @ApiPropertyOptional({ enum: CostSubCategory })
  @IsOptional()
  @IsEnum(CostSubCategory)
  subCategory?: CostSubCategory;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}

export class CreateCostEntryDto {
  @ApiProperty({ enum: RoiInitiativeType })
  @IsEnum(RoiInitiativeType)
  initiativeType!: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) initiativeId?: number;
  @ApiProperty({ enum: CostSubCategory })
  @IsEnum(CostSubCategory)
  subCategory!: CostSubCategory;
  // Só usados quando subCategory = OUTRA (nas restantes a categoria é derivada)
  @ApiPropertyOptional({ maxLength: 120 })
  @ValidateIf((o: CreateCostEntryDto) => o.subCategory === CostSubCategory.OUTRA)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'Escreva o nome da subcategoria' })
  @MaxLength(120)
  customSubCategory?: string;
  @ApiPropertyOptional({ enum: CostCategory })
  @ValidateIf((o: CreateCostEntryDto) => o.subCategory === CostSubCategory.OUTRA)
  @IsEnum(CostCategory, { message: 'Escolha a categoria do custo' })
  category?: CostCategory;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiProperty() @IsNumber() @Min(0) amount!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() incurredAt?: string;
}

export class UpdateCostEntryDto {
  @ApiPropertyOptional({ enum: CostSubCategory })
  @IsOptional()
  @IsEnum(CostSubCategory)
  subCategory?: CostSubCategory;
  @ApiPropertyOptional({ maxLength: 120 })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(120)
  customSubCategory?: string;
  @ApiPropertyOptional({ enum: CostCategory })
  @IsOptional()
  @IsEnum(CostCategory)
  category?: CostCategory;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) amount?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() incurredAt?: string;
}

// "Custo de horas perdidas" (Fontes → Payroll) — estimativa de apoio, nunca
// persistida directamente: devolve um valor sugerido que o RH confirma e
// submete como CreateCostEntryDto(subCategory: HORAS_TRABALHO_PERDIDAS).
export class EstimateLaborCostDto {
  @ApiProperty({ type: [Number] }) @IsArray() @Type(() => Number) userIds!: number[];
  @ApiProperty() @IsNumber() @Min(0) hours!: number;
}

// ─────────────────────────────────────────────────────────────────
// INDICADORES & KPIS (docs/roi-impact.md §6)
// ─────────────────────────────────────────────────────────────────

export class KpiDefinitionFilterDto {
  @ApiPropertyOptional({ enum: KpiCategory })
  @IsOptional()
  @IsEnum(KpiCategory)
  category?: KpiCategory;
  @ApiPropertyOptional({ enum: KpiDefinitionStatus })
  @IsOptional()
  @IsEnum(KpiDefinitionStatus)
  status?: KpiDefinitionStatus;
}

export class CreateKpiDefinitionDto {
  @ApiProperty() @IsString() @MaxLength(150) name!: string;
  @ApiProperty() @IsString() @MaxLength(40) code!: string;
  @ApiProperty({ enum: KpiCategory }) @IsEnum(KpiCategory) category!: KpiCategory;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiProperty() @IsString() @MaxLength(60) unit!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) formula?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) dataSource?: string;
  @ApiProperty({ enum: KpiFrequency }) @IsEnum(KpiFrequency) frequency!: KpiFrequency;
  @ApiPropertyOptional() @IsOptional() @IsNumber() targetValue?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) benchmarkNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) responsibleId?: number;
}

export class UpdateKpiDefinitionDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) name?: string;
  @ApiPropertyOptional({ enum: KpiCategory })
  @IsOptional()
  @IsEnum(KpiCategory)
  category?: KpiCategory;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) unit?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) formula?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) dataSource?: string;
  @ApiPropertyOptional({ enum: KpiFrequency })
  @IsOptional()
  @IsEnum(KpiFrequency)
  frequency?: KpiFrequency;
  @ApiPropertyOptional() @IsOptional() @IsNumber() targetValue?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) benchmarkNote?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) responsibleId?: number;
  @ApiPropertyOptional({ enum: KpiDefinitionStatus })
  @IsOptional()
  @IsEnum(KpiDefinitionStatus)
  status?: KpiDefinitionStatus;
}

// ─────────────────────────────────────────────────────────────────
// CORRELAÇÕES (docs/roi-impact.md §7)
// ─────────────────────────────────────────────────────────────────

export class RunCorrelationDto {
  @ApiProperty({ enum: CorrelationType }) @IsEnum(CorrelationType) type!: CorrelationType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodStart?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() periodEnd?: string;
}

export class CorrelationFilterDto {
  @ApiPropertyOptional({ enum: CorrelationType })
  @IsOptional()
  @IsEnum(CorrelationType)
  type?: CorrelationType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

// ─────────────────────────────────────────────────────────────────
// CENÁRIOS & SIMULAÇÕES (docs/roi-impact.md §8)
// ─────────────────────────────────────────────────────────────────

export class ScenarioFilterDto {
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

export class CreateScenarioDto {
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiProperty({ enum: RoiInitiativeType })
  @IsEnum(RoiInitiativeType)
  initiativeType!: RoiInitiativeType;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) targetAudienceCount?: number;
  @ApiProperty() @IsNumber() @Min(0) estimatedCost!: number;
  // Benefício esperado: preencher OU basedOnAnalysisId (deriva o benefício do
  // BCR de uma RoiAnalysis semelhante já medida) OU expectedBenefit
  // (premissa manual do RH) — nunca os dois ao mesmo tempo (ver
  // ScenarioService#resolveExpectedBenefit: expectedBenefit manual tem
  // sempre prioridade quando ambos vêm preenchidos).
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) basedOnAnalysisId?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) expectedBenefit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) assumptions?: string;
}

export class UpdateScenarioDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) targetAudienceCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) estimatedCost?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) basedOnAnalysisId?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) expectedBenefit?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) assumptions?: string;
}

export class CompareScenariosDto {
  @ApiProperty({ type: [Number], minItems: 2 })
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  ids!: number[];
}

// ─────────────────────────────────────────────────────────────────
// BENCHMARKS (docs/roi-impact.md §9)
// ─────────────────────────────────────────────────────────────────

export class BenchmarkFilterDto {
  @ApiPropertyOptional({ enum: BenchmarkType })
  @IsOptional()
  @IsEnum(BenchmarkType)
  type?: BenchmarkType;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) kpiDefinitionId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) referenceYear?: number;
}

export class BenchmarkComparisonFilterDto {
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;

  @ApiPropertyOptional({ description: 'Nome do departamento' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  department?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  unit?: string;

  @ApiPropertyOptional({ description: 'Ano de criação da análise' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  year?: number;
}

export class CreateBenchmarkDto {
  @ApiProperty() @IsString() @MaxLength(200) name!: string;
  @ApiProperty({ enum: BenchmarkType }) @IsEnum(BenchmarkType) type!: BenchmarkType;
  @ApiProperty() @IsString() @MaxLength(200) source!: string;
  @ApiProperty() @IsInt() @Type(() => Number) referenceYear!: number;
  @ApiProperty() @IsNumber() value!: number;
  @ApiProperty() @IsString() @MaxLength(60) unit!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) kpiDefinitionId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) indicatorName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) observations?: string;
}

export class UpdateBenchmarkDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) name?: string;
  @ApiPropertyOptional({ enum: BenchmarkType })
  @IsOptional()
  @IsEnum(BenchmarkType)
  type?: BenchmarkType;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) source?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) referenceYear?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() value?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) unit?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) kpiDefinitionId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) indicatorName?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) observations?: string;
}

// ─────────────────────────────────────────────────────────────────
// RELATÓRIOS (docs/roi-impact.md §10)
// ─────────────────────────────────────────────────────────────────

export class RoiReportFilterDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) unit?: string;
  @ApiPropertyOptional({ enum: RoiInitiativeType })
  @IsOptional()
  @IsEnum(RoiInitiativeType)
  initiativeType?: RoiInitiativeType;
  // Nome do modelo de avaliação usado na análise (RoiAnalysis.evaluationModelUsed
  // é uma String livre, não uma FK — ver comentário no schema) — filtro por
  // correspondência exacta ao valor registado pelo RH na Etapa 4 do wizard.
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) evaluationModelUsed?: string;
  @ApiPropertyOptional({ enum: RoiAnalysisStatus })
  @IsOptional()
  @IsEnum(RoiAnalysisStatus)
  status?: RoiAnalysisStatus;
  // "Nível hierárquico" do spec — sem um enum formal no schema para isto, usa
  // o roleCode do responsável pela análise (ex. "GESTOR", "DIRECTOR"), tal
  // como o RH o conhece (ver CLAUDE.md — nunca usar `role` como string).
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) hierarchyLevel?: string;
}

export class TopInitiativesReportFilterDto extends RoiReportFilterDto {
  @ApiPropertyOptional({ default: 10 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  limit?: number;
}

// ─────────────────────────────────────────────────────────────────
// CONFIGURAÇÕES (docs/roi-impact.md §11)
// ─────────────────────────────────────────────────────────────────

export class UpdateRoiConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() discountRatePercent?: number;

  // Record<RoiInitiativeType, number 0-1> — serializado com JSON.stringify
  // pelo serviço antes de escrever em defaultIsolationFactorsJson.
  @ApiPropertyOptional() @IsOptional() @IsObject() defaultIsolationFactors?: Record<string, number>;

  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) level45CostThreshold?: number;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  defaultMeasurementPeriods?: number[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Type(() => Number)
  defaultBenefitValidatorIds?: number[];

  // Record<RoiBenefitType, string> — serializado com JSON.stringify pelo
  // serviço antes de escrever em benefitConversionFormulasJson.
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  benefitConversionFormulas?: Record<string, string>;

  // Valor de cada unidade do indicador, por tipo de unidade (ex.: HORA_TRABALHO)
  @ApiPropertyOptional()
  @IsOptional()
  @IsObject({ message: 'Os valores por unidade: valor inválido.' })
  benefitUnitValues?: Record<string, number>;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  financialAccessRoles?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  operationalOnlyRoles?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  alertNoMeasurementDays?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() alertRoiBelowExpectedPercent?: number;
}
