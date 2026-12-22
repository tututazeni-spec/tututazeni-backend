// src/workforce-planning/hiring-needs/wfp-needs.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import {
  WFP_APPROVE_ROLES,
  WFP_MANAGE_ROLES,
  WFP_PROPOSE_ROLES,
  WFP_READ_ROLES,
} from '../wfp.constants';
import {
  CreateNeedDto,
  CreateRequisitionFromNeedDto,
  GenerateNeedsDto,
  NeedActionDto,
  NeedQueryDto,
  UpdateNeedDto,
} from '../wfp.dto';
import { WfpNeedsService } from './wfp-needs.service';

@ApiTags('Planeamento da Força de Trabalho — Necessidades (12.3)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/needs')
export class WfpNeedsController {
  constructor(
    private readonly svc: WfpNeedsService,
    private readonly access: WfpAccessService,
  ) {}

  @Get()
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Listar necessidades de contratação' })
  async list(@CurrentUser() user: CurrentUserData, @Query() q: NeedQueryDto) {
    return this.svc.list(await this.access.scopeOf(user), q);
  }

  @Get('kpis')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'KPIs das necessidades' })
  async kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(await this.access.scopeOf(user));
  }

  @Get('consolidated')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Consolidação por função e calendário de contratação' })
  async consolidated(@CurrentUser() user: CurrentUserData) {
    return this.svc.consolidated(await this.access.scopeOf(user));
  }

  @Post()
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Propor necessidade' })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateNeedDto) {
    return this.svc.create(user, await this.access.scopeOf(user), dto);
  }

  @Post('generate')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Gerar necessidades a partir de uma versão de plano' })
  async generate(@CurrentUser() user: CurrentUserData, @Body() dto: GenerateNeedsDto) {
    return this.svc.generate(user, await this.access.scopeOf(user), dto);
  }

  @Get(':id')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe e histórico de aprovações' })
  async get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.get(await this.access.scopeOf(user), id);
  }

  @Patch(':id')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Editar necessidade (rascunho/proposta)' })
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateNeedDto,
  ) {
    return this.svc.update(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/action')
  @Roles(...WFP_PROPOSE_ROLES, ...WFP_APPROVE_ROLES)
  @ApiOperation({ summary: 'Submeter, rever, aprovar, rejeitar, cancelar ou reabrir' })
  async act(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: NeedActionDto,
  ) {
    return this.svc.act(user, await this.access.scopeOf(user), id, dto);
  }

  @Post(':id/create-requisition')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar requisição de vaga no Recrutamento' })
  async createRequisition(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateRequisitionFromNeedDto,
  ) {
    return this.svc.createRequisition(user, await this.access.scopeOf(user), id, dto);
  }
}
