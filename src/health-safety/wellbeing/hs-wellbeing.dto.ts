// src/health-safety/wellbeing/hs-wellbeing.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { HsSupportStatus, HsWellbeingCategory, HsWellbeingStatus } from '@prisma/client';

export class CreateProgramDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ enum: HsWellbeingCategory })
  @IsEnum(HsWellbeingCategory)
  category!: HsWellbeingCategory;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  startsAt!: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  endsAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  responsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  capacity?: number;

  @ApiPropertyOptional({ description: 'Orçamento (Decimal, string).' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'Orçamento inválido.' })
  budget?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  online?: boolean;

  @ApiPropertyOptional({ description: 'Campanha de saúde (vacinação, rastreio, semana temática).' })
  @IsOptional()
  @IsBoolean()
  isCampaign?: boolean;

  @ApiPropertyOptional({ description: 'Evento corporativo associado.' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  eventId?: number;
}

export class UpdateProgramDto extends PartialType(CreateProgramDto) {
  @ApiPropertyOptional({ enum: HsWellbeingStatus })
  @IsOptional()
  @IsEnum(HsWellbeingStatus)
  status?: HsWellbeingStatus;
}

export class FeedbackDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(5)
  score!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  text?: string;
}

export class SurveyQuestionDto {
  @ApiProperty({ example: 'q1' })
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{1,40}$/)
  id!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(400)
  text!: string;

  @ApiProperty({ description: 'Máximo da escala (configurável).' })
  @IsInt()
  @Min(2)
  @Max(10)
  scaleMax!: number;
}

export class CreateSurveyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ type: [SurveyQuestionDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SurveyQuestionDto)
  questions!: SurveyQuestionDto[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  opensAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  closesAt?: Date;
}

export class RespondSurveyDto {
  @ApiProperty({ description: 'Respostas: { [idDaPergunta]: valor na escala }.' })
  @IsObject()
  answers!: Record<string, number>;
}

export class CreateSupportRequestDto {
  @ApiProperty({ description: 'Mensagem confidencial (cifrada).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  message!: string;
}

export class UpdateSupportRequestDto {
  @ApiPropertyOptional({ enum: HsSupportStatus })
  @IsOptional()
  @IsEnum(HsSupportStatus)
  status?: HsSupportStatus;

  @ApiPropertyOptional({ description: 'Atribuir a si próprio.' })
  @IsOptional()
  @IsBoolean()
  assignToMe?: boolean;
}
