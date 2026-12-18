// src/recruitment/interviews/interviews.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  RecruitmentInterviewMode,
  RecruitmentInterviewStatus,
  RecruitmentInterviewType,
  RecruitmentRecommendation,
} from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export class CreateInterviewDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  applicationId!: string;

  @ApiProperty({ enum: RecruitmentInterviewType })
  @IsEnum(RecruitmentInterviewType)
  type!: RecruitmentInterviewType;

  @ApiPropertyOptional({ enum: RecruitmentInterviewMode })
  @IsOptional()
  @IsEnum(RecruitmentInterviewMode)
  mode?: RecruitmentInterviewMode;

  @ApiProperty()
  @IsDateString()
  scheduledAt!: string;

  @ApiPropertyOptional({ default: 60 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(480)
  @Type(() => Number)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiPropertyOptional({ description: 'Ligação Zoom/Teams (http/https).' })
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(500)
  meetingUrl?: string;

  @ApiProperty({
    type: [Number],
    description: 'Entrevistadores (ids de utilizador). O 1.º é o líder.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsInt({ each: true })
  @Type(() => Number)
  participantIds!: number[];

  @ApiPropertyOptional({ description: 'Prazo para os entrevistadores submeterem a ficha.' })
  @IsOptional()
  @IsDateString()
  scorecardDueAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class RescheduleInterviewDto {
  @ApiProperty()
  @IsDateString()
  scheduledAt!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(480)
  @Type(() => Number)
  durationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(500)
  meetingUrl?: string;
}

export class CancelInterviewDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class InterviewQueryDto extends BaseFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ enum: RecruitmentInterviewStatus })
  @IsOptional()
  @IsEnum(RecruitmentInterviewStatus)
  status?: RecruitmentInterviewStatus;

  @ApiPropertyOptional({ description: 'Só as minhas entrevistas (como entrevistador).' })
  @IsOptional()
  @IsString()
  mine?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  applicationId?: string;
}

export class SubmitScorecardDto {
  @ApiProperty({ description: 'Nota 1–5 por critério: { "Comunicação": 4, … }.' })
  @IsObject()
  scores!: Record<string, number>;

  @ApiProperty({ enum: RecruitmentRecommendation })
  @IsEnum(RecruitmentRecommendation)
  recommendation!: RecruitmentRecommendation;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  comments?: string;
}

export class CompareQueryDto {
  @ApiProperty({ description: 'Ids de candidaturas separados por vírgula (2–6).' })
  @IsString()
  @IsNotEmpty()
  applicationIds!: string;
}
