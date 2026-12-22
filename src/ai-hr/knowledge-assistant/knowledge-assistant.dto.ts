// src/ai-hr/knowledge-assistant/knowledge-assistant.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class KnowledgeAskDto {
  @ApiPropertyOptional({ description: 'Conversa existente; omitir para iniciar uma nova.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  conversationId?: string;

  @ApiProperty({ maxLength: 1000 })
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  question!: string;
}

export class KnowledgeFeedbackDto {
  @ApiProperty()
  @IsBoolean()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  helpful!: boolean;
}

export class KnowledgeSourceFlagsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() KNOWLEDGE_ARTICLE?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() LIBRARY?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() DOCUMENT?: boolean;
}

export class UpdateKnowledgeSourcesDto {
  @ApiPropertyOptional({ type: KnowledgeSourceFlagsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeSourceFlagsDto)
  sources?: KnowledgeSourceFlagsDto;

  @ApiPropertyOptional({ description: 'Palavras que excluem um documento da indexação.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  excludeKeywords?: string[];

  @ApiPropertyOptional({ description: 'Minutos poupados por pergunta respondida (KPI).' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(240)
  minutesPerAnswer?: number;
}
