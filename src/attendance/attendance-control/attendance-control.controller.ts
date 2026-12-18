// src/attendance/attendance-control/attendance-control.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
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
import { TA_ADMIN_ROLES, TA_BASE, TA_MANAGER_ROLES, TA_READ_ROLES } from '../core/ta.constants';
import { AlertsService } from './alerts.service';
import { ReportsService } from './reports.service';
import {
  AlertQueryDto,
  ReportQueryDto,
  ReportTableQueryDto,
  ResolveAlertDto,
} from './attendance-control.dto';

@ApiTags('Time & Attendance — Controlo de assiduidade')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/control`)
export class AttendanceControlController {
  constructor(
    private readonly alerts: AlertsService,
    private readonly reports: ReportsService,
  ) {}

  // Rotas fixas antes das parametrizadas.

  @Get('alerts')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Alertas de irregularidades (sinalizam, não sancionam)' })
  list(@CurrentUser() user: CurrentUserData, @Query() q: AlertQueryDto) {
    return this.alerts.list(user, q);
  }

  @Post('alerts/scan')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Executar já o varrimento de irregularidades' })
  scan() {
    return this.alerts.scan();
  }

  @Patch('alerts/:id')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Marcar o alerta: Em análise · Resolvido · Ignorado (com motivo)' })
  setStatus(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ResolveAlertDto,
  ) {
    return this.alerts.setStatus(user, id, dto);
  }

  @Get('reports/overview')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({
    summary:
      'Gráficos: presença, absentismo por departamento, atrasos por dia da semana, horas extra, banco de horas, mapa de calor',
  })
  overview(@CurrentUser() user: CurrentUserData, @Query() q: ReportQueryDto) {
    return this.reports.overview(user, q);
  }

  @Get('reports/table')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({
    summary: 'Relatório tabular (absentismo, atrasos, horas extra, banco de horas, fecho da folha)',
  })
  table(@CurrentUser() user: CurrentUserData, @Query() q: ReportTableQueryDto) {
    return this.reports.table(user, q);
  }

  @Get('reports/export')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Exportar o relatório em CSV (abre no Excel)' })
  export(@CurrentUser() user: CurrentUserData, @Query() q: ReportTableQueryDto) {
    return this.reports.exportCsv(user, q);
  }
}
