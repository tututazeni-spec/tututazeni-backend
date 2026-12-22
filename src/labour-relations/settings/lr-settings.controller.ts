// src/labour-relations/settings/lr-settings.controller.ts
import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { assertCanWrite } from '../lr-access';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrSettingsService } from './lr-settings.service';
import { UpdateLrSettingsDto } from './lr-settings.dto';

@ApiTags('Relações Laborais — Definições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('labour-relations/settings')
export class LrSettingsController {
  constructor(private readonly settings: LrSettingsService) {}

  @Get()
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Definições do módulo (prazos e regras por tenant)' })
  get() {
    return this.settings.get();
  }

  @Patch()
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Atualizar definições' })
  update(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateLrSettingsDto) {
    assertCanWrite(user);
    return this.settings.update(user, dto);
  }
}
