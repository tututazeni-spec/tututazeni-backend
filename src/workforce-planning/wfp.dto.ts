// src/workforce-planning/wfp.dto.ts
// DTOs do módulo 12 (class-validator). Percentagens em pontos percentuais (5 = 5 %); dinheiro em
// número com 2 casas (convertido para Decimal no serviço).
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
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
  ValidateNested,
} from 'class-validator';
import {
  ContractType,
  WfpApprovalDecision,
  WfpBudgetCategory,
  WfpForecastMethod,
  WfpGapStatus,
  WfpHorizon,
  WfpMetricKind,
  WfpMetricSource,
  WfpMovementType,
  WfpNeedAlternative,
  WfpNeedReason,
  WfpPeriodicity,
  WfpPriority,
  WfpScenarioType,
  WfpScopeType,
  WfpSkillScope,
  WfpSkillStrategy,
  WfpSkillTrend,
  WfpSuggestionKind,
} from '@prisma/client';

const PERIOD = /^\d{4}(-(0[1-9]|1[0-2])|-Q[1-4])?$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export class PageDto {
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

// ─── Definições ──────────────────────────────────────────────────────────

export class UpdateWfpSettingsDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8) baseCurrency?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  @Type(() => Number)
  fiscalYearStartMonth?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) defaultTurnoverPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) defaultAbsenteeismPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(1000) defaultInflationPct?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  defaultSalaryAdjustPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) defaultPromotionPct?: number;
  @ApiPropertyOptional({ description: 'null = deduzir dos encargos reais do Payroll.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  employerChargesPct?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) recruitmentCostPerHire?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) trainingCostPerHire?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(60) severanceMonthsPerYear?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  @Type(() => Number)
  defaultHiringLeadDays?: number;
  @ApiPropertyOptional({ description: '{ "USD": 0.0011 } — unidades da moeda por 1 unidade base.' })
  @IsOptional()
  @IsObject()
  exchangeRates?: Record<string, number>;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(80)
  @Type(() => Number)
  weeklyHoursPerFte?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(1) @Max(100) partTimeFtePct?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  @Type(() => Number)
  aggregateMinGroupSize?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() snapshotAutoEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() aiSummariesEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() employeeSeesSuccession?: boolean;
}

// ─── Headcount (12.2) ────────────────────────────────────────────────────

export class HeadcountQueryDto {
  @ApiPropertyOptional({
    enum: ['department', 'position', 'contract', 'location', 'costCenter', 'gender', 'age'],
  })
  @IsOptional()
  @IsEnum(['department', 'position', 'contract', 'location', 'costCenter', 'gender', 'age'])
  groupBy?: 'department' | 'position' | 'contract' | 'location' | 'costCenter' | 'gender' | 'age';

  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

export class DateRangeDto {
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

export class SnapshotQueryDto {
  @ApiPropertyOptional({ example: '2026-01' }) @IsOptional() @Matches(MONTH) from?: string;
  @ApiPropertyOptional({ example: '2026-12' }) @IsOptional() @Matches(MONTH) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
}

export class HeadcountCheckDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) positionId?: number;
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Type(() => Number)
  quantity?: number;
}

export class CreateExceptionDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() positionId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() requisitionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) quantity?: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(2000) justification!: string;
}

export class DecideExceptionDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

// ─── Planos (12.1) ───────────────────────────────────────────────────────

export class StrategicObjectiveDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) owner?: string;
}

