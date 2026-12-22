// src/workforce-planning/scenarios/wfp-scenarios.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_APPROVE_ROLES, WFP_MANAGE_ROLES, WFP_SCENARIO_ROLES } from '../wfp.constants';
import {
  ChooseScenarioDto,
  CreateScenarioDto,
  PromoteScenarioDto,
  UpdateScenarioDto,
} from '../wfp.dto';
import { WfpScenariosService } from './wfp-scenarios.service';

@ApiTags('Planeamento da Força de Trabalho — Cenários (12.8)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/scenarios')
export class WfpScenariosController {
  constructor(
    private readonly svc: WfpScenariosService,
    private readonly access: WfpAccessService,
  ) {}

  @Get()
  @Roles(...WFP_SCENARIO_ROLES)
  @ApiOperation({ summary: 'Cenários a que o utilizador tem acesso' })
  async list(@CurrentUser() user: CurrentUserData) {
    return this.svc.list(user, await this.access.scopeOf(user));
  }

  @Post()
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar cenário (sandbox)' })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateScenarioDto) {
    return this.svc.create(user, await this.access.scopeOf(user), dto);
  }

  @Get('compare')
  @Roles(...WFP_SCENARIO_ROLES)
  @ApiOperation({ summary: 'Comparar até 4 cenários lado a lado (ids separados por vírgula)' })
  async compare(@CurrentUser() user: CurrentUserData, @Query('ids') ids = '') {
    const list = ids
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    return this.svc.compare(user, await this.access.scopeOf(user), list);
  }

  @Get('jobs/:jobId')
  @Roles(...WFP_SCENARIO_ROLES)
  @ApiOperation({ summary: 'Estado de uma tarefa de cálculo' })
  async job(@CurrentUser() user: CurrentUserData, @Param('jobId') jobId: string) {
    return this.svc.job(user, await this.access.scopeOf(user), jobId);
  }

  @Get(':id')
  @Roles(...WFP_SCENARIO_ROLES)
  @ApiOperation({ summary: 'Detalhe do cenário (auditado)' })
  async get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.get(user, await this.access.scopeOf(user), id);
  }

  @Patch(':id')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar pressupostos (repõe o cenário em rascunho)' })
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateScenarioDto,
  ) {
    return this.svc.update(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/compute')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Calcular em segundo plano' })
  async compute(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.startCompute(user, await this.access.scopeOf(user), id);
  }

  @Post(':id/choose')
  @Roles(...WFP_APPROVE_ROLES)
  @ApiOperation({ summary: 'Registar decisão: escolher o cenário' })
  async choose(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ChooseScenarioDto,
  ) {
    return this.svc.choose(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/promote')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Promover a nova versão (rascunho) de um plano de efetivos' })
  async promote(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: PromoteScenarioDto,
  ) {
    return this.svc.promote(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/clone')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Nova versão do cenário' })
  async clone(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.clone(user, await this.access.scopeOf(user), id);
  }

  @Get(':id/export')
  @Roles(...WFP_SCENARIO_ROLES)
  @ApiOperation({ summary: 'Exportar resultados em CSV (auditado)' })
  async export(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.exportCsv(user, await this.access.scopeOf(user), id);
  }
}
