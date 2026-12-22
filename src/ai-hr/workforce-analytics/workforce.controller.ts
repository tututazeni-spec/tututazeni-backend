// src/ai-hr/workforce-analytics/workforce.controller.ts
import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_USER_ROLES } from '../core/ai-hr.constants';
import { AnalyzeWorkforceDto, WorkforceHistoryQueryDto } from './workforce.dto';
import { WorkforceAnalyticsService } from './workforce.service';

@ApiTags('IA aplicada ao RH — 16.7 AI Workforce Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/workforce-analytics')
export class WorkforceAnalyticsController {
  constructor(private readonly workforce: WorkforceAnalyticsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.workforce.overview(user);
  }

  @Post('analyze')
  @ApiOperation({ summary: 'Gerar previsões agregadas com intervalos, cenários e anomalias' })
  analyze(@CurrentUser() user: CurrentUserData, @Body() dto: AnalyzeWorkforceDto) {
    return this.workforce.analyze(user, dto);
  }

  @Get('departments')
  @ApiOperation({ summary: 'Departamentos com pessoas suficientes para análise própria' })
  departments(@CurrentUser() user: CurrentUserData) {
    return this.workforce.departments(user);
  }

  @Get('latest')
  latest(@CurrentUser() user: CurrentUserData) {
    return this.workforce.latest(user);
  }

  @Get('history')
  history(@CurrentUser() user: CurrentUserData, @Query() q: WorkforceHistoryQueryDto) {
    return this.workforce.history(user, q);
  }

  @Get('metrics')
  @ApiOperation({ summary: 'Métricas para a camada de BI (mesma fonte da aba)' })
  metrics(@CurrentUser() user: CurrentUserData) {
    return this.workforce.metrics(user);
  }
}