export class CreatePlanDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiPropertyOptional({ enum: WfpHorizon }) @IsOptional() @IsEnum(WfpHorizon) horizon?: WfpHorizon;
  @ApiPropertyOptional({ enum: WfpPeriodicity })
  @IsOptional()
  @IsEnum(WfpPeriodicity)
  periodicity?: WfpPeriodicity;
  @ApiPropertyOptional({ enum: WfpScopeType })
  @IsOptional()
  @IsEnum(WfpScopeType)
  scopeType?: WfpScopeType;
  @ApiPropertyOptional() @IsOptional() @IsInt() scopeDepartmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) scopeValue?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8) currency?: string;
  @ApiProperty() @IsInt() @Min(2000) @Max(2100) fiscalYear!: number;
  @ApiPropertyOptional({ enum: WfpForecastMethod })
  @IsOptional()
  @IsEnum(WfpForecastMethod)
  method?: WfpForecastMethod;
  @ApiPropertyOptional({ type: [StrategicObjectiveDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StrategicObjectiveDto)
  strategicObjectives?: StrategicObjectiveDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string;
}

export class UpdatePlanDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
  @ApiPropertyOptional({ enum: WfpForecastMethod })
  @IsOptional()
  @IsEnum(WfpForecastMethod)
  method?: WfpForecastMethod;
  @ApiPropertyOptional({ type: [StrategicObjectiveDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => StrategicObjectiveDto)
  strategicObjectives?: StrategicObjectiveDto[];
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string;
}

export class NewUnitDto {
  @ApiProperty() @Matches(PERIOD) period!: string;
  @ApiProperty() @IsInt() @Min(-1000) @Max(1000) headcount!: number;
}

export class ForecastFactorsDto {
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(-100) @Max(1000) growthPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) turnoverPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100000) retirements?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) @Max(100) absenteeismPct?: number;
  @ApiPropertyOptional({ type: [NewUnitDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => NewUnitDto)
  newUnits?: NewUnitDto[];
  @ApiPropertyOptional({ type: [NewUnitDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => NewUnitDto)
  sourcing?: NewUnitDto[];
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @IsNumber({}, { each: true })
  seasonality?: number[];
}

export class RatioConfigDto {
  @ApiProperty() @IsNumber() @Min(0) currentVolume!: number;
  @ApiProperty() @IsNumber() @Min(-100) @Max(1000) volumeGrowthPct!: number;
  @ApiProperty() @IsNumber() @Min(0.0001) volumePerEmployee!: number;
}

export class UpdateVersionFactorsDto {
  @ApiPropertyOptional({ type: ForecastFactorsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ForecastFactorsDto)
  factors?: ForecastFactorsDto;
  @ApiPropertyOptional({ type: RatioConfigDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => RatioConfigDto)
  ratioConfig?: RatioConfigDto;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) label?: string;
}

export class RunForecastDto {
  @ApiPropertyOptional({ enum: WfpForecastMethod })
  @IsOptional()
  @IsEnum(WfpForecastMethod)
  method?: WfpForecastMethod;
  @ApiPropertyOptional({ description: 'Substitui as linhas existentes (por defeito, sim).' })
  @IsOptional()
  @IsBoolean()
  replace?: boolean;
}

export class PositionPlanLineDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() positionId?: number;
  @ApiProperty() @Matches(PERIOD) period!: string;
  @ApiProperty() @IsInt() @Min(0) @Max(1_000_000) currentHeadcount!: number;
  @ApiProperty() @IsInt() @Min(0) @Max(1_000_000) plannedHeadcount!: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) plannedFte?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class ReplacePositionLinesDto {
  @ApiProperty({ type: [PositionPlanLineDto] })
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => PositionPlanLineDto)
  lines!: PositionPlanLineDto[];
}

export class MovementLineDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() positionId?: number;
  @ApiProperty() @Matches(PERIOD) period!: string;
  @ApiProperty({ enum: WfpMovementType }) @IsEnum(WfpMovementType) type!: WfpMovementType;
  @ApiProperty() @IsInt() @Min(0) @Max(100000) quantity!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) reason?: string;
}

export class ReplaceMovementsDto {
  @ApiProperty({ type: [MovementLineDto] })
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => MovementLineDto)
  movements!: MovementLineDto[];
}

