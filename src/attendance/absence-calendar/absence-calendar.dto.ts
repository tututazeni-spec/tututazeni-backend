// src/attendance/absence-calendar/absence-calendar.dto.ts
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export const CALENDAR_KINDS = [
  'LEAVE',
  'ABSENCE',
  'JUSTIFIED',
  'COMPENSATION',
  'TRAINING',
  'EVENT',
  'ABSENT',
  'DAY_OFF',
  'SHIFT',
] as const;

export class CalendarQueryDto {
  @ApiPropertyOptional({
    enum: ['MY', 'TEAM', 'COMPANY'],
    description: 'Individual, equipa/departamento ou empresa.',
  })
  @IsOptional()
  @IsIn(['MY', 'TEAM', 'COMPANY'])
  view?: 'MY' | 'TEAM' | 'COMPANY';
  @ApiPropertyOptional({ example: '2027-02-01' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ example: '2027-02-28' }) @IsOptional() @IsDateString() to?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() departmentId?: number;
  @ApiPropertyOptional({ description: 'Vista individual de um colaborador do âmbito.' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  userId?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() search?: string;
  @ApiPropertyOptional({
    enum: CALENDAR_KINDS,
    isArray: true,
    description: 'Filtro por tipo (separado por vírgulas).',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value))
  @IsArray()
  @IsIn(CALENDAR_KINDS as unknown as string[], { each: true })
  kinds?: Array<(typeof CALENDAR_KINDS)[number]>;
}

export class MarkAbsenceDto {
  @ApiProperty() @IsInt() userId!: number;
  @ApiProperty({ example: '2027-02-10' }) @IsDateString() date!: string;
  @ApiPropertyOptional({ example: '2027-02-12' }) @IsOptional() @IsDateString() dateTo?: string;
  @ApiProperty({ description: 'Código do tipo de justificação.' }) @IsString() typeCode!: string;
  @ApiProperty({ description: 'Motivo obrigatório.' }) @IsString() @MaxLength(500) reason!: string;
}
