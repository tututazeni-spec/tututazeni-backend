// src/ai-hr/risk-detection/risk.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  AssignRiskSignalDto,
  ReviewRiskSignalDto,
  RiskSignalsQueryDto,
  UpdateRiskConfigDto,
} from './risk.dto';
import { RiskDetectionService } from './risk.service';

@ApiTags('IA aplicada ao RH — 16.12 AI Risk Detection')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/risk-detection')
export class RiskDetectionController {
  constructor(private readonly risk: RiskDetectionService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Painel de risco: KPIs, por área, itens críticos e tendência' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.risk.overview(user);
  }

  @Post('scan')
  @ApiOperation({ summary: 'Executar a detecção de sinais (RH/Admin)' })
  scan(@CurrentUser() user: CurrentUserData) {
    return this.risk.scan(user);
  }

  @Get('signals')
  list(@CurrentUser() user: CurrentUserData, @Query() q: RiskSignalsQueryDto) {
    return this.risk.list(user, q);
  }

  @Get('signals/:id')
  detail(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.risk.detail(user, id);
  }

  @Patch('signals/:id/assign')
  assign(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AssignRiskSignalDto,
  ) {
    return this.risk.assign(user, id, dto);
  }

  @Post('signals/:id/review')
  @ApiOperation({ summary: 'Mudar o estado de um sinal, com comentário e evidência' })
  review(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReviewRiskSignalDto,
  ) {
    return this.risk.review(user, id, dto);
  }

  @Get('precision')
  @ApiOperation({ summary: 'Relatório de precisão (confirmados vs falsos positivos)' })
  precision(@CurrentUser() user: CurrentUserData) {
    return this.risk.precision(user);
  }

  @Get('config')
  config(@CurrentUser() user: CurrentUserData) {
    return this.risk.getConfig(user);
  }

  @Patch('config')
  updateConfig(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateRiskConfigDto) {
    return this.risk.updateConfig(user, dto);
  }
}
