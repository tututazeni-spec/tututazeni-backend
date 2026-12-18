// src/attendance/overtime/overtime.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import {
  TA_ADMIN_ROLES,
  TA_BASE,
  TA_MANAGER_ROLES,
  TA_READ_ROLES,
  TA_SELF_ROLES,
} from '../core/ta.constants';
import { OvertimeService } from './overtime.service';
import {
  CreateOvertimeDto,
  DetectOvertimeDto,
  OvertimeDecisionDto,
  OvertimeKpiQueryDto,
  OvertimeQueryDto,
  UpdateOvertimeDto,
} from './overtime.dto';

@ApiTags('Time & Attendance — Trabalho extraordinário')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/overtime`)
export class OvertimeController {
  constructor(private readonly overtime: OvertimeService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('kpis')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({
    summary:
      'KPIs: horas extra no mês, custo estimado (RH), pedidos pendentes, top colaboradores/departamentos',
  })
  kpis(@CurrentUser() user: CurrentUserData, @Query() q: OvertimeKpiQueryDto) {
    return this.overtime.kpis(user, q);
  }

  @Get('usage')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Utilização dos limites diário/semanal/mensal/anual do colaborador' })
  usage(
    @CurrentUser() user: CurrentUserData,
    @Query('userId') userId?: string,
    @Query('date') date?: string,
  ) {
    return this.overtime.usage(user, userId ? Number(userId) : undefined, date);
  }

  @Post('detect')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar pedidos «detectados» a partir do apuramento do período' })
  detect(@CurrentUser() user: CurrentUserData, @Body() dto: DetectOvertimeDto) {
    return this.overtime.detect(dto, user.id);
  }

  @Get()
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Pedidos de horas extra (próprios, da equipa ou todos, conforme o perfil)',
  })
  list(@CurrentUser() user: CurrentUserData, @Query() q: OvertimeQueryDto) {
    return this.overtime.list(user, q);
  }

  @Post()
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Pedir horas extra (colaborador, ou chefia em nome da equipa)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateOvertimeDto) {
    return this.overtime.create(user, dto);
  }

  @Get(':id')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Detalhe e histórico de decisões' })
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.overtime.get(user, id);
  }

  @Patch(':id')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Corrigir e reenviar um pedido devolvido' })
  resubmit(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateOvertimeDto,
  ) {
    return this.overtime.resubmit(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Cancelar o pedido' })
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.overtime.cancel(user, id);
  }

  @Post(':id/decision')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar / rejeitar / devolver (gestor; RH quando excede o limite)' })
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: OvertimeDecisionDto,
  ) {
    return this.overtime.decide(user, id, dto);
  }
}
