// src/workforce-planning/hr-budget/wfp-budget.controller.ts
import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_BUDGET_ROLES, WFP_MANAGE_ROLES, WFP_APPROVE_ROLES } from '../wfp.constants';
import {
  BudgetQueryDto,
  CreateBudgetDto,
  ProjectBudgetDto,
  ReplaceBudgetLinesDto,
  SetAssumptionsDto,
  WorkflowActionDto,
} from '../wfp.dto';
import { WfpBudgetService } from './wfp-budget.service';

@ApiTags('Planeamento da Força de Trabalho — Orçamento de RH (12.6)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/budgets')
export class WfpBudgetController {
  constructor(
    private readonly svc: WfpBudgetService,
    private readonly access: WfpAccessService,
  ) {}

  @Get()
  @Roles(...WFP_BUDGET_ROLES)
  @ApiOperation({ summary: 'Orçamentos de RH e respetivas versões' })
  list(@Query() q: BudgetQueryDto) {
    return this.svc.list(q);
  }

  @Post()
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({
    summary: 'Criar orçamento (pressupostos pré-preenchidos das Definições/Payroll)',
  })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateBudgetDto) {
    return this.svc.create(user, await this.access.scopeOf(user), dto);
  }

  @Get('compare/:a/:b')
  @Roles(...WFP_BUDGET_ROLES)
  @ApiOperation({ summary: 'Comparar duas versões do mesmo orçamento' })
  compare(@Param('a') a: string, @Param('b') b: string) {
    return this.svc.compare(a, b);
  }

  @Get(':id')
  @Roles(...WFP_BUDGET_ROLES)
  @ApiOperation({ summary: 'Detalhe do orçamento (linhas, pressupostos, totais, histórico)' })
  get(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Query('currency') currency?: string,
  ) {
    return this.svc.get(user, id, currency);
  }

  @Put(':id/assumptions')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Definir pressupostos (inflação, reajustes, encargos, câmbio)' })
  async assumptions(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SetAssumptionsDto,
  ) {
    return this.svc.setAssumptions(user, await this.access.scopeOf(user), id, dto);
  }

  @Put(':id/lines')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Substituir linhas manuais' })
  async lines(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReplaceBudgetLinesDto,
  ) {
    return this.svc.replaceLines(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/project')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Projetar custos a partir do Payroll, necessidades e saídas previstas' })
  async project(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ProjectBudgetDto,
  ) {
    return this.svc.project(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/action')
  @Roles(...WFP_MANAGE_ROLES, ...WFP_APPROVE_ROLES)
  @ApiOperation({
    summary: 'Submeter, validar (Finanças), aprovar (Direção), ativar, devolver ou arquivar',
  })
  async action(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: WorkflowActionDto,
  ) {
    return this.svc.act(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/clone')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Nova versão ou reprevisão (forecast)' })
  async clone(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Query('forecast') forecast?: string,
  ) {
    return this.svc.clone(user, await this.access.scopeOf(user), id, forecast === 'true');
  }

  @Get(':id/vs-actual')
  @Roles(...WFP_BUDGET_ROLES)
  @ApiOperation({ summary: 'Orçamento vs. realizado (Payroll)' })
  vsActual(@Param('id') id: string) {
    return this.svc.vsActual(id);
  }

  @Get(':id/export')
  @Roles(...WFP_BUDGET_ROLES)
  @ApiOperation({ summary: 'Exportar linhas em CSV (auditado)' })
  export(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.exportCsv(user, id);
  }
}
