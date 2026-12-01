// src/career/career.controller.ts
import { AnyAuthenticated } from '../common/decorators/authz.decorators';
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { CareerService } from './career.service';
import {
  CreateCareerPathDto,
  UpdateCareerPathDto,
  AddCareerPathStepDto,
  SyncCareerPathStepsDto,
  CreateCareerPlanDto,
  UpdateCareerPlanDto,
  AddCareerGoalDto,
  CreateInternalVacancyDto,
  ApplyToVacancyDto,
  UpdateApplicationStatusDto,
  CareerInterestDto,
  VacancyFilterDto,
  CareerAnalyticsFilterDto,
  CreateJobFamilyDto,
  UpdateJobFamilyDto,
} from './career.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, Roles, CurrentUserData } from '../common/decorators';
import { Role } from '../auth/enums/role.enum';
import { isPrivileged } from '../common/authz/ownership';

@ApiTags('Career')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('career')
export class CareerController {
  constructor(private readonly svc: CareerService) {}

  // ── Perfil de Carreira ────────────────────────────────────────────────────

  @Get('me')
  @ApiOperation({ summary: 'Dashboard de carreira do utilizador autenticado' })
  @AnyAuthenticated()
  myProfile(@CurrentUser() user: CurrentUserData) {
    return this.svc.getCareerProfile(user.id);
  }

  @Get('me/gap-analysis')
  @ApiOperation({ summary: 'Análise de gap de competências para o cargo actual' })
  @AnyAuthenticated()
  myGapAnalysis(@CurrentUser() user: CurrentUserData) {
    return this.svc.getCompetencyGapsForUser(user.id);
  }

  @Get('me/promotion-eligibility')
  @ApiOperation({ summary: 'Verificar elegibilidade para promoção' })
  @AnyAuthenticated()
  myPromotionEligibility(@CurrentUser() user: CurrentUserData) {
    return this.svc.checkPromotionEligibility(user.id);
  }

  @Post('me/promotion-request')
  @ApiOperation({ summary: 'Submeter pedido de promoção' })
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  requestPromotion(
    @CurrentUser() user: CurrentUserData,
    @Body('targetPositionId', ParseIntPipe) targetPositionId: number,
    @Body('justification') justification: string,
  ) {
    return this.svc.requestPromotion(user.id, targetPositionId, justification);
  }

  @Get('positions')
  @ApiOperation({ summary: 'Catálogo de cargos (para o seletor do simulador de carreira)' })
  @AnyAuthenticated()
  listPositions() {
    return this.svc.listPositions();
  }

  @Get('me/simulate/:targetPositionId')
  @ApiOperation({ summary: 'Simulador de carreira — o que falta para chegar ao cargo X' })
  @AnyAuthenticated()
  simulate(
    @CurrentUser() user: CurrentUserData,
    @Param('targetPositionId', ParseIntPipe) targetPositionId: number,
  ) {
    return this.svc.simulateNextRole(user.id, targetPositionId);
  }

  @Put('me/interests')
  @ApiOperation({ summary: 'Atualizar interesses e objetivos de carreira' })
  @AnyAuthenticated()
  updateInterests(@CurrentUser() user: CurrentUserData, @Body() dto: CareerInterestDto) {
    return this.svc.updateCareerInterests(user.id, dto);
  }

  @Get('users/:userId/profile')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Dashboard de carreira de um colaborador específico (RH/Gestor)' })
  userProfile(@Param('userId', ParseIntPipe) userId: number) {
    return this.svc.getCareerProfile(userId);
  }

  @Get('users/:userId/gap-analysis')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Gap analysis de um colaborador' })
  userGapAnalysis(@Param('userId', ParseIntPipe) userId: number) {
    return this.svc.getCompetencyGapsForUser(userId);
  }

  @Get('users/:userId/simulate/:targetPositionId')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Simular carreira de um colaborador' })
  simulateUser(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', ParseIntPipe) userId: number,
    @Param('targetPositionId', ParseIntPipe) targetPositionId: number,
  ) {
    // GESTOR continua a ver o estado de cada requisito mas não o valor que o
    // colaborador tem (habilitação, nível de idioma, certificação): sem escopo de
    // equipa neste endpoint, isso expunha dados de qualquer colaborador.
    return this.svc.simulateNextRole(userId, targetPositionId, {
      redactActual: !isPrivileged(user, [Role.ADMIN, Role.RH]),
    });
  }

