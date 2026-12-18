// src/compliance/incidents/incidents.controller.ts
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AnyAuthenticated } from '../../common/decorators/authz.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_DPO_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { IncidentsService } from './incidents.service';
import { AssessIncidentDto, IncidentQueryDto, ReportIncidentDto } from './incidents.dto';

/** Reporte: poucos por hora e por utilizador/IP — evita abuso, sobretudo no anónimo. */
const REPORT_THROTTLE = { default: { limit: 10, ttl: 3_600_000 } };

@ApiTags('Compliance — Incidentes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/incidents')
export class IncidentsController {
  constructor(private readonly incidents: IncidentsService) {}

  @Post('report')
  @AnyAuthenticated()
  @Throttle(REPORT_THROTTLE)
  @ApiOperation({ summary: 'Reportar um incidente (qualquer colaborador; opção anónima)' })
  report(@CurrentUser() user: CurrentUserData, @Body() dto: ReportIncidentDto) {
    return this.incidents.report(user, dto);
  }

  @Get('stats')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Incidentes abertos e notificações à autoridade pendentes' })
  stats() {
    return this.incidents.stats();
  }

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Incidentes (Kanban por estado) com a avaliação de conformidade' })
  list(@Query() query: IncidentQueryDto) {
    return this.incidents.list(query);
  }

  @Get(':id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe: incidente, avaliação e cronologia' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.incidents.findOne(id);
  }

  @Put(':id/assessment')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Avaliar violação de dados e registar a notificação à autoridade' })
  assess(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AssessIncidentDto,
  ) {
    return this.incidents.assess(user, id, dto);
  }
}
