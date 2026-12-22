// src/workforce-planning/succession/wfp-succession.controller.ts
import { Body, Controller, Get, Param, ParseIntPipe, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_MANAGE_ROLES, WFP_SENSITIVE_ROLES } from '../wfp.constants';
import { ContingencyDto } from '../wfp.dto';
import { WfpSuccessionService } from './wfp-succession.service';

@ApiTags('Planeamento da Força de Trabalho — Sucessão (12.7)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/succession')
export class WfpSuccessionController {
  constructor(
    private readonly svc: WfpSuccessionService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('overview')
  @Roles(...WFP_SENSITIVE_ROLES)
  @ApiOperation({ summary: 'Posições críticas, cobertura e KPIs (confidencial; auditado)' })
  async overview(@CurrentUser() user: CurrentUserData) {
    return this.svc.overview(user, await this.access.scopeOf(user));
  }

  @Get('alerts')
  @Roles(...WFP_SENSITIVE_ROLES)
  @ApiOperation({ summary: 'Alertas de sucessão' })
  async alerts(@CurrentUser() user: CurrentUserData) {
    return this.svc.alerts(await this.access.scopeOf(user));
  }

  @Get('nine-box')
  @Roles(...WFP_SENSITIVE_ROLES)
  @ApiOperation({ summary: 'Matriz desempenho × potencial agregada' })
  async nineBox(@CurrentUser() user: CurrentUserData) {
    return this.svc.nineBox(user, await this.access.scopeOf(user));
  }

  @Get('me')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Estatuto próprio (só se a empresa o comunicar)' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.svc.mine(user);
  }

  @Get('positions/:id')
  @Roles(...WFP_SENSITIVE_ROLES)
  @ApiOperation({ summary: 'Pipeline de talento de uma posição crítica (confidencial; auditado)' })
  async pipeline(@CurrentUser() user: CurrentUserData, @Param('id', ParseIntPipe) id: number) {
    return this.svc.pipeline(user, await this.access.scopeOf(user), id);
  }

  @Put('positions/:id/contingency')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Plano de contingência para saída inesperada' })
  async contingency(
    @CurrentUser() user: CurrentUserData,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ContingencyDto,
  ) {
    return this.svc.upsertContingency(user, await this.access.scopeOf(user), id, dto);
  }
}
