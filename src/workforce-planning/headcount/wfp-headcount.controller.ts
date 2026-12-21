// src/workforce-planning/headcount/wfp-headcount.controller.ts
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_MANAGE_ROLES, WFP_PROPOSE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import {
  CreateExceptionDto,
  DateRangeDto,
  DecideExceptionDto,
  HeadcountCheckDto,
  HeadcountQueryDto,
  SnapshotQueryDto,
} from '../wfp.dto';
import { WfpHeadcountService } from './wfp-headcount.service';

@ApiTags('Planeamento da Força de Trabalho — Headcount (12.2)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/headcount')
export class WfpHeadcountController {
  constructor(
    private readonly svc: WfpHeadcountService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('kpis')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'KPIs de headcount (âmbito do perfil)' })
  async kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(await this.access.scopeOf(user));
  }

  @Get('current')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Headcount atual agrupado (departamento, cargo, contrato, local, …)' })
  async current(@CurrentUser() user: CurrentUserData, @Query() q: HeadcountQueryDto) {
    return this.svc.current(await this.access.scopeOf(user), q);
  }

  @Get('approved-vs-real')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Posições aprovadas vs. ocupadas, vagas e excesso/défice' })
  async approvedVsReal(@CurrentUser() user: CurrentUserData, @Query() q: HeadcountCheckDto) {
    return this.svc.approvedVsReal(await this.access.scopeOf(user), q.departmentId);
  }

  @Get('movements')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Movimentos do período e rotatividade' })
  async movements(@CurrentUser() user: CurrentUserData, @Query() q: DateRangeDto) {
    return this.svc.movements(await this.access.scopeOf(user), q.from, q.to, q.departmentId);
  }

  @Get('snapshots')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Evolução mensal (snapshots)' })
  async snapshots(@CurrentUser() user: CurrentUserData, @Query() q: SnapshotQueryDto) {
    return this.svc.snapshots(await this.access.scopeOf(user), q);
  }

  @Post('snapshots')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Tirar fotografia do headcount agora' })
  snapshot(@CurrentUser() user: CurrentUserData) {
    this.access.assertCanWrite(user);
    return this.svc.takeSnapshot(user);
  }

  @Get('check')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Verificar se uma contratação ultrapassa o headcount aprovado' })
  async check(@CurrentUser() user: CurrentUserData, @Query() q: HeadcountCheckDto) {
    return this.svc.check(await this.access.scopeOf(user), q);
  }

  @Get('exceptions')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Exceções de headcount' })
  async exceptions(@CurrentUser() user: CurrentUserData, @Query('status') status?: string) {
    return this.svc.listExceptions(await this.access.scopeOf(user), status);
  }

  @Post('exceptions')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Pedir exceção justificada' })
  async createException(@CurrentUser() user: CurrentUserData, @Body() dto: CreateExceptionDto) {
    return this.svc.createException(user, await this.access.scopeOf(user), dto);
  }

  @Post('exceptions/:id/decide')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Aprovar ou rejeitar exceção' })
  async decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideExceptionDto,
  ) {
    return this.svc.decideException(user, await this.access.scopeOf(user), id, dto);
  }
}
