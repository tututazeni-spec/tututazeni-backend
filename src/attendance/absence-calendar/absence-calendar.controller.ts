// src/attendance/absence-calendar/absence-calendar.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_BASE, TA_MANAGER_ROLES, TA_SELF_ROLES } from '../core/ta.constants';
import { AbsenceCalendarService } from './absence-calendar.service';
import { CalendarQueryDto, MarkAbsenceDto } from './absence-calendar.dto';

@ApiTags('Time & Attendance — Calendário de ausências')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/calendar`)
export class AbsenceCalendarController {
  constructor(private readonly calendar: AbsenceCalendarService) {}

  @Get()
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Calendário (o meu, da equipa/departamento ou da empresa) com cobertura e privacidade',
  })
  get(@CurrentUser() user: CurrentUserData, @Query() q: CalendarQueryDto) {
    return this.calendar.getCalendar(user, q);
  }

  @Get('export/ics')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Exportar o calendário em ICS' })
  exportIcs(@CurrentUser() user: CurrentUserData, @Query() q: CalendarQueryDto) {
    return this.calendar.exportIcs(user, q);
  }

  @Post('absences')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Marcar ausência de um colaborador (RH/gestor, com motivo)' })
  mark(@CurrentUser() user: CurrentUserData, @Body() dto: MarkAbsenceDto) {
    return this.calendar.markAbsence(user, dto);
  }
}
