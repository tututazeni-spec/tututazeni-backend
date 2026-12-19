// src/labour-relations/settings/lr-settings.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { LrDeadlineMode } from '@prisma/client';

// Prazos legais: null limpa o valor (volta a «por configurar»). Validar sempre com jurista.
function optInt(max: number) {
  return [IsOptional(), IsInt(), Min(0), Max(max), Type(() => Number)];
}
function apply(decorators: PropertyDecorator[]): PropertyDecorator {
  return (target, key) => decorators.forEach(d => d(target, key));
}

export class UpdateLrSettingsDto {
  @ApiPropertyOptional({ description: 'Ativa a aba de gestão sindical.' })
  @IsOptional()
  @IsBoolean()
  unionModuleEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Permite denúncias anónimas.' })
  @IsOptional()
  @IsBoolean()
  anonymousChannelEnabled?: boolean;

  @ApiPropertyOptional({ enum: LrDeadlineMode })
  @IsOptional()
  @IsEnum(LrDeadlineMode)
  deadlineMode?: LrDeadlineMode;

  @ApiPropertyOptional({ description: 'Dias de antecedência dos alertas de prazo.' })
  @apply(optInt(60))
  reminderDaysBeforeDue?: number;

  @ApiPropertyOptional({ description: 'Mínimo de casos para mostrar um agregado.' })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(100)
  @Type(() => Number)
  aggregateMinGroupSize?: number;

  @ApiPropertyOptional({ description: 'Prazo da análise preliminar (dias).' })
  @apply(optInt(3650))
  preliminaryAnalysisDays?: number;

  @ApiPropertyOptional({ description: 'Prazo de resposta à nota de culpa (dias).' })
  @apply(optInt(3650))
  chargeResponseDays?: number;

  @ApiPropertyOptional({ description: 'Prazo para decidir (dias).' })
  @apply(optInt(3650))
  decisionDays?: number;

  @ApiPropertyOptional({ description: 'Prazo de recurso/impugnação (dias).' })
  @apply(optInt(3650))
  appealDays?: number;

  @ApiPropertyOptional({ description: 'Prescrição do procedimento (dias).' })
  @apply(optInt(36500))
  prescriptionDays?: number;

  @ApiPropertyOptional({ description: 'Relevância para reincidência (meses).' })
  @apply(optInt(600))
  recidivismRelevanceMonths?: number;

  @ApiPropertyOptional({ description: 'Prazo de confirmação de receção de denúncia (dias).' })
  @apply(optInt(365))
  complaintAckDays?: number;

  @ApiPropertyOptional({ description: 'Prazo de conclusão de denúncia (dias).' })
  @apply(optInt(3650))
  complaintConclusionDays?: number;

  @ApiPropertyOptional({ description: 'Retenção dos processos encerrados (meses).' })
  @apply(optInt(1200))
  retentionMonths?: number;
}