export class WorkflowActionDto {
  @ApiProperty({
    enum: ['SUBMIT', 'VALIDATE', 'APPROVE', 'REJECT', 'RETURN', 'ACTIVATE', 'ARCHIVE'],
  })
  @IsEnum(['SUBMIT', 'VALIDATE', 'APPROVE', 'REJECT', 'RETURN', 'ACTIVATE', 'ARCHIVE'])
  action!: 'SUBMIT' | 'VALIDATE' | 'APPROVE' | 'REJECT' | 'RETURN' | 'ACTIVATE' | 'ARCHIVE';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

// ─── Necessidades (12.3) ─────────────────────────────────────────────────

export class CreateNeedDto {
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() positionId?: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) title!: string;
  @ApiProperty() @IsInt() @Min(1) @Max(500) quantity!: number;
  @ApiProperty() @IsDateString() neededBy!: string;
  @ApiProperty({ enum: WfpNeedReason }) @IsEnum(WfpNeedReason) reason!: WfpNeedReason;
  @ApiPropertyOptional({ enum: WfpPriority })
  @IsOptional()
  @IsEnum(WfpPriority)
  priority?: WfpPriority;
  @ApiPropertyOptional({ enum: ContractType })
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) salaryMin?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) salaryMax?: number;
  @ApiPropertyOptional({ enum: WfpNeedAlternative })
  @IsOptional()
  @IsEnum(WfpNeedAlternative)
  alternative?: WfpNeedAlternative;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) alternativeNotes?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) justification?: string;
}

export class UpdateNeedDto extends CreateNeedDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) declare title: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) declare quantity: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() declare neededBy: string;
  @ApiPropertyOptional({ enum: WfpNeedReason })
  @IsOptional()
  @IsEnum(WfpNeedReason)
  declare reason: WfpNeedReason;
}

export class NeedQueryDto extends PageDto {
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
}

export class NeedActionDto {
  @ApiProperty({ enum: ['SUBMIT', 'REVIEW', 'APPROVE', 'REJECT', 'CANCEL', 'REOPEN'] })
  @IsEnum(['SUBMIT', 'REVIEW', 'APPROVE', 'REJECT', 'CANCEL', 'REOPEN'])
  action!: 'SUBMIT' | 'REVIEW' | 'APPROVE' | 'REJECT' | 'CANCEL' | 'REOPEN';
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(2000) comment?: string;
}

export class GenerateNeedsDto {
  @ApiProperty() @IsString() planVersionId!: string;
  @ApiPropertyOptional({ description: 'Período-alvo da versão (por defeito, o último).' })
  @IsOptional()
  @Matches(PERIOD)
  period?: string;
}

export class CreateRequisitionFromNeedDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) location?: string;
  @ApiPropertyOptional({ description: 'Justificação de exceção quando não há posição aprovada.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  exceptionJustification?: string;
}

// ─── Competências (12.4) / Lacunas (12.5) ────────────────────────────────

export class CreateSkillRequirementDto {
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiProperty() @IsInt() competencyId!: number;
  @ApiPropertyOptional({ enum: WfpSkillScope })
  @IsOptional()
  @IsEnum(WfpSkillScope)
  scope?: WfpSkillScope;
  @ApiPropertyOptional() @IsOptional() @IsInt() positionId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) initiative?: string;
  @ApiProperty() @IsInt() @Min(1) @Max(10) requiredLevel!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(100000) requiredCount!: number;
  @ApiProperty() @IsDateString() horizonDate!: string;
  @ApiPropertyOptional({ enum: WfpSkillTrend })
  @IsOptional()
  @IsEnum(WfpSkillTrend)
  trend?: WfpSkillTrend;
  @ApiPropertyOptional({ enum: WfpSkillStrategy })
  @IsOptional()
  @IsEnum(WfpSkillStrategy)
  strategy?: WfpSkillStrategy;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) strategicImpact?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) acquisitionHard?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class UpdateSkillRequirementDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(10) requiredLevel?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100000) requiredCount?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() horizonDate?: string;
  @ApiPropertyOptional({ enum: WfpSkillTrend })
  @IsOptional()
  @IsEnum(WfpSkillTrend)
  trend?: WfpSkillTrend;
  @ApiPropertyOptional({ enum: WfpSkillStrategy })
  @IsOptional()
  @IsEnum(WfpSkillStrategy)
  strategy?: WfpSkillStrategy;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) strategicImpact?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(5) acquisitionHard?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) initiative?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class SkillQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) positionId?: number;
  @ApiPropertyOptional({ enum: WfpSkillTrend })
  @IsOptional()
  @IsEnum(WfpSkillTrend)
  trend?: WfpSkillTrend;
}

