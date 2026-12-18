// src/attendance/attendance-records/attendance-records.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import {
  TA_ADMIN_ROLES,
  TA_BASE,
  TA_MANAGER_ROLES,
  TA_READ_ROLES,
  TA_SELF_ROLES,
} from '../core/ta.constants';
import { AttendanceRecordsService } from './attendance-records.service';
import {
  ClosePeriodDto,
  ClosePreviewQueryDto,
  CreateJustificationDto,
  DaysQueryDto,
  DecideReopenDto,
  JustificationQueryDto,
  MassJustifyDto,
  RecalculateDto,
  ReopenPeriodDto,
  ReviewJustificationDto,
} from './attendance-records.dto';

@ApiTags('Time & Attendance — Assiduidade')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/records`)
export class AttendanceRecordsController {
  constructor(private readonly records: AttendanceRecordsService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('days')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary:
      'Apuramento diário (diária, mensal por colaborador ou por departamento) — âmbito por perfil',
  })
  days(@CurrentUser() user: CurrentUserData, @Query() q: DaysQueryDto) {
    return this.records.days(user, q);
  }

  @Get('sheet/:userId')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Folha de ponto de um colaborador (dias + totais)' })
  sheet(
    @CurrentUser() user: CurrentUserData,
    @Param('userId') userId: string,
    @Query('from') from: string,
    @Query('to') to: string,
  ) {
    return this.records.sheet(user, Number(userId), from, to);
  }

  @Get('kpis')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'KPIs: taxa de presença, absentismo, atrasos, faltas injustificadas' })
  kpis(
    @CurrentUser() user: CurrentUserData,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.records.kpis(user, from, to, departmentId ? Number(departmentId) : undefined);
  }

  @Get('export')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Exportar a folha de ponto (CSV)' })
  exportSheet(@CurrentUser() user: CurrentUserData, @Query() q: DaysQueryDto) {
    return this.records.exportSheet(user, q);
  }

  @Post('recalculate')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Recalcular o período (enquanto não estiver fechado)' })
  recalculate(@CurrentUser() user: CurrentUserData, @Body() dto: RecalculateDto) {
    return this.records.recalculate(user, dto);
  }

  @Get('justifications')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Justificações (próprias, da equipa ou todas, conforme o perfil)' })
  listJustifications(@CurrentUser() user: CurrentUserData, @Query() q: JustificationQueryDto) {
    return this.records.listJustifications(user, q);
  }

  @Post('justifications')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Submeter justificação de falta/atraso (motivo + anexo)' })
  createJustification(@CurrentUser() user: CurrentUserData, @Body() dto: CreateJustificationDto) {
    return this.records.createJustification(user, dto);
  }

  @Post('justifications/mass')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Justificar em massa (RH/gestor)' })
  massJustify(@CurrentUser() user: CurrentUserData, @Body() dto: MassJustifyDto) {
    return this.records.massJustify(user, dto);
  }

  @Post('justifications/:id/review')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar/rejeitar justificação' })
  review(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReviewJustificationDto,
  ) {
    return this.records.reviewJustification(user, id, dto);
  }

  @Get('closes')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Fechos de período' })
  closes() {
    return this.records.listCloses();
  }

  @Get('closes/preview')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Pré-validação do fecho (bloqueios e pendências)' })
  closePreview(@CurrentUser() user: CurrentUserData, @Query() q: ClosePreviewQueryDto) {
    return this.records.closePreview(user, q);
  }

  @Post('closes')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({
    summary: 'Fechar período: bloqueia alterações e envia os dados à folha de salários',
  })
  close(@CurrentUser() user: CurrentUserData, @Body() dto: ClosePeriodDto) {
    return this.records.closePeriod(user, dto);
  }

  @Post('closes/:id/reopen-request')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Pedir reabertura de um período fechado (motivo obrigatório)' })
  requestReopen(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReopenPeriodDto,
  ) {
    return this.records.requestReopen(user, id, dto);
  }

  @Post('closes/:id/reopen-decision')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Aprovar/rejeitar a reabertura (só ADMIN, diferente de quem pediu)' })
  decideReopen(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideReopenDto,
  ) {
    return this.records.decideReopen(user, id, dto);
  }
}
