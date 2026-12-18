// src/attendance/schedules/schedules.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_ADMIN_ROLES, TA_BASE, TA_READ_ROLES, TA_SELF_ROLES } from '../core/ta.constants';
import { SchedulesService } from './schedules.service';
import {
  AssignScheduleDto,
  AssignmentQueryDto,
  ConflictQueryDto,
  CreateScheduleDto,
  EndAssignmentDto,
  ScheduleQueryDto,
  UpdateScheduleDto,
  WeekPreviewQueryDto,
} from './schedules.dto';

@ApiTags('Time & Attendance — Horários')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/schedules`)
export class SchedulesController {
  constructor(private readonly schedules: SchedulesService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('preview')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Horário efectivo por dia (o próprio ou, com âmbito, de um colaborador da equipa)',
  })
  preview(@CurrentUser() user: CurrentUserData, @Query() q: WeekPreviewQueryDto) {
    return this.schedules.preview(user, q);
  }

  @Get('conflicts')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Atribuições sobrepostas e colaboradores sem horário' })
  conflicts(@Query() q: ConflictQueryDto) {
    return this.schedules.conflicts(q);
  }

  @Get('assignments')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Histórico de atribuições de horários' })
  listAssignments(@Query() q: AssignmentQueryDto) {
    return this.schedules.listAssignments(q);
  }

  @Post('assignments')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({
    summary:
      'Atribuir um horário (colectivo, individual ou em massa) — fecha a atribuição anterior',
  })
  assign(@CurrentUser() user: CurrentUserData, @Body() dto: AssignScheduleDto) {
    return this.schedules.assign(user, dto);
  }

  @Patch('assignments/:id/end')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Terminar uma atribuição (o histórico nunca é apagado)' })
  endAssignment(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: EndAssignmentDto,
  ) {
    return this.schedules.endAssignment(user, id, dto);
  }

  @Get()
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Modelos de horário' })
  list(@Query() q: ScheduleQueryDto) {
    return this.schedules.list(q);
  }

  @Post()
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar modelo de horário' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateScheduleDto) {
    return this.schedules.create(user, dto);
  }

  @Get(':id')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe de um modelo de horário' })
  get(@Param('id') id: string) {
    return this.schedules.get(id);
  }

  @Put(':id')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar modelo de horário' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateScheduleDto,
  ) {
    return this.schedules.update(user, id, dto);
  }

  @Post(':id/duplicate')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Duplicar horário' })
  duplicate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.schedules.duplicate(user, id);
  }

  @Post(':id/archive')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Arquivar horário (sem atribuições em vigor)' })
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.schedules.setArchived(user, id, true);
  }

  @Post(':id/unarchive')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Repor horário arquivado' })
  unarchive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.schedules.setArchived(user, id, false);
  }
}
