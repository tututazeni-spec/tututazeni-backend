// src/recruitment/assessments/assessments.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RecruitmentAssessmentStatus, RecruitmentAssessmentType } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export const QUESTION_TYPES = ['SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'SHORT', 'CODE'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export class QuestionOptionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  id!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  text!: string;
}

export class QuestionDto {
  @ApiProperty({ description: 'Identificador único da questão dentro do teste.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  id!: string;

  @ApiProperty({ enum: QUESTION_TYPES })
  @IsIn(QUESTION_TYPES)
  type!: QuestionType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(3000)
  text!: string;

  @ApiPropertyOptional({ type: [QuestionOptionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => QuestionOptionDto)
  options?: QuestionOptionDto[];

  @ApiPropertyOptional({
    description:
      'Resposta(s) certa(s): ids das opções (SINGLE/MULTIPLE), "true"/"false" (TRUE_FALSE) ou respostas aceites (SHORT).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(300, { each: true })
  correct?: string[];

  @ApiProperty({ minimum: 1, maximum: 100 })
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  points!: number;
}

export class CreateAssessmentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  description?: string;

  @ApiProperty({ enum: RecruitmentAssessmentType })
  @IsEnum(RecruitmentAssessmentType)
  type!: RecruitmentAssessmentType;

  @ApiPropertyOptional({ description: 'Tempo limite em minutos.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(480)
  @Type(() => Number)
  timeLimitMinutes?: number;

  @ApiPropertyOptional({ description: 'Nota mínima para aprovação (0–100).' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  passScore?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  randomize?: boolean;

  @ApiProperty({ type: [QuestionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => QuestionDto)
  questions!: QuestionDto[];
}

export class UpdateAssessmentDto extends PartialType(CreateAssessmentDto) {}

export class AssessmentQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ enum: RecruitmentAssessmentStatus })
  @IsOptional()
  @IsEnum(RecruitmentAssessmentStatus)
  status?: RecruitmentAssessmentStatus;

  @ApiPropertyOptional({ enum: RecruitmentAssessmentType })
  @IsOptional()
  @IsEnum(RecruitmentAssessmentType)
  type?: RecruitmentAssessmentType;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SendInviteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  applicationId!: string;

  @ApiPropertyOptional({ default: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  @Type(() => Number)
  validDays?: number;
}

export class GradeDto {
  @ApiProperty({ description: 'Pontos atribuídos às respostas abertas.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Type(() => Number)
  manualPoints!: number;
}

/** Respostas do candidato: { [questionId]: string | string[] }. */
export class SubmitAssessmentDto {
  @ApiProperty()
  @IsObject()
  answers!: Record<string, string | string[]>;
}
