// src/ai-hr/hr-assistant/hr-assistant.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export enum AssistantMode {
  /** Consultas assistidas (ferramentas internas, só leitura). */
  ASK = 'ASK',
  /** Redação assistida. */
  DRAFT = 'DRAFT',
  /** Resumo de um texto colado pelo utilizador. */
  SUMMARIZE = 'SUMMARIZE',
  /** Próximos passos, listas de verificação e modelos. */
  TASKS = 'TASKS',
}

export class AssistantChatDto {
  @ApiPropertyOptional({ description: 'Conversa existente; omitir para iniciar uma nova.' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  conversationId?: string;

  @ApiProperty({ enum: AssistantMode })
  @IsEnum(AssistantMode)
  mode!: AssistantMode;

  @ApiProperty({ maxLength: 8000 })
  @IsString()
  @MinLength(2)
  @MaxLength(8000)
  message!: string;
}

export class AssistantMessageFeedbackDto {
  @ApiProperty()
  @IsBoolean()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  helpful!: boolean;
}
