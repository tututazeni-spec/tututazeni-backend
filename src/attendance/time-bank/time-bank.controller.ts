// src/attendance/time-bank/time-bank.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { TimeBankService } from './time-bank.service';
import {
  AdjustBalanceDto,
  CompensationQueryDto,
  CreateCompensationDto,
  DecideCompensationDto,
  LedgerQueryDto,
  YearTransitionDto,
} from './time-bank.dto';

@ApiTags('Time & Attendance — Banco de horas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/time-bank`)
export class TimeBankController {
  constructor(private readonly bank: TimeBankService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('summary')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Saldo actual, limites e horas a expirar (o próprio ou de um colaborador do âmbito)',
  })
  summary(@CurrentUser() user: CurrentUserData, @Query('userId') userId?: string) {
    return this.bank.summary(user, userId ? Number(userId) : undefined);
  }

  @Get('ledger')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Extracto de movimentos com saldo acumulado' })
  ledger(@CurrentUser() user: CurrentUserData, @Query() q: LedgerQueryDto) {
    return this.bank.ledger(user, q);
  }

  @Get('kpis')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'KPIs: saldo total, saldos elevados/negativos, horas a expirar' })
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.bank.kpis(user);
  }

  @Get('balances')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Saldos por colaborador (âmbito do perfil)' })
  balances(
    @CurrentUser() user: CurrentUserData,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.bank.balances(
      user,
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Post('adjust')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Ajuste manual do saldo pelo RH (motivo obrigatório, auditado)' })
  adjust(@CurrentUser() user: CurrentUserData, @Body() dto: AdjustBalanceDto) {
    return this.bank.adjust(user, dto);
  }

  @Post('year-transition')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({
    summary: 'Transição de ano: expira o excesso sobre o máximo (perda ou pagamento)',
  })
  yearTransition(@CurrentUser() user: CurrentUserData, @Body() dto: YearTransitionDto) {
    return this.bank.yearTransition(user, dto);
  }

  @Post('expire')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Executar já a expiração das horas vencidas' })
  expire() {
    return this.bank.expireOverdue();
  }

  @Get('compensations')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Pedidos de compensação (próprios, da equipa ou todos)' })
  compensations(@CurrentUser() user: CurrentUserData, @Query() q: CompensationQueryDto) {
    return this.bank.listCompensations(user, q);
  }

  @Post('compensations')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Pedir folga/saída antecipada a descontar no banco de horas' })
  createCompensation(@CurrentUser() user: CurrentUserData, @Body() dto: CreateCompensationDto) {
    return this.bank.createCompensation(user, dto);
  }

  @Post('compensations/:id/decide')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar/rejeitar compensação (aprovar debita o saldo)' })
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideCompensationDto,
  ) {
    return this.bank.decideCompensation(user, id, dto);
  }

  @Post('compensations/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Cancelar o meu pedido de compensação' })
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.bank.cancelCompensation(user, id);
  }
}
