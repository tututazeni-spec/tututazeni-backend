// src/ai-hr/core/ai-hr.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { AiDataClass, AiFeature, AiSuggestionStatus } from '@prisma/client';

const toBool = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

export class UpdateAiSettingsDto {
  @ApiPropertyOptional({ description: 'Retenção (dias) dos registos de pedidos.' })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3650)
  @Type(() => Number)
  retentionDays?: number;

  @ApiPropertyOptional({ description: 'Retenção (dias) das conversas.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  @Type(() => Number)
  conversationRetentionDays?: number;

  @ApiPropertyOptional({ description: 'Mínimo de pessoas/respostas para mostrar um agregado.' })
  @IsOptional()
  @IsInt()
  @Min(3)
  @Max(100)
  @Type(() => Number)
  minGroupSize?: number;

  @ApiPropertyOptional({ description: 'Quota mensal de tokens do tenant.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  @Type(() => Number)
  monthlyTokenQuota?: number;

  @ApiPropertyOptional({ description: 'Pedidos por utilizador e por dia.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10_000)
  @Type(() => Number)
  userDailyRequests?: number;
}

export class KillSwitchDto {
  @ApiProperty()
  @IsBoolean()
  @Transform(toBool)
  active!: boolean;
}

export class UpdateFeatureDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Transform(toBool)
  enabled?: boolean;

  @ApiPropertyOptional({ enum: AiDataClass })
  @IsOptional()
  @IsEnum(AiDataClass)
  maxDataClass?: AiDataClass;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  modelOverride?: string;

  @ApiPropertyOptional({ description: 'Opções próprias da aba (limiares, etc.).' })
  @IsOptional()
  @IsObject()
  options?: Record<string, unknown>;
}

export class UpdateProviderDto {
  @ApiPropertyOptional({ enum: AiDataClass })
  @IsOptional()
  @IsEnum(AiDataClass)
  maxDataClass?: AiDataClass;

  @ApiPropertyOptional({ description: 'O tenant usa plano pago.' })
  @IsOptional()
  @IsBoolean()
  @Transform(toBool)
  paidPlan?: boolean;

  @ApiPropertyOptional({ description: 'Os termos excluem treino com os dados do cliente.' })
  @IsOptional()
  @IsBoolean()
  @Transform(toBool)
  excludesTraining?: boolean;
}

export class CreatePromptVersionDto {
  @ApiProperty()
  @IsEnum(AiFeature)
  feature!: AiFeature;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  description?: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(8000)
  system!: string;

  @ApiProperty({
    description: 'Modelo com {{variavel}}; os valores entram como dados delimitados.',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  userTemplate!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ActivatePromptVersionDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  version!: number;
}

export class PromptKeyParam {
  @Matches(/^[a-z0-9][a-z0-9._-]{1,79}$/i)
  key!: string;
}

export class SuggestionQueryDto {
  @ApiPropertyOptional({ enum: AiFeature })
  @IsOptional()
  @IsEnum(AiFeature)
  feature?: AiFeature;

  @ApiPropertyOptional({ enum: AiSuggestionStatus })
  @IsOptional()
  @IsEnum(AiSuggestionStatus)
  status?: AiSuggestionStatus;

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

export class DecideSuggestionDto {
  @ApiPropertyOptional({ description: 'Motivo (opcional; recomendado ao rejeitar/editar).' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class EditSuggestionDto extends DecideSuggestionDto {
  @ApiProperty({
    description: 'Conteúdo editado pelo utilizador (substitui o payload ao aplicar).',
  })
  @IsObject()
  payload!: Record<string, unknown>;
}

export class SuggestionFeedbackDto {
  @ApiProperty()
  @IsBoolean()
  @Transform(toBool)
  helpful!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class UpsertConsentNoticeDto {
  @ApiProperty()
  @IsEnum(AiFeature)
  feature!: AiFeature;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  title!: string;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  @MaxLength(8000)
  body!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  @Transform(toBool)
  requiresAcceptance?: boolean;
}

export class UsageQueryDto {
  @ApiPropertyOptional({ description: 'Mês yyyy-mm (UTC); por omissão o actual.' })
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/)
  month?: string;
}

export class RecordEvaluationDto {
  @ApiProperty()
  @IsEnum(AiFeature)
  feature!: AiFeature;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  promptKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  promptVersion?: number;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  total!: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  passed!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  metrics?: Record<string, number>;
}

export class RequestLogQueryDto extends SuggestionQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  userId?: number;
}
