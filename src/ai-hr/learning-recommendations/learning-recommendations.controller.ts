// src/ai-hr/learning-recommendations/learning-recommendations.controller.ts
import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_LEADER_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  GenerateLearningDto,
  HideLearningItemDto,
  LearningFeedbackDto,
  TeamNeedsQueryDto,
} from './learning-recommendations.dto';
import { LearningRecommendationsService } from './learning-recommendations.service';

@ApiTags('IA aplicada ao RH — 16.3 AI Learning Recommendations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/learning')
export class LearningRecommendationsController {
  constructor(private readonly learning: LearningRecommendationsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.learning.overview(user);
  }

  @Post('recommendations')
  @ApiOperation({ summary: 'Gerar plano de aprendizagem sugerido (próprio)' })
  generate(@CurrentUser() user: CurrentUserData, @Body() dto: GenerateLearningDto) {
    return this.learning.generate(user, dto);
  }

  @Get('recommendations/latest')
  latest(@CurrentUser() user: CurrentUserData) {
    return this.learning.latest(user);
  }

  @Post('suggestions/:id/hide')
  @ApiOperation({ summary: 'Ocultar (ou repor) uma sugestão' })
  hide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: HideLearningItemDto,
  ) {
    return this.learning.hide(user, id, dto);
  }

  @Post('suggestions/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: LearningFeedbackDto,
  ) {
    return this.learning.feedback(user, id, dto.helpful, dto.comment);
  }

  // ── Chefia / RH: apoio (só leitura) e necessidades agregadas ──────────────
  @Get('team')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Equipa directa (para abrir o plano em modo de apoio)' })
  team(@CurrentUser() user: CurrentUserData) {
    return this.learning.supportedTeam(user);
  }

  @Get('team-needs')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Necessidades de formação agregadas, sem dados individuais' })
  teamNeeds(@CurrentUser() user: CurrentUserData, @Query() q: TeamNeedsQueryDto) {
    return this.learning.teamNeeds(user, q);
  }

  @Get('team/:employeeId')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Plano de um colaborador (chefia directa ou RH/Admin), só leitura' })
  supported(
    @CurrentUser() user: CurrentUserData,
    @Param('employeeId', ParseIntPipe) employeeId: number,
  ) {
    return this.learning.supportedByEmployee(user, employeeId);
  }
}