export class RunGapAnalysisDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiPropertyOptional({ description: 'Só requisitos até esta data (por defeito, todos).' })
  @IsOptional()
  @IsDateString()
  horizonDate?: string;
}

export class UpdateGapItemDto {
  @ApiPropertyOptional({ enum: WfpSkillStrategy })
  @IsOptional()
  @IsEnum(WfpSkillStrategy)
  strategy?: WfpSkillStrategy;
  @ApiPropertyOptional() @IsOptional() @IsInt() ownerId?: number;
  @ApiPropertyOptional() @IsOptional() @IsDateString() dueDate?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) estimatedCost?: number;
  @ApiPropertyOptional({ enum: WfpGapStatus })
  @IsOptional()
  @IsEnum(WfpGapStatus)
  status?: WfpGapStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class SuggestDto {
  @ApiProperty({ enum: WfpSuggestionKind }) @IsEnum(WfpSuggestionKind) kind!: WfpSuggestionKind;
  @ApiPropertyOptional() @IsOptional() @IsInt() courseId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(1000) detail?: string;
}

export class DecideSuggestionDto {
  @ApiProperty() @IsBoolean() accept!: boolean;
}

// ─── Orçamento (12.6) ────────────────────────────────────────────────────

export class CreateBudgetDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiProperty() @IsInt() @Min(2000) @Max(2100) fiscalYear!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8) currency?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() planVersionId?: string;
  @ApiPropertyOptional({ description: 'Reprevisão (forecast) a meio do ano.' })
  @IsOptional()
  @IsBoolean()
  isForecast?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) notes?: string;
}

export class AssumptionDto {
  @ApiProperty() @Matches(/^[A-Z][A-Z0-9_]{1,40}$/) key!: string;
  @ApiProperty() @IsNumber() value!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class SetAssumptionsDto {
  @ApiProperty({ type: [AssumptionDto] })
  @IsArray()
  @ArrayMaxSize(60)
  @ValidateNested({ each: true })
  @Type(() => AssumptionDto)
  assumptions!: AssumptionDto[];
}

export class BudgetLineDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) costCenter?: string;
  @ApiProperty({ enum: WfpBudgetCategory }) @IsEnum(WfpBudgetCategory) category!: WfpBudgetCategory;
  @ApiProperty() @IsInt() @Min(1) @Max(12) month!: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) amount!: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class ReplaceBudgetLinesDto {
  @ApiProperty({ type: [BudgetLineDto] })
  @IsArray()
  @ArrayMaxSize(20000)
  @ValidateNested({ each: true })
  @Type(() => BudgetLineDto)
  lines!: BudgetLineDto[];
}

export class ProjectBudgetDto {
  @ApiPropertyOptional({
    description: 'Período do Payroll de partida (AAAA-MM); por defeito, o último emitido.',
  })
  @IsOptional()
  @Matches(MONTH)
  basePeriod?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(12) salaryAdjustMonth?: number;
}

export class BudgetQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) fiscalYear?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() status?: string;
}

export class BudgetVsActualQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() currency?: string;
}

// ─── Sucessão (12.7) ─────────────────────────────────────────────────────

export class ContingencyDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() interimUserId?: number;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(4000) actions!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) knowledgeTransfer?: string;
}

// ─── Cenários (12.8) ─────────────────────────────────────────────────────

export class ReorgMoveDto {
  @ApiProperty() @IsInt() fromDepartmentId!: number;
  @ApiProperty() @IsInt() toDepartmentId!: number;
  @ApiProperty() @IsInt() @Min(1) @Max(100000) headcount!: number;
}

