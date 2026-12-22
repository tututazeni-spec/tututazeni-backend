// src/health-safety/safety-policies/hs-policies.dto.ts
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
  ValidateNested,
} from 'class-validator';
import { HsInspectionStatus, HsPolicyKind, HsPolicyStatus, HsRiskLevel } from '@prisma/client';

export class CreatePolicyDto {
  @ApiProperty({ example: 'POL-001' })
  @IsString()
  @Matches(/^[A-Z0-9_-]{2,40}$/, { message: 'O código usa letras maiúsculas, números, - e _.' })
  code!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ enum: HsPolicyKind })
  @IsOptional()
  @IsEnum(HsPolicyKind)
  kind?: HsPolicyKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ type: [Number], description: 'Vazio = toda a empresa.' })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  departmentIds?: number[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  reviewDate?: Date;

  @ApiProperty({ description: 'Conteúdo da 1.ª versão.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100000)
  content!: string;

  @ApiPropertyOptional({ description: 'Anexo carregado em /uploads (HS_POLICY_ATTACHMENT).' })
  @IsOptional()
  @IsString()
  fileId?: string;
}

export class UpdatePolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  departmentIds?: number[];

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  positionIds?: number[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  ownerId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  reviewDate?: Date;
}

export class NewPolicyVersionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100000)
  content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeNote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  fileId?: string;
}

export class ListPoliciesQueryDto {
  @ApiPropertyOptional({ enum: HsPolicyStatus })
  @IsOptional()
  @IsEnum(HsPolicyStatus)
  status?: HsPolicyStatus;

  @ApiPropertyOptional({ enum: HsPolicyKind })
  @IsOptional()
  @IsEnum(HsPolicyKind)
  kind?: HsPolicyKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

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

export class ChecklistItemDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  item!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  ok?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class FindingInputDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;

  @ApiPropertyOptional({ enum: HsRiskLevel })
  @IsOptional()
  @IsEnum(HsRiskLevel)
  severity?: HsRiskLevel;

  @ApiPropertyOptional({ description: 'Responsável da ação corretiva (cria a ação em conjunto).' })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  actionResponsibleId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  actionDueAt?: Date;
}

export class CreateInspectionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  location?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  plannedAt!: Date;

  @ApiProperty()
  @IsInt()
  @Type(() => Number)
  inspectorId!: number;

  @ApiPropertyOptional({
    type: [ChecklistItemDto],
    description: 'Checklist configurável por local/área.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  checklist?: ChecklistItemDto[];
}

export class CompleteInspectionDto {
  @ApiProperty({ type: [ChecklistItemDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ChecklistItemDto)
  checklist!: ChecklistItemDto[];

  @ApiPropertyOptional({ type: [FindingInputDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => FindingInputDto)
  findings?: FindingInputDto[];
}

export class ListInspectionsQueryDto {
  @ApiPropertyOptional({ enum: HsInspectionStatus })
  @IsOptional()
  @IsEnum(HsInspectionStatus)
  status?: HsInspectionStatus;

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

export class CreateMeetingDto {
  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  heldAt!: Date;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiPropertyOptional({ type: [Number] })
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  attendeeIds?: number[];

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(20000)
  minutes!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  decisions?: string;
}

export class CreateEquipmentDto {
  @ApiProperty({ example: 'Extintor' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  kind!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  location!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  reference?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  lastCheckAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  nextCheckAt?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;
}

export class UpdateEquipmentDto extends PartialType(CreateEquipmentDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
