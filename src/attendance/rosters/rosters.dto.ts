// src/attendance/rosters/rosters.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AttAvailabilityKind, AttRosterStatus } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CoverageRuleDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiProperty({ description: 'Posto/função (ex.: Recepção, Caixa 1).' })
  @IsString()
  @MaxLength(80)
  postName!: string;
  @ApiProperty({ type: [Number], description: '0 = domingo … 6 = sábado' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  weekdays!: number[];
  @ApiProperty({ example: '08:00' }) @Matches(HHMM) startTime!: string;
  @ApiProperty({ example: '16:00' }) @Matches(HHMM) endTime!: string;
  @ApiProperty({ description: 'Mínimo de pessoas (abaixo = descoberto).' })
  @IsInt()
  @Min(1)
  @Max(500)
  minPeople!: number;
  @ApiPropertyOptional({ description: 'Pessoas ideais (abaixo = amarelo).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  idealPeople?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(500) maxPeople?: number;
  @ApiPropertyOptional({
    type: [String],
    description: 'Competências/funções obrigatórias (informativo).',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  requiredSkills?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class RosterDto {
  @ApiProperty() @IsString() @MaxLength(120) name!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiProperty({ example: '2027-03-01' }) @IsDateString() startDate!: string;
  @ApiProperty({ example: '2027-03-31' }) @IsDateString() endDate!: string;
}

export class RosterQueryDto {
  @ApiPropertyOptional({ enum: AttRosterStatus })
  @IsOptional()
  @IsEnum(AttRosterStatus)
  status?: AttRosterStatus;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
}

export class SlotInputDto {
  @ApiProperty({ example: '2027-03-02' }) @IsDateString() date!: string;
  @ApiProperty() @IsString() @MaxLength(80) postName!: string;
  @ApiProperty({ example: '08:00' }) @Matches(HHMM) startTime!: string;
  @ApiProperty({ example: '16:00' }) @Matches(HHMM) endTime!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftTemplateId?: string;
  @ApiPropertyOptional({ description: 'Colaborador; omitido = vaga em aberto.' })
  @IsOptional()
  @IsInt()
  userId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class CreateSlotsDto {
  @ApiProperty({ type: [SlotInputDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ValidateNested({ each: true })
  @Type(() => SlotInputDto)
  slots!: SlotInputDto[];
}

export class UpdateSlotDto {
  @ApiPropertyOptional({ description: 'Atribuir a este colaborador (null para libertar).' })
  @IsOptional()
  @IsInt()
  userId?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) postName?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) startTime?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(HHMM) endTime?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() shiftTemplateId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
  @ApiPropertyOptional({ description: 'Atribuir mesmo com avisos de regras (RH).' })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class SuggestDto {
  @ApiPropertyOptional({ description: 'Gravar as propostas como slots atribuídos (rascunho).' })
  @IsOptional()
  @IsBoolean()
  apply?: boolean;
}

export class PublishRosterDto {
  @ApiPropertyOptional({ description: 'Publicar mesmo com violações/descobertos (só RH).' })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class AvailabilityItemDto {
  @ApiProperty({ example: '2027-03-05' }) @IsDateString() date!: string;
  @ApiProperty({ enum: AttAvailabilityKind })
  @IsEnum(AttAvailabilityKind)
  kind!: AttAvailabilityKind;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class SetAvailabilityDto {
  @ApiProperty({ type: [AvailabilityItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(93)
  @ValidateNested({ each: true })
  @Type(() => AvailabilityItemDto)
  items!: AvailabilityItemDto[];
}

export class AvailabilityQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() userId?: number;
  @ApiPropertyOptional({ example: '2027-03-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-03-31' }) @IsOptional() @IsDateString() to?: string;
}
