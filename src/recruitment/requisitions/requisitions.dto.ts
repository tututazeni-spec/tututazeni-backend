// src/recruitment/requisitions/requisitions.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ContractType,
  RecruitmentPriority,
  RecruitmentRequisitionReason,
  RecruitmentRequisitionStatus,
  WorkMode,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';

export class CreateRequisitionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiPropertyOptional({ description: 'Centro de custo (texto livre — não há modelo dedicado).' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  costCenter?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiProperty({ enum: RecruitmentRequisitionReason })
  @IsEnum(RecruitmentRequisitionReason)
  reason!: RecruitmentRequisitionReason;

  @ApiPropertyOptional({
    description: 'Colaborador substituído (obrigatório se reason = REPLACEMENT).',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  replacedEmployeeId?: number;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  @Type(() => Number)
  headcount?: number;

  @ApiPropertyOptional({ enum: ContractType })
  @IsOptional()
  @IsEnum(ContractType)
  contractType?: ContractType;

  @ApiPropertyOptional({ enum: WorkMode })
  @IsOptional()
  @IsEnum(WorkMode)
  workMode?: WorkMode;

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

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  approvedBudget?: number;

  @ApiPropertyOptional({ default: 'AOA' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  currency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  deadline?: string;

  @ApiPropertyOptional({ enum: RecruitmentPriority })
  @IsOptional()
  @IsEnum(RecruitmentPriority)
  priority?: RecruitmentPriority;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  justification?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Competências pretendidas (perfil desejado).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  desiredSkills?: string[];

  @ApiPropertyOptional({
    description: 'URLs de anexos já carregados (validados pela política de ficheiros).',
  })
  @IsOptional()
  @IsArray()
  @IsAllowedFileUrl({ each: true })
  attachments?: string[];
}

export class UpdateRequisitionDto extends PartialType(CreateRequisitionDto) {}

export class RequisitionQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: RecruitmentRequisitionStatus })
  @IsOptional()
  @IsEnum(RecruitmentRequisitionStatus)
  status?: RecruitmentRequisitionStatus;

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

  @ApiPropertyOptional({ enum: RecruitmentPriority })
  @IsOptional()
  @IsEnum(RecruitmentPriority)
  priority?: RecruitmentPriority;
}

export class DecideRequisitionDto {
  @ApiPropertyOptional({ description: 'Comentário (obrigatório ao rejeitar ou devolver).' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}

export class CancelRequisitionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
