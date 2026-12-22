// src/ai-hr/career-recommendations/career-recommendations.controller.ts
import { Body, Controller, Get, Param, ParseIntPipe, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_LEADER_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  AddToPdiDto,
  CareerFeedbackDto,
  CareerGuideDto,
  CareerSimulationDto,
  GenerateCareerDto,
  UpdateCareerPreferencesDto,
} from './career-recommendations.dto';
import { CareerRecommendationsService } from './career-recommendations.service';

@ApiTags('IA aplicada ao RH — 16.11 AI Career Recommendations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/career')
export class CareerRecommendationsController {
  constructor(private readonly career: CareerRecommendationsService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório, preferências e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.career.overview(user);
  }

  @Get('preferences')
  preferences(@CurrentUser() user: CurrentUserData) {
    return this.career.getPreferences(user);
  }

  @Put('preferences')
  @ApiOperation({ summary: 'Aderir/sair e partilhar (ou não) com a chefia directa' })
  updatePreferences(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateCareerPreferencesDto) {
    return this.career.updatePreferences(user, dto);
  }

  @Post('recommendations')
  @ApiOperation({ summary: 'Gerar percursos sugeridos, lacunas e plano de acção (próprio)' })
  generate(@CurrentUser() user: CurrentUserData, @Body() dto: GenerateCareerDto) {
    return this.career.generate(user, dto);
  }

  @Get('recommendations/latest')
  latest(@CurrentUser() user: CurrentUserData) {
    return this.career.latest(user);
  }

  @Post('simulate')
  @ApiOperation({ summary: 'Simulação «e se…»: o que falta e prazo aproximado' })
  simulate(@CurrentUser() user: CurrentUserData, @Body() dto: CareerSimulationDto) {
    return this.career.simulate(user, dto);
  }

  @Get('opportunities')
  @ApiOperation({ summary: 'Vagas internas compatíveis (visibilidade interna e opt-in)' })
  opportunities(@CurrentUser() user: CurrentUserData) {
    return this.career.opportunities(user);
  }

  @Post('guide')
  @ApiOperation({ summary: 'Guião e perguntas para a conversa de carreira' })
  guide(@CurrentUser() user: CurrentUserData, @Body() dto: CareerGuideDto) {
    return this.career.guide(user, dto);
  }

  @Post('suggestions/:id/pdi')
  @ApiOperation({ summary: 'Passar acções ao PDI (decisão do colaborador ou da chefia directa)' })
  addToPdi(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddToPdiDto,
  ) {
    return this.career.addToPdi(user, id, dto);
  }

  @Post('suggestions/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CareerFeedbackDto,
  ) {
    return this.career.feedback(user, id, dto.helpful, dto.comment);
  }

  // ── Chefia directa: só o que o colaborador partilhou ──────────────────────
  @Get('team')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Colaboradores da equipa directa que partilharam a recomendação' })
  team(@CurrentUser() user: CurrentUserData) {
    return this.career.sharedTeam(user);
  }

  @Get('team/:employeeId')
  @Roles(...AI_LEADER_ROLES)
  shared(
    @CurrentUser() user: CurrentUserData,
    @Param('employeeId', ParseIntPipe) employeeId: number,
  ) {
    return this.career.sharedByEmployee(user, employeeId);
  }
}
