// src/workforce-planning/wfp-overview.controller.ts
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CurrentUserData } from '../common/types/current-user';
import { WfpAccessService } from './wfp-access.service';
import { WfpOverviewService } from './wfp-overview.service';
import { WFP_READ_ROLES } from './wfp.constants';

@ApiTags('Planeamento da Força de Trabalho — Visão geral')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/overview')
export class WfpOverviewController {
  constructor(
    private readonly svc: WfpOverviewService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('pending-approvals')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Aprovações pendentes do perfil (leve, para mobile)' })
  async pending(@CurrentUser() user: CurrentUserData) {
    return this.svc.pendingApprovals(await this.access.scopeOf(user));
  }

  @Get('lookups')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Listas para seletores (departamentos, cargos, competências)' })
  async lookups(@CurrentUser() user: CurrentUserData) {
    return this.svc.lookups(await this.access.scopeOf(user));
  }

  @Get()
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'KPIs principais (painel «Planeamento» do Dashboard RH)' })
  async get(@CurrentUser() user: CurrentUserData) {
    return this.svc.get(user, await this.access.scopeOf(user));
  }
}
