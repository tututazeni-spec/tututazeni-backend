// src/compliance/settings/compliance-settings.controller.ts
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_DPO_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { ComplianceSettingsService } from './compliance-settings.service';
import { UpdateComplianceSettingsDto } from './compliance-settings.dto';

@ApiTags('Compliance — Definições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/settings')
export class ComplianceSettingsController {
  constructor(private readonly settings: ComplianceSettingsService) {}

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Definições do módulo (prazos e regras)' })
  get() {
    return this.settings.get();
  }

  @Patch()
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Actualizar definições (só o administrador/DPO)' })
  update(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateComplianceSettingsDto) {
    return this.settings.update(user, dto);
  }
}