export class ScenarioAssumptionDto {
  @ApiProperty() @IsString() @MaxLength(40) key!: string;
  @ApiProperty() @IsNumber() value!: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CreateScenarioDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiProperty({ enum: WfpScenarioType }) @IsEnum(WfpScenarioType) type!: WfpScenarioType;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @ApiProperty({ example: '2027-01' }) @Matches(MONTH) startPeriod!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(60) horizonMonths?: number;
  @ApiPropertyOptional({ description: 'Redução/reorganização forçam restrição.' })
  @IsOptional()
  @IsBoolean()
  restricted?: boolean;
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  allowedUserIds?: number[];
  @ApiPropertyOptional({ type: [ReorgMoveDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReorgMoveDto)
  reorgMoves?: ReorgMoveDto[];
  @ApiPropertyOptional({ type: [ScenarioAssumptionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScenarioAssumptionDto)
  assumptions?: ScenarioAssumptionDto[];
}

export class UpdateScenarioDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(4000) description?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) startPeriod?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(60) horizonMonths?: number;
  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  allowedUserIds?: number[];
  @ApiPropertyOptional({ type: [ReorgMoveDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ReorgMoveDto)
  reorgMoves?: ReorgMoveDto[];
  @ApiPropertyOptional({ type: [ScenarioAssumptionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ScenarioAssumptionDto)
  assumptions?: ScenarioAssumptionDto[];
}

export class CompareScenariosDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(4)
  @IsString({ each: true })
  ids!: string[];
}

export class ChooseScenarioDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(4000) decisionNote!: string;
}

export class PromoteScenarioDto {
  @ApiProperty() @IsString() planId!: string;
}

// ─── Produtividade (12.9) ────────────────────────────────────────────────

export class CreateMetricDto {
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(200) name!: string;
  @ApiProperty({ enum: WfpMetricKind }) @IsEnum(WfpMetricKind) kind!: WfpMetricKind;
  @ApiProperty() @IsString() @IsNotEmpty() @MaxLength(40) unit!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional({ enum: WfpMetricSource })
  @IsOptional()
  @IsEnum(WfpMetricSource)
  source?: WfpMetricSource;
  @ApiPropertyOptional({ enum: WfpPeriodicity })
  @IsOptional()
  @IsEnum(WfpPeriodicity)
  periodicity?: WfpPeriodicity;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) target?: number;
}

export class UpdateMetricDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(0) target?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class MetricPointDto {
  @ApiProperty() @Matches(MONTH) period!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiProperty() @IsNumber({ maxDecimalPlaces: 2 }) value!: number;
}

export class UpsertPointsDto {
  @ApiProperty({ type: [MetricPointDto] })
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => MetricPointDto)
  points!: MetricPointDto[];
  @ApiPropertyOptional({ enum: WfpMetricSource })
  @IsOptional()
  @IsEnum(WfpMetricSource)
  source?: WfpMetricSource;
}

export class ImportPointsCsvDto {
  @ApiProperty({ description: 'CSV com cabeçalho: period,departmentId,value' })
  @IsString()
  @MaxLength(500_000)
  csv!: string;
}

export class ProductivityQueryDto {
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) from?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(MONTH) to?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Type(() => Number) departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() metricId?: string;
}

export class ApprovalQueryDto {
  @ApiProperty() @IsString() entityId!: string;
  @ApiPropertyOptional({ enum: WfpApprovalDecision })
  @IsOptional()
  @IsEnum(WfpApprovalDecision)
  decision?: WfpApprovalDecision;
}

// ─── Exportação e resumos com IA ─────────────────────────────────────────

export const WFP_REPORT_KINDS = ['headcount', 'plan', 'budget', 'scenario', 'gaps'] as const;
export type WfpReportKind = (typeof WFP_REPORT_KINDS)[number];

export class ExportQueryDto {
  @ApiProperty({ enum: WFP_REPORT_KINDS }) @IsEnum(WFP_REPORT_KINDS) kind!: WfpReportKind;
  @ApiPropertyOptional({
    description: 'Versão do plano, orçamento, cenário ou análise (não usa em headcount).',
  })
  @IsOptional()
  @IsString()
  id?: string;
  @ApiProperty({ enum: ['pdf', 'xlsx'] }) @IsEnum(['pdf', 'xlsx']) format!: 'pdf' | 'xlsx';
  @ApiPropertyOptional({ description: 'Inclui o resumo com IA no ficheiro (se ativo).' })
  @IsOptional()
  @IsString()
  ai?: string;
}

export class AiSummaryDto {
  @ApiProperty({ enum: WFP_REPORT_KINDS }) @IsEnum(WFP_REPORT_KINDS) kind!: WfpReportKind;
  @ApiPropertyOptional() @IsOptional() @IsString() id?: string;
}
