// src/recruitment/talent-pool/talent-pool.dto.ts
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { RecruitmentPoolKind, RecruitmentReferralStatus } from '@prisma/client';
import { BaseFilterDto } from '../../common/dtos/pagination.dto';

export class CreatePoolDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: RecruitmentPoolKind })
  @IsOptional()
  @IsEnum(RecruitmentPoolKind)
  kind?: RecruitmentPoolKind;
}

export class UpdatePoolDto extends PartialType(CreatePoolDto) {}

export class AddMemberDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  candidateId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class MemberQueryDto extends BaseFilterDto {
  @ApiPropertyOptional({ description: 'Pesquisa por nome.' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ description: 'Competências (vírgula) — qualquer uma.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  skills?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  location?: string;
}

export class CampaignDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject!: string;

  @ApiProperty({ description: 'Corpo do e-mail; {{nome}} é substituído pelo 1.º nome.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  body!: string;
}

export class ReferralDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  fullName!: string;

  @ApiProperty()
  @IsEmail()
  @MaxLength(200)
  email!: string;

  @ApiPropertyOptional({ description: 'Porque o recomenda (opcional).' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class SetReferralStatusDto {
  @ApiProperty({ enum: RecruitmentReferralStatus })
  @IsEnum(RecruitmentReferralStatus)
  status!: RecruitmentReferralStatus;
}

export class BulkAnonymizeDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsString({ each: true })
  candidateIds!: string[];
}