  // ── Famílias Profissionais ────────────────────────────────────────────────

  @Get('job-families')
  @ApiOperation({ summary: 'Listar famílias profissionais' })
  @AnyAuthenticated()
  findJobFamilies() {
    return this.svc.findAllJobFamilies();
  }

  @Post('job-families')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar família profissional' })
  createJobFamily(@Body() dto: CreateJobFamilyDto) {
    return this.svc.createJobFamily(dto);
  }

  @Put('job-families/:id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar família profissional' })
  updateJobFamily(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateJobFamilyDto) {
    return this.svc.updateJobFamily(id, dto);
  }

  // ── Trilhas de Carreira ───────────────────────────────────────────────────

  @Get('paths')
  @ApiOperation({ summary: 'Listar trilhas de carreira' })
  @ApiQuery({ name: 'departmentId', required: false })
  @AnyAuthenticated()
  findPaths(@Query('departmentId') deptId?: string) {
    return this.svc.findAllCareerPaths(deptId ? parseInt(deptId) : undefined);
  }

  @Get('paths/:id')
  @ApiOperation({ summary: 'Detalhe de uma trilha' })
  @AnyAuthenticated()
  findPath(@Param('id', ParseIntPipe) id: number) {
    return this.svc.findOneCareerPath(id);
  }

  @Post('paths')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Criar trilha de carreira' })
  createPath(@Body() dto: CreateCareerPathDto) {
    return this.svc.createCareerPath(dto);
  }

  @Put('paths/:id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Actualizar trilha' })
  updatePath(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCareerPathDto) {
    return this.svc.updateCareerPath(id, dto);
  }

  @Delete('paths/:id')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Apagar trilha de carreira' })
  removePath(@Param('id', ParseIntPipe) id: number) {
    return this.svc.removeCareerPath(id);
  }

  @Post('paths/:id/steps')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Adicionar cargo à trilha' })
  addStep(@Param('id', ParseIntPipe) id: number, @Body() dto: AddCareerPathStepDto) {
    return this.svc.addCareerPathStep(id, dto);
  }

  @Put('paths/:id/steps')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Substituir os passos da trilha (editar cargos/níveis)' })
  syncSteps(@Param('id', ParseIntPipe) id: number, @Body() dto: SyncCareerPathStepsDto) {
    return this.svc.syncCareerPathSteps(id, dto);
  }

  @Delete('paths/steps/:stepId')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Remover passo da trilha' })
  removeStep(@Param('stepId', ParseIntPipe) stepId: number) {
    return this.svc.removeCareerPathStep(stepId);
  }

  // ── Plano de Carreira Pessoal ─────────────────────────────────────────────

  @Get('me/plan')
  @ApiOperation({ summary: 'Obter plano de carreira activo' })
  @AnyAuthenticated()
  myPlan(@CurrentUser() user: CurrentUserData) {
    return this.svc.getMyCareerPlan(user.id);
  }

  @Post('me/plan')
  @ApiOperation({ summary: 'Criar plano de carreira' })
  @AnyAuthenticated()
  createPlan(@CurrentUser() user: CurrentUserData, @Body() dto: CreateCareerPlanDto) {
    return this.svc.createCareerPlan(user.id, dto);
  }

  @Put('me/plan/:planId')
  @ApiOperation({ summary: 'Actualizar plano de carreira' })
  @AnyAuthenticated()
  updatePlan(
    @CurrentUser() user: CurrentUserData,
    @Param('planId', ParseIntPipe) planId: number,
    @Body() dto: UpdateCareerPlanDto,
  ) {
    return this.svc.updateCareerPlan(planId, user.id, dto);
  }

  @Post('me/plan/:planId/goals')
  @ApiOperation({ summary: 'Adicionar objetivo ao plano' })
  @AnyAuthenticated()
  addGoal(
    @CurrentUser() user: CurrentUserData,
    @Param('planId', ParseIntPipe) planId: number,
    @Body() dto: AddCareerGoalDto,
  ) {
    return this.svc.addGoalToPlan(planId, user.id, dto);
  }

  @Patch('me/goals/:goalId/progress')
  @ApiOperation({ summary: 'Atualizar progresso de um objetivo (0-100)' })
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  updateGoal(
    @CurrentUser() user: CurrentUserData,
    @Param('goalId', ParseIntPipe) goalId: number,
    @Body('progress', ParseIntPipe) progress: number,
  ) {
    return this.svc.updateGoalProgress(goalId, user.id, progress);
  }

  // ── Vagas Internas ────────────────────────────────────────────────────────

  @Get('vacancies')
  @ApiOperation({ summary: 'Listar vagas internas (com match score se autenticado)' })
  @AnyAuthenticated()
  findVacancies(@Query() filters: VacancyFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.findAllVacancies(filters, user.id);
  }

  @Post('vacancies')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Criar vaga interna' })
  createVacancy(@CurrentUser() user: CurrentUserData, @Body() dto: CreateInternalVacancyDto) {
    return this.svc.createVacancy(user.id, dto);
  }

  @Delete('vacancies/:id')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Apagar vaga interna (e respectivas candidaturas)' })
  removeVacancy(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.removeVacancy(id, user);
  }

  @Patch('vacancies/:id/publish')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Publicar vaga (notifica colaboradores com match)' })
  @HttpCode(HttpStatus.OK)
  publishVacancy(@Param('id', ParseIntPipe) id: number) {
    return this.svc.publishVacancy(id);
  }

  @Post('vacancies/:id/apply')
  @ApiOperation({ summary: 'Candidatar-se a uma vaga interna' })
  @AnyAuthenticated()
  apply(
    @Param('id', ParseIntPipe) vacancyId: number,
    @CurrentUser() user: CurrentUserData,
    @Body() dto: ApplyToVacancyDto,
  ) {
    return this.svc.applyToVacancy(vacancyId, user.id, dto);
  }

  @Get('me/applications')
  @ApiOperation({ summary: 'As minhas candidaturas' })
  @AnyAuthenticated()
  myApplications(@CurrentUser() user: CurrentUserData) {
    return this.svc.getMyApplications(user.id);
  }

  @Get('vacancies/:id/applications')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Listar candidaturas de uma vaga (para revisão)' })
  vacancyApplications(@Param('id', ParseIntPipe) id: number) {
    return this.svc.getVacancyApplications(id);
  }

  @Patch('vacancies/applications/:appId/status')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Atualizar status de candidatura' })
  @HttpCode(HttpStatus.OK)
  updateAppStatus(
    @Param('appId', ParseIntPipe) appId: number,
    @Body() dto: UpdateApplicationStatusDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    return this.svc.updateApplicationStatus(appId, dto, user);
  }

  // ── Histórico ─────────────────────────────────────────────────────────────

  @Get('me/history')
  @ApiOperation({ summary: 'Histórico de carreira do utilizador autenticado' })
  @AnyAuthenticated()
  myHistory(@CurrentUser() user: CurrentUserData) {
    return this.svc.getCareerHistory(user.id);
  }

  @Get('users/:userId/history')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Histórico de carreira de um colaborador (RH/Gestor)' })
  userHistory(@Param('userId', ParseIntPipe) userId: number) {
    return this.svc.getCareerHistory(userId);
  }

  // ── Analytics ─────────────────────────────────────────────────────────────

  @Get('overview')
  @Roles(Role.ADMIN, Role.RH, Role.GESTOR)
  @ApiOperation({ summary: 'Visão geral de carreira (RH/Gestor) — agrega os 3 dashboards' })
  overview(@Query() filters: CareerAnalyticsFilterDto) {
    return this.svc.getCareerOverview(filters);
  }

  @Get('analytics')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Analytics de carreira (promoções, vagas, PDI, risco)' })
  analytics(@Query() filters: CareerAnalyticsFilterDto) {
    return this.svc.getCareerAnalytics(filters);
  }

  @Get('analytics/talent-heatmap')
  @Roles(Role.ADMIN, Role.RH)
  @ApiOperation({ summary: 'Heatmap de talentos (9-box)' })
  @ApiQuery({ name: 'departmentId', required: false })
  heatmap(@Query('departmentId') deptId?: string) {
    return this.svc.getTalentHeatmap(deptId ? parseInt(deptId) : undefined);
  }
}
