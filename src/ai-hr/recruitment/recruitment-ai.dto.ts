// src/ai-hr/recruitment/recruitment-ai.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsString, MaxLength } from 'class-validator';
import {
  GENERATE_KINDS,
  GenerateKind,
  MESSAGE_PURPOSES,
  MessagePurpose,
} from './recruitment-ai.constants';

export class GenerateTextDto {
  @ApiProperty({ enum: GENERATE_KINDS })
  @IsIn(GENERATE_KINDS)
  kind!: GenerateKind;

  @ApiProperty()
  @IsString()
  @MaxLength(60)
  vacancyId!: string;
}

export class MessageDraftDto {
  @ApiProperty()
  @IsString()
  @MaxLength(60)
  applicationId!: string;

  @ApiProperty({ enum: MESSAGE_PURPOSES })
  @IsIn(MESSAGE_PURPOSES)
  purpose!: MessagePurpose;
}

export class InterviewSummaryDto {
  @ApiProperty()
  @IsString()
  @MaxLength(60)
  interviewId!: string;
}
