// src/compliance/settings/compliance-settings.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateComplianceSettingsDto {
  @ApiPropertyOptional({
    description: 'Exigir pelo menos 1 evidência para dar uma obrigação por cumprida.',
  })
  @IsOptional()
  @IsBoolean()
  requireEvidenceToFulfill?: boolean;

  @ApiPropertyOptional({ description: 'Dias de antecedência do alerta de prazo.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(90)
  @Type(() => Number)
  reminderDaysBeforeDue?: number;

  @ApiPropertyOptional({ description: 'Prazo (dias) para responder a um pedido de titular.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  @Type(() => Number)
  dsrResponseDays?: number;

  @ApiPropertyOptional({
    description:
      'Horas para avaliar a notificação de uma violação de dados à autoridade (confirmar com jurista).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  @Type(() => Number)
  breachNotificationHours?: number;

  @ApiPropertyOptional({ description: 'Período de segurança (dias) entre marcar e eliminar.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  @Type(() => Number)
  retentionGraceDays?: number;
}
