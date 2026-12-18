// src/recruitment/cv-screening/cv-screening.dto.ts
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNotEmpty, IsString, Max, MaxLength, Min } from 'class-validator';

export class OverrideScreeningDto {
  @ApiProperty({ minimum: 0, maximum: 100 })
  @IsInt()
  @Min(0)
  @Max(100)
  @Type(() => Number)
  score!: number;

  @ApiProperty({ description: 'Motivo da correção (obrigatório).' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class VacancyQueryDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  vacancyId!: string;
}
