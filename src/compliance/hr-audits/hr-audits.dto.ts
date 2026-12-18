// src/compliance/hr-audits/hr-audits.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { IsDateString } from 'class-validator';

export class GrantAuditorAccessDto {
  @ApiProperty({ description: 'Fim do acesso (ISO). No máximo 365 dias a partir de hoje.' })
  @IsDateString()
  expiresAt!: string;
}
