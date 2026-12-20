// src/ai-hr/performance-insights/performance-insights.controller.ts
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  AnalyzePerformanceDto,
  PerformanceFeedbackDto,
  PerformanceHistoryQueryDto,
  PerformancePeopleQueryDto,
  PersonCycleDto,
} from './performance-insights.dto';
import { PerformanceInsightsService } from './performance-insights.service';

@ApiTags('IA aplicada ao RH — 16.4 AI Performance Insights')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/performance-insights')
export class PerformanceInsightsController {
  constructor(private readonly insights: PerformanceInsightsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs (limitados ao âmbito do perfil)' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.insights.overview(user);
  }

  @Get('cycles')
  @ApiOperation({ summary: 'Ciclos de avaliação que se podem analisar' })
  cycles(@CurrentUser() user: CurrentUserData) {
    return this.insights.cycles(user);
  }

  @Get('people')
  @ApiOperation({ summary: 'Pessoas da hierarquia a quem aplicar o resumo e o guia' })
  people(@CurrentUser() user: CurrentUserData, @Query() q: PerformancePeopleQueryDto) {
    return this.insights.people(user, q.q);
  }

  @Post('analyze')
  @ApiOperation({ summary: 'Gerar padrões agregados, alertas de equipa e (RH) enviesamento' })
  analyze(@CurrentUser() user: CurrentUserData, @Body() dto: AnalyzePerformanceDto) {
    return this.insights.analyze(user, dto);
  }

  @Get('latest')
  @ApiOperation({ summary: 'Última análise do âmbito do perfil' })
  latest(@CurrentUser() user: CurrentUserData) {
    return this.insights.latest(user);
  }

  @Get('history')
  history(@CurrentUser() user: CurrentUserData, @Query() q: PerformanceHistoryQueryDto) {
    return this.insights.history(user, q);
  }

  @Get('bias-reports')
  @ApiOperation({ summary: 'Relatórios de enviesamento de avaliadores (RH, Admin, Auditoria)' })
  biasReports(@CurrentUser() user: CurrentUserData) {
    return this.insights.biasReports(user);
  }

  @Get('bias-reports/export/xlsx')
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="calibracao-avaliadores.xlsx"')
  @ApiOperation({ summary: 'Exportar o relatório de calibração em Excel (RH, Admin, Auditoria)' })
  async exportXlsx(@CurrentUser() user: CurrentUserData) {
    return new StreamableFile(await this.insights.exportCalibration(user, 'xlsx'));
  }

  @Get('bias-reports/export/pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Content-Disposition', 'attachment; filename="calibracao-avaliadores.pdf"')
  @ApiOperation({ summary: 'Exportar o relatório de calibração em PDF (RH, Admin, Auditoria)' })
  async exportPdf(@CurrentUser() user: CurrentUserData) {
    return new StreamableFile(await this.insights.exportCalibration(user, 'pdf'));
  }

  @Post('feedback-summary')
  @ApiOperation({
    summary: 'Rascunho editável a partir dos comentários de avaliação de uma pessoa',
  })
  feedbackSummary(@CurrentUser() user: CurrentUserData, @Body() dto: PersonCycleDto) {
    return this.insights.feedbackSummary(user, dto);
  }

  @Post('conversation-guide')
  @ApiOperation({ summary: 'Pontos, perguntas e linguagem para a conversa de desempenho' })
  conversationGuide(@CurrentUser() user: CurrentUserData, @Body() dto: PersonCycleDto) {
    return this.insights.conversationGuide(user, dto);
  }

  @Get('analyses/:id')
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.insights.get(user, id);
  }

  @Post('suggestions/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: PerformanceFeedbackDto,
  ) {
    return this.insights.feedback(user, id, dto.helpful, dto.comment);
  }
}
