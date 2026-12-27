// src/recruitment/settings/recruitment-settings.dto.ts
import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { RecruitmentApprovalRole } from '@prisma/client';
import { FILE_POLICIES } from '../../common/files/file-policies';
import { IsAllowedFileUrl } from '../../common/validators/is-allowed-file-url.validator';

export class UpdateRecruitmentSettingsDto {
  @ApiPropertyOptional({ description: 'Activa/desactiva o portal público de carreiras.' })
  @IsOptional()
  @IsBoolean()
  portalEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Slug público do portal (minúsculas, números e hífens).' })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'portalSlug inválido (use minúsculas, números e hífens)',
  })
  @MaxLength(60)
  portalSlug?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.CARD_IMAGE })
  portalLogoUrl?: string;

  @ApiPropertyOptional({ example: '#0F1F3D' })
  @IsOptional()
  @IsString()
  @Matches(/^#[0-9A-Fa-f]{6}$/, {
    message: 'portalPrimaryColor deve ser uma cor hexadecimal (#RRGGBB)',
  })
  portalPrimaryColor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsAllowedFileUrl(undefined, { inline: FILE_POLICIES.IMAGE })
  portalBannerUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  portalAboutText?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  portalSeoTitle?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  portalSeoDescription?: string;

  @ApiPropertyOptional({ enum: RecruitmentApprovalRole, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(4)
  @IsEnum(RecruitmentApprovalRole, { each: true })
  requisitionChain?: RecruitmentApprovalRole[];

  @ApiPropertyOptional({ enum: RecruitmentApprovalRole, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(4)
  @IsEnum(RecruitmentApprovalRole, { each: true })
  offerChain?: RecruitmentApprovalRole[];

  @ApiPropertyOptional({ description: 'Dias de retenção de dados de candidatos (30–3650).' })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(3650)
  defaultRetentionDays?: number;

  @ApiPropertyOptional({ description: 'Dias parada numa etapa até gerar alerta de SLA (1–90).' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  applicationSlaDays?: number;

  @ApiPropertyOptional({
    description: 'Bloqueia o envio da proposta até concluir verificações obrigatórias.',
  })
  @IsOptional()
  @IsBoolean()
  requireReferenceBeforeOffer?: boolean;
}
