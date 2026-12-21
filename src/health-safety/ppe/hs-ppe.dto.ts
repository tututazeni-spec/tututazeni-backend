// src/health-safety/ppe/hs-ppe.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  HsPpeAssignmentStatus,
  HsPpeCategory,
  HsPpeInspectionResult,
  HsRiskCategory,
} from '@prisma/client';

export class CreatePpeTypeDto {
  @ApiProperty({ example: 'CAPACETE' })
  @IsString()
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'O código usa letras maiúsculas, números e _.' })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @ApiProperty({ enum: HsPpeCategory })
  @IsEnum(HsPpeCategory)
  category!: HsPpeCategory;

  @ApiPropertyOptional({ description: 'Normas/certificações (texto livre).' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  standards?: string;

  @ApiPropertyOptional({ description: 'Vida útil em meses.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  lifeMonths?: number;

  @ApiPropertyOptional({ description: 'Periodicidade da inspeção em meses.' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(120)
  inspectionMonths?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  sizes?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  supplier?: string;

  @ApiPropertyOptional({ description: 'Custo unitário (Decimal, string).' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{1,12}(\.\d{1,2})?$/, { message: 'Custo inválido.' })
  unitCost?: string;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional({ enum: HsRiskCategory, isArray: true })
  @IsOptional()
  @IsArray()
  @IsEnum(HsRiskCategory, { each: true })
  riskCategories?: HsRiskCategory[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePpeTypeDto extends PartialType(CreatePpeTypeDto) {}

export class StockMovementDto {
  @ApiProperty()
  @IsString()
  typeId!: string;

  @ApiProperty({ example: 'Armazém central' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  location!: string;

  @ApiProperty({ description: 'Positivo = entrada; negativo = saída.' })
  @IsInt()
  @Min(-100000)
  @Max(100000)
  delta!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @ApiPropertyOptional({ description: 'Stock mínimo (alerta de reposição).' })
  @IsOptional()
  @IsInt()
  @Min(0)
  minQuantity?: number;
}

export class AssignPpeDto {
  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  userId!: number;

  @ApiProperty()
  @IsString()
  typeId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  size?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;

  @ApiPropertyOptional({ description: 'Local de stock de onde sai (baixa automática).' })
  @IsOptional()
  @IsString()
  stockLocation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  costCenter?: string;
}

export class ReturnPpeDto {
  @ApiProperty({
    enum: [
      HsPpeAssignmentStatus.RETURNED,
      HsPpeAssignmentStatus.LOST,
      HsPpeAssignmentStatus.REPLACED,
    ],
  })
  @IsEnum(HsPpeAssignmentStatus)
  status!: HsPpeAssignmentStatus;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;

  @ApiPropertyOptional({ description: 'Devolve o item ao stock deste local.' })
  @IsOptional()
  @IsString()
  stockLocation?: string;
}

export class InspectPpeDto {
  @ApiProperty({ enum: HsPpeInspectionResult })
  @IsEnum(HsPpeInspectionResult)
  result!: HsPpeInspectionResult;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class ListAssignmentsQueryDto {
  @ApiPropertyOptional({ enum: HsPpeAssignmentStatus })
  @IsOptional()
  @IsEnum(HsPpeAssignmentStatus)
  status?: HsPpeAssignmentStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  userId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  typeId?: string;

  @ApiPropertyOptional({
    description: 'true = só os que expiram nos próximos dias de alerta ou já expirados',
  })
  @IsOptional()
  @IsString()
  expiring?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Type(() => Number)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  limit?: number;
}
