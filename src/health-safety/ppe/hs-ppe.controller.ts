// src/health-safety/ppe/hs-ppe.controller.ts
// Rotas fixas (types, stock, mine, missing, kpis, costs, assignments) ANTES de `:id`.
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { HsPpeService } from './hs-ppe.service';
import {
  AssignPpeDto,
  CreatePpeTypeDto,
  InspectPpeDto,
  ListAssignmentsQueryDto,
  ReturnPpeDto,
  StockMovementDto,
  UpdatePpeTypeDto,
} from './hs-ppe.dto';

@ApiTags('Saúde e Segurança — EPI')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/ppe')
export class HsPpeController {
  constructor(private readonly svc: HsPpeService) {}

  @Get('types')
  listTypes(@Query('includeInactive') includeInactive?: string) {
    return this.svc.listTypes(includeInactive === 'true');
  }

  @Post('types')
  createType(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePpeTypeDto) {
    return this.svc.createType(user, dto);
  }

  @Patch('types/:id')
  updateType(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePpeTypeDto,
  ) {
    return this.svc.updateType(user, id, dto);
  }

  @Get('stock')
  listStock(@CurrentUser() user: CurrentUserData) {
    return this.svc.listStock(user);
  }

  @Post('stock/movements')
  @ApiOperation({ summary: 'Entrada/saída de stock' })
  moveStock(@CurrentUser() user: CurrentUserData, @Body() dto: StockMovementDto) {
    return this.svc.moveStock(user, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: CurrentUserData) {
    return this.svc.mine(user);
  }

  @Get('missing')
  @ApiOperation({ summary: 'Colaboradores sem EPI obrigatório em dia' })
  missing(@CurrentUser() user: CurrentUserData) {
    return this.svc.missing(user);
  }

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('costs')
  costs(
    @CurrentUser() user: CurrentUserData,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const t = to ? new Date(to) : new Date();
    const f = from ? new Date(from) : new Date(t.getTime() - 30 * 86_400_000);
    return this.svc.costReport(user, f, t);
  }

  @Get('assignments')
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListAssignmentsQueryDto) {
    return this.svc.list(user, q);
  }

  @Post('assignments')
  @ApiOperation({ summary: 'Entregar EPI a um colaborador' })
  assign(@CurrentUser() user: CurrentUserData, @Body() dto: AssignPpeDto) {
    return this.svc.assign(user, dto);
  }

  @Post('assignments/:id/acknowledge')
  @ApiOperation({ summary: 'Termo de responsabilidade (aceitação digital pelo colaborador)' })
  acknowledge(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.acknowledge(user, id);
  }

  @Post('assignments/:id/return')
  returnItem(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReturnPpeDto,
  ) {
    return this.svc.returnItem(user, id, dto);
  }

  @Post('assignments/:id/inspect')
  inspect(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: InspectPpeDto,
  ) {
    return this.svc.inspect(user, id, dto);
  }
}
