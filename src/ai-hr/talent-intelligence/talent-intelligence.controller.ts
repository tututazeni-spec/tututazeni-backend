// src/ai-hr/talent-intelligence/talent-intelligence.controller.ts
import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_ADMIN_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  CompareDto,
  HiddenQueryDto,
  PoolDto,
  TalentCandidatesDto,
  TalentDecisionDto,
  TalentFeedbackDto,
  TalentSearchQueryDto,
} from './talent-intelligence.dto';
import { TalentIntelligenceService } from './talent-intelligence.service';

@ApiTags('IA aplicada ao RH — 16.6 AI Talent Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/talent')
export class TalentIntelligenceController {
  constructor(private readonly talent: TalentIntelligenceService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.talent.overview(user);
  }

  @Get('targets')
  @ApiOperation({ summary: 'Funções, posições críticas e competências para escolher o alvo' })
  targets(@CurrentUser() user: CurrentUserData) {
    return this.talent.targets(user);
  }

  @Post('candidates')
  @ApiOperation({
    summary: 'Sugerir candidatos internos para uma função, posição crítica ou projecto',
  })
  candidates(@CurrentUser() user: CurrentUserData, @Body() dto: TalentCandidatesDto) {
    return this.talent.candidates(user, dto);
  }

  @Post('compare')
  @ApiOperation({ summary: 'Comparar candidatos lado a lado, com critérios visíveis' })
  compare(@CurrentUser() user: CurrentUserData, @Body() dto: CompareDto) {
    return this.talent.compare(user, dto);
  }

  @Get('hidden')
  @ApiOperation({ summary: 'Talento oculto: competências fortes não usadas na função actual' })
  hidden(@CurrentUser() user: CurrentUserData, @Query() q: HiddenQueryDto) {
    return this.talent.hidden(user, q);
  }

  @Post('pools')
  @ApiOperation({ summary: 'Sugerir pessoas para mentoria, desenvolvimento ou rotação' })
  pool(@CurrentUser() user: CurrentUserData, @Body() dto: PoolDto) {
    return this.talent.pool(user, dto);
  }

  @Get('search')
  @ApiOperation({ summary: 'Pesquisa por perfil (só quem aceitou ser considerado)' })
  search(@CurrentUser() user: CurrentUserData, @Query() q: TalentSearchQueryDto) {
    return this.talent.search(user, q);
  }

  @Get('suggestions/recent')
  @ApiOperation({ summary: 'As minhas consultas recentes' })
  recent(@CurrentUser() user: CurrentUserData) {
    return this.talent.recent(user);
  }

  @Get('suggestions/:id')
  getSuggestion(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.talent.getSuggestion(user, id);
  }

  @Post('suggestions/:id/items/:userId/decision')
  @ApiOperation({ summary: 'Marcar «Para avaliar» ou dispensar uma pessoa sugerida' })
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: TalentDecisionDto,
  ) {
    return this.talent.decide(user, id, userId, dto);
  }

  @Post('suggestions/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: TalentFeedbackDto,
  ) {
    return this.talent.feedback(user, id, dto.helpful, dto.comment);
  }

  // ── Enviesamento ───────────────────────────────────────────────────────────
  @Post('bias-reports')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Gerar o relatório periódico de enviesamento (agregado)' })
  generateBias(@CurrentUser() user: CurrentUserData) {
    return this.talent.generateBiasReport(user);
  }

  @Get('bias-reports')
  @ApiOperation({ summary: 'Relatórios de enviesamento (RH, administração e auditoria)' })
  biasReports(@CurrentUser() user: CurrentUserData) {
    return this.talent.biasReports(user);
  }
}
