// src/attendance/shifts/shifts.dto.ts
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
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { AttShiftKind, AttSwapStatus } from '@prisma/client';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const COLOR = /^#[0-9A-Fa-f]{6}$/;

export class ShiftTemplateDto {
  @ApiProperty() @IsString() @MaxLength(80) name!: string;
  @ApiPropertyOptional({ example: '#0F1F3D' }) @IsOptional() @Matches(COLOR) color?: string;
  @ApiProperty({ enum: AttShiftKind }) @IsEnum(AttShiftKind) kind!: AttShiftKind;
  @ApiProperty({ example: '22:00' }) @Matches(HHMM) startTime!: string;
  @ApiProperty({
    example: '06:00',
    description: 'Pode ser anterior ao início (turno que atravessa a meia-noite).',
  })
  @Matches(HHMM)
  endTime!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(480) breakMinutes?: number;
  @ApiPropertyOptional({
    description: 'Acréscimo nocturno (%) específico do turno; por omissão, o das definições.',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(500)
  nightPremiumPct?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class RotationDto {
  @ApiProperty() @IsString() @MaxLength(80) name!: string;
  @ApiProperty({
    description:
      'Sequência do ciclo: id do modelo de turno por dia, ou null para folga. Ex.: [M, M, N, N, null, null].',
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(60)
  pattern!: Array<string | null>;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;
}

export class RotationMemberDto {
  @ApiProperty() @IsInt() userId!: number;
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() startDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() endDate?: string;
  @ApiPropertyOptional({ description: 'Posição inicial no ciclo (desfasa colaboradores).' })
  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;
}

export class GenerateRotationDto {
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional({ description: 'Substituir turnos já planeados (DRAFT) nesses dias.' })
  @IsOptional()
  @IsBoolean()
  overwriteDrafts?: boolean;
}

export class AssignShiftDto {
  @ApiProperty() @IsInt() userId!: number;
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() date!: string;
  @ApiPropertyOptional({ description: 'Modelo de turno; null/omitido = folga.' })
  @ValidateIf(o => o.templateId !== null && o.templateId !== undefined)
  @IsString()
  templateId?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class BulkAssignShiftDto {
  @ApiProperty({ type: [AssignShiftDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @Type(() => AssignShiftDto)
  items!: AssignShiftDto[];
}

export class GridQueryDto {
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
}

export class MyShiftsQueryDto {
  @ApiPropertyOptional({ example: '2027-01-04' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-02-04' }) @IsOptional() @IsDateString() to?: string;
}

export class PublishShiftsDto {
  @ApiProperty({ example: '2027-01-04' }) @IsDateString() from!: string;
  @ApiProperty({ example: '2027-01-31' }) @IsDateString() to!: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() departmentId?: number;
  @ApiPropertyOptional({
    description: 'Publicar mesmo com violações e/ou sem a antecedência mínima (só RH).',
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

export class CreateSwapDto {
  @ApiProperty({ description: 'Colega com quem se propõe trocar.' }) @IsInt() peerId!: number;
  @ApiProperty({ example: '2027-01-12', description: 'O meu dia a ceder.' })
  @IsDateString()
  requesterDate!: string;
  @ApiProperty({ example: '2027-01-13', description: 'O dia do colega a receber.' })
  @IsDateString()
  peerDate!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class PeerResponseDto {
  @ApiProperty() @IsBoolean() accept!: boolean;
}

export class DecideSwapDto {
  @ApiProperty() @IsBoolean() approve!: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class SwapQueryDto {
  @ApiPropertyOptional({ enum: AttSwapStatus })
  @IsOptional()
  @IsEnum(AttSwapStatus)
  status?: AttSwapStatus;
}
