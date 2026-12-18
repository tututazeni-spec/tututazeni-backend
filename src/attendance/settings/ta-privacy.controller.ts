// src/attendance/settings/ta-privacy.controller.ts
import { Body, Controller, Get, HttpCode, HttpStatus, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_ADMIN_ROLES, TA_BASE, TA_SELF_ROLES } from '../core/ta.constants';
import { TaPrivacyService } from './ta-privacy.service';

export class RunRetentionDto {
  /** Só conta o que seria anonimizado, sem alterar nada. */
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

@ApiTags('Time & Attendance — Privacidade (LPDP)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/privacy`)
export class TaPrivacyController {
  constructor(private readonly privacy: TaPrivacyService) {}

  @Get('my-data')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Exportar os próprios dados de ponto (direito de acesso e portabilidade — Lei 22/11)',
  })
  myData(@CurrentUser() user: CurrentUserData) {
    return this.privacy.exportOwnData(user);
  }

  @Post('retention/run')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({
    summary: 'Aplicar a retenção já (anonimiza a localização antiga); `dryRun` só conta — auditado',
  })
  runRetention(@CurrentUser() user: CurrentUserData, @Body() dto: RunRetentionDto) {
    return this.privacy.runRetention(user, dto.dryRun ?? false);
  }
}
