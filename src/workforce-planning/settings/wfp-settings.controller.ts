// src/workforce-planning/settings/wfp-settings.controller.ts
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_MANAGE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import { UpdateWfpSettingsDto } from '../wfp.dto';
import { WfpSettingsService } from './wfp-settings.service';

@ApiTags('Planeamento da Força de Trabalho — Definições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/settings')
export class WfpSettingsController {
  constructor(
    private readonly settings: WfpSettingsService,
    private readonly access: WfpAccessService,
  ) {}

  @Get()
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Definições do módulo (moeda, taxas, pressupostos por defeito)' })
  get() {
    return this.settings.get();
  }

  @Patch()
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Atualizar definições' })
  update(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateWfpSettingsDto) {
    this.access.assertCanWrite(user);
    return this.settings.update(user, dto);
  }
}
