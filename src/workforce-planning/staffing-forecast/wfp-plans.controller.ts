// src/workforce-planning/staffing-forecast/wfp-plans.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_APPROVE_ROLES, WFP_MANAGE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import {
  CreatePlanDto,
  ReplaceMovementsDto,
  ReplacePositionLinesDto,
  RunForecastDto,
  UpdatePlanDto,
  UpdateVersionFactorsDto,
  WorkflowActionDto,
} from '../wfp.dto';
import { WfpPlansService } from './wfp-plans.service';

@ApiTags('Planeamento da Força de Trabalho — Planos de efetivos (12.1)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/plans')
export class WfpPlansController {
  constructor(
    private readonly svc: WfpPlansService,
    private readonly access: WfpAccessService,
  ) {}

  @Get()
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Listar planos de efetivos' })
  async list(@CurrentUser() user: CurrentUserData, @Query('fiscalYear') fiscalYear?: string) {
    return this.svc.list(
      await this.access.scopeOf(user),
      fiscalYear ? Number(fiscalYear) : undefined,
    );
  }

  @Post()
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar plano (cria a versão 1 em rascunho)' })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePlanDto) {
    return this.svc.create(user, await this.access.scopeOf(user), dto);
  }

  @Get('versions/:vid')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe de uma versão (linhas, movimentos, KPIs, histórico)' })
  async version(@CurrentUser() user: CurrentUserData, @Param('vid') vid: string) {
    return this.svc.getVersion(await this.access.scopeOf(user), vid);
  }

  @Put('versions/:vid/factors')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Fatores de previsão e pressupostos da versão' })
  async factors(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Body() dto: UpdateVersionFactorsDto,
  ) {
    return this.svc.updateFactors(user, await this.access.scopeOf(user), vid, dto);
  }

  @Post('versions/:vid/forecast')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Calcular previsão a partir dos dados reais' })
  async forecast(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Body() dto: RunForecastDto,
  ) {
    return this.svc.runForecast(user, await this.access.scopeOf(user), vid, dto);
  }

  @Put('versions/:vid/positions')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Substituir linhas de efetivo previsto (edição manual)' })
  async lines(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Body() dto: ReplacePositionLinesDto,
  ) {
    return this.svc.replaceLines(user, await this.access.scopeOf(user), vid, dto);
  }

  @Put('versions/:vid/movements')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Substituir movimentos previstos' })
  async movements(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Body() dto: ReplaceMovementsDto,
  ) {
    return this.svc.replaceMovements(user, await this.access.scopeOf(user), vid, dto);
  }

  @Post('versions/:vid/action')
  @Roles(...WFP_APPROVE_ROLES, ...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Submeter, aprovar, rejeitar, ativar ou arquivar a versão' })
  async action(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Body() dto: WorkflowActionDto,
  ) {
    return this.svc.act(user, await this.access.scopeOf(user), vid, dto);
  }

  @Post('versions/:vid/clone')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Nova versão a partir desta (ou restaurar uma arquivada)' })
  async clone(@CurrentUser() user: CurrentUserData, @Param('vid') vid: string) {
    return this.svc.cloneVersion(user, await this.access.scopeOf(user), vid);
  }

  @Get('versions/:vid/compare/:other')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Comparar duas versões do mesmo plano' })
  async compare(
    @CurrentUser() user: CurrentUserData,
    @Param('vid') vid: string,
    @Param('other') other: string,
  ) {
    return this.svc.compare(await this.access.scopeOf(user), vid, other);
  }

  @Get('versions/:vid/vs-actual')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Planeado vs. realizado' })
  async vsActual(@CurrentUser() user: CurrentUserData, @Param('vid') vid: string) {
    return this.svc.vsActual(await this.access.scopeOf(user), vid);
  }

  @Get(':id')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe do plano e respetivas versões' })
  async get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.get(await this.access.scopeOf(user), id);
  }

  @Patch(':id')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Atualizar dados do plano (objetivos estratégicos, método)' })
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.svc.update(user, await this.access.scopeOf(user), id, dto);
  }
}
