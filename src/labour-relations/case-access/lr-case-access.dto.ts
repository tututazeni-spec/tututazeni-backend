// src/labour-relations/case-access/lr-case-access.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { LrCaseRole, LrCaseType } from '@prisma/client';

export class GrantCaseAccessDto {
  @ApiProperty({ enum: LrCaseType })
  @IsEnum(LrCaseType)
  caseType!: LrCaseType;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  caseId!: string;

  @ApiProperty({ description: 'Utilizador que passa a ter acesso.' })
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty({
    enum: LrCaseRole,
    description: 'Papel dentro do caso (não é um role do sistema).',
  })
  @IsEnum(LrCaseRole)
  role!: LrCaseRole;

  @ApiProperty({ description: 'Motivo obrigatório (fica auditado).' })
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;

  @ApiPropertyOptional({ description: 'Acesso temporário: data de expiração.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;
}

export class RevokeCaseAccessDto {
  @ApiProperty()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  reason!: string;
}
