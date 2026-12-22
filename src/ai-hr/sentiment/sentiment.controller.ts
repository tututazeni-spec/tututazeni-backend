// src/ai-hr/sentiment/sentiment.controller.ts
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_ADMIN_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  AnalyzeSentimentDto,
  SentimentFeedbackDto,
  SentimentHistoryQueryDto,
} from './sentiment.dto';
import { SentimentService } from './sentiment.service';

@ApiTags('IA aplicada ao RH — 16.8 AI Sentiment Analysis')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/sentiment')
export class SentimentController {
  constructor(private readonly sentiment: SentimentService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs agregados' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.sentiment.overview(user);
  }

  @Get('surveys')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Inquéritos que se podem analisar (RH/Admin)' })
  surveys(@CurrentUser() user: CurrentUserData) {
    return this.sentiment.surveys(user);
  }

  @Post('analyze')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Gerar a análise agregada e anónima de comentários de inquéritos' })
  analyze(@CurrentUser() user: CurrentUserData, @Body() dto: AnalyzeSentimentDto) {
    return this.sentiment.analyze(user, dto);
  }

  @Get('latest')
  @ApiOperation({ summary: 'Última análise (limitada ao âmbito do perfil)' })
  latest(@CurrentUser() user: CurrentUserData, @Query('scope') scope?: string) {
    return this.sentiment.latest(user, scope);
  }

  @Get('history')
  @ApiOperation({ summary: 'Histórico de análises, filtrável por dia' })
  history(@CurrentUser() user: CurrentUserData, @Query() q: SentimentHistoryQueryDto) {
    return this.sentiment.history(user, q);
  }

  @Get('analyses/:id')
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.sentiment.get(user, id);
  }

  @Post('analyses/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SentimentFeedbackDto,
  ) {
    return this.sentiment.feedback(user, id, dto.helpful, dto.comment);
  }
}
