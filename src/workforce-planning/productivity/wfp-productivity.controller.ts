// src/workforce-planning/productivity/wfp-productivity.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_MANAGE_ROLES, WFP_PROPOSE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import {
  CreateMetricDto,
  ImportPointsCsvDto,
  ProductivityQueryDto,
  UpdateMetricDto,
  UpsertPointsDto,
} from '../wfp.dto';
import { WfpProductivityService } from './wfp-productivity.service';

@ApiTags('Planeamento da Força de Trabalho — Produtividade (12.9)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/productivity')
export class WfpProductivityController {
  constructor(
    private readonly svc: WfpProductivityService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('metrics')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Métricas definidas' })
  async metrics(@CurrentUser() user: CurrentUserData) {
    return this.svc.listMetrics(await this.access.scopeOf(user));
  }

  @Post('metrics')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Definir métrica (volume, receita, atendimentos, …)' })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateMetricDto) {
    return this.svc.createMetric(user, await this.access.scopeOf(user), dto);
  }

  @Patch('metrics/:id')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Atualizar métrica (meta, ativa)' })
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateMetricDto,
  ) {
    return this.svc.updateMetric(user, await this.access.scopeOf(user), id, dto);
  }

  @Put('metrics/:id/points')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Lançar valores (por período e unidade)' })
  async points(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpsertPointsDto,
  ) {
    return this.svc.upsertPoints(user, await this.access.scopeOf(user), id, dto);
  }

  @Post('metrics/:id/import')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Importar valores por CSV' })
  async importCsv(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ImportPointsCsvDto,
  ) {
    return this.svc.importCsv(user, await this.access.scopeOf(user), id, dto);
  }

  @Get('dashboard')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({
    summary: 'Painel: rácios, fatores explicativos, utilização e correlações indicativas',
  })
  async dashboard(@CurrentUser() user: CurrentUserData, @Query() q: ProductivityQueryDto) {
    return this.svc.dashboard(user, await this.access.scopeOf(user), q);
  }

  @Get('metrics/:id/by-department')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Comparação entre unidades (agregada)' })
  async byDepartment(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Query('period') period?: string,
  ) {
    return this.svc.byDepartment(await this.access.scopeOf(user), id, period);
  }
}
