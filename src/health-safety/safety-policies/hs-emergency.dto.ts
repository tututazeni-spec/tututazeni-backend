// src/health-safety/safety-policies/hs-emergency.dto.ts
// Planos de emergência: brigadas, pontos de encontro, contactos e simulacros.
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { HsBrigadeRole } from '@prisma/client';

export class AddBrigadeMemberDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty({ enum: HsBrigadeRole })
  @IsEnum(HsBrigadeRole)
  role!: HsBrigadeRole;

  @ApiPropertyOptional({ description: 'Suplente da função.' })
  @IsOptional()
  @IsBoolean()
  isDeputy?: boolean;
}

export class CreateAssemblyPointDto {
  @ApiProperty({ example: 'Ponto A' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 'Parque de estacionamento norte' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  location!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100000)
  @Type(() => Number)
  capacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateAssemblyPointDto extends PartialType(CreateAssemblyPointDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateEmergencyContactDto {
  @ApiProperty({ example: 'Bombeiros' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: '115' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  phone!: string;

  @ApiPropertyOptional({ example: 'Serviço público' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  kind?: string;
}

export class ScheduleDrillDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  scenario?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  plannedAt!: Date;

  @ApiPropertyOptional({ description: 'Duração prevista, em minutos.' })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(1440)
  @Type(() => Number)
  durationMin?: number;

  @ApiPropertyOptional({
    description: 'Departamento convocado (inscrição obrigatória). Vazio = só a brigada.',
  })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;
}

export class CompleteDrillDto {
  @ApiPropertyOptional({ description: 'Tempo total de evacuação (segundos).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(86400)
  @Type(() => Number)
  evacuationSeconds?: number;

  @ApiPropertyOptional({ description: 'Por omissão, as presenças registadas no Evento.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Type(() => Number)
  presentCount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  observations?: string;
}
