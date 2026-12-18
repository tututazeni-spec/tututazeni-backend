// src/attendance/settings/ta-settings.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_ADMIN_ROLES, TA_BASE, TA_SELF_ROLES } from '../core/ta.constants';
import { TaSettingsService } from './ta-settings.service';
import {
  HolidayDto,
  HolidayQueryDto,
  JustificationTypeDto,
  UpdateHolidayDto,
  UpdateTaSettingsDto,
} from './ta-settings.dto';

@ApiTags('Time & Attendance — Definições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/settings`)
export class TaSettingsController {
  constructor(private readonly settings: TaSettingsService) {}

  @Get()
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Definições do tenant (regras legais, tolerâncias, banco de horas, alertas)',
  })
  get() {
    return this.settings.get();
  }

  @Put()
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar as definições (ADMIN/RH) — auditado' })
  update(@Body() dto: UpdateTaSettingsDto, @CurrentUser() user: CurrentUserData) {
    return this.settings.update(user.id, dto);
  }

  // Rotas fixas antes das parametrizadas.

  @Get('justification-types')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Tipos de justificação (com/sem impacto remuneratório)' })
  listTypes() {
    return this.settings.listJustificationTypes();
  }

  @Post('justification-types')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar/actualizar um tipo de justificação' })
  upsertType(@Body() dto: JustificationTypeDto, @CurrentUser() user: CurrentUserData) {
    return this.settings.upsertJustificationType(user.id, dto);
  }

  @Get('holidays')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Feriados, pontes e encerramentos do tenant' })
  listHolidays(@Query() q: HolidayQueryDto) {
    return this.settings.listHolidays(q);
  }

  @Post('holidays')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar feriado / ponte / encerramento' })
  createHoliday(@Body() dto: HolidayDto, @CurrentUser() user: CurrentUserData) {
    return this.settings.createHoliday(user.id, dto);
  }

  @Patch('holidays/:id')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar feriado' })
  updateHoliday(
    @Param('id') id: string,
    @Body() dto: UpdateHolidayDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.settings.updateHoliday(user.id, id, dto);
  }

  @Delete('holidays/:id')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Remover feriado' })
  removeHoliday(@Param('id') id: string, @CurrentUser() user: CurrentUserData) {
    return this.settings.removeHoliday(user.id, id);
  }
}
