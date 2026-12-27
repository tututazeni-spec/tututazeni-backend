// src/recruitment/vacancies/vacancies.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ContractType,
  RecruitmentChannelType,
  RecruitmentPriority,
  RecruitmentRequisitionReason,
  RecruitmentVacancyStatus,
  RecruitmentVacancyVisibility,
  WorkMode,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

/** Pergunta eliminatória: a resposta esperada decide se a candidatura passa o filtro. */
export class KnockoutQuestionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  question!: string;

  @ApiProperty({ enum: ['YES_NO', 'NUMBER', 'TEXT'] })
  @IsEnum(['YES_NO', 'NUMBER', 'TEXT'])
  type!: 'YES_NO' | 'NUMBER' | 'TEXT';

  @ApiPropertyOptional({
    description: 'Resposta que elimina/valida (YES_NO: "YES"|"NO"; NUMBER: mínimo).',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  expected?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  eliminatory?: boolean;
}

/** Critério do scorecard das entrevistas (peso relativo). */
export class ScorecardCriterionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(10)
  weight?: number;
}

export class CreateVacancyDto {
  @ApiPropertyOptional({
    description: 'Requisição aprovada de origem (obrigatória para perfis não-RH).',
  })
  @IsOptional()
  @IsString()
  requisitionId?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  mission?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  responsibilities?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  mandatoryRequirements?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  desirableRequirements?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  technicalSkills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  behavioralSkills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  languages?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  education?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  experience?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  benefits?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  professionalArea?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  professionalCategory?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  educationField?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  @Type(() => Number)
  minExperienceYears?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  @Type(() => Number)
  desiredExperienceYears?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  summary?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  dailyActivities?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  expectedResults?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  challenges?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  teamInfo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  companyOffer?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  careerProgression?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  preferredTechnicalSkills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  preferredBehavioralSkills?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  certifications?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  preferredCertifications?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  subsidies?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  additionalBenefits?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  preferredLanguages?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  salaryMin?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  salaryMax?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  salaryVisible?: boolean;

  @ApiPropertyOptional({ default: 'AOA' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional({ enum: WorkMode })
  @IsOptional()
  @IsEnum(WorkMode)
  workMode?: WorkMode;

  @ApiPropertyOptional({ enum: ContractType })
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType;

  @ApiPropertyOptional({ enum: RecruitmentRequisitionReason })
  @IsOptional()
  @IsEnum(RecruitmentRequisitionReason)
  hiringReason?: RecruitmentRequisitionReason;

  @ApiPropertyOptional({ enum: RecruitmentPriority })
  @IsOptional()
  @IsEnum(RecruitmentPriority)
  priority?: RecruitmentPriority;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  specificKnowledge?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  province?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  municipality?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  workAddress?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  workSchedule?: string;

  @ApiPropertyOptional({ enum: ['FULL_TIME', 'PART_TIME'] })
  @IsOptional()
  @IsIn(['FULL_TIME', 'PART_TIME'])
  workRegime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  travelAvailability?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  commuteAvailability?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  relocationAvailability?: boolean;

  @ApiPropertyOptional({ enum: ['MONTHLY', 'WEEKLY', 'ANNUAL'] })
  @IsOptional()
  @IsIn(['MONTHLY', 'WEEKLY', 'ANNUAL'])
  salaryPeriod?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  salaryNegotiable?: boolean;

  @ApiPropertyOptional({ enum: ['FIXED', 'VARIABLE', 'MIXED'] })
  @IsOptional()
  @IsIn(['FIXED', 'VARIABLE', 'MIXED'])
  compensationRegime?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  openingDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  closingDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  positionId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  recruiterId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  hiringManagerId?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Type(() => Number)
  headcount?: number;

  @ApiPropertyOptional({ enum: RecruitmentVacancyVisibility })
  @IsOptional()
  @IsEnum(RecruitmentVacancyVisibility)
  visibility?: RecruitmentVacancyVisibility;

  @ApiPropertyOptional({ type: [KnockoutQuestionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => KnockoutQuestionDto)
  knockoutQuestions?: KnockoutQuestionDto[];

  @ApiPropertyOptional({ type: [ScorecardCriterionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ScorecardCriterionDto)
  scorecardCriteria?: ScorecardCriterionDto[];
}

export class UpdateVacancyDto extends PartialType(CreateVacancyDto) {}

export class VacancyQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: RecruitmentVacancyStatus })
  @IsOptional()
  @IsEnum(RecruitmentVacancyStatus)
  status?: RecruitmentVacancyStatus;

  @ApiPropertyOptional({ enum: RecruitmentVacancyVisibility })
  @IsOptional()
  @IsEnum(RecruitmentVacancyVisibility)
  visibility?: RecruitmentVacancyVisibility;

  @ApiPropertyOptional({ description: 'Pesquisa por código ou título.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  recruiterId?: number;
}

export class ChangeVacancyStatusDto {
  @ApiProperty({ enum: RecruitmentVacancyStatus })
  @IsEnum(RecruitmentVacancyStatus)
  status!: RecruitmentVacancyStatus;
}

export class AddVacancyChannelDto {
  @ApiProperty({ enum: RecruitmentChannelType })
  @IsEnum(RecruitmentChannelType)
  type!: RecruitmentChannelType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(500)
  postUrl?: string;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  cost?: number;

  @ApiPropertyOptional({ default: 'AOA' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;
}

export class UpdateStageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Dias máximos nesta etapa antes de gerar alerta (omissão: definição do tenant).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  @Type(() => Number)
  slaDays?: number | null;

  @ApiPropertyOptional({
    description: 'Teste enviado automaticamente ao entrar na etapa (null remove).',
  })
  @IsOptional()
  @IsString()
  assessmentId?: string | null;
}
