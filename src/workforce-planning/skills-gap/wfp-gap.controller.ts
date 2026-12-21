// src/workforce-planning/skills-gap/wfp-gap.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService } from '../wfp-access.service';
import { WFP_MANAGE_ROLES, WFP_PROPOSE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import { DecideSuggestionDto, RunGapAnalysisDto, SuggestDto, UpdateGapItemDto } from '../wfp.dto';
import { WfpGapService } from './wfp-gap.service';

@ApiTags('Planeamento da Força de Trabalho — Lacunas de competências (12.5)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/skill-gaps')
export class WfpGapController {
  constructor(
    private readonly svc: WfpGapService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('analyses')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Análises de lacunas' })
  async list(@CurrentUser() user: CurrentUserData) {
    return this.svc.list(await this.access.scopeOf(user));
  }

  @Post('analyses')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Executar análise (oferta atual vs. procura planeada)' })
  async run(@CurrentUser() user: CurrentUserData, @Body() dto: RunGapAnalysisDto) {
    return this.svc.run(user, await this.access.scopeOf(user), dto);
  }

  @Get('analyses/compare/:a/:b')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Comparar duas análises' })
  async compare(
    @CurrentUser() user: CurrentUserData,
    @Param('a') a: string,
    @Param('b') b: string,
  ) {
    return this.svc.compare(await this.access.scopeOf(user), a, b);
  }

  @Get('analyses/:id')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Resultado agregado (matriz, ranking, investimento)' })
  async get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.get(await this.access.scopeOf(user), id);
  }

  @Patch('items/:itemId')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Plano de fecho: estratégia, responsável, prazo, custo' })
  async updateItem(
    @CurrentUser() user: CurrentUserData,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateGapItemDto,
  ) {
    return this.svc.updateItem(user, await this.access.scopeOf(user), itemId, dto);
  }

  @Get('items/:itemId/people')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Detalhe por colaborador (RH e chefia direta; auditado)' })
  async people(@CurrentUser() user: CurrentUserData, @Param('itemId') itemId: string) {
    return this.svc.people(user, await this.access.scopeOf(user), itemId);
  }

  @Post('items/:itemId/suggest')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Gerar SUGESTÃO (formação, PDI, contratação ou mentoria)' })
  async suggest(
    @CurrentUser() user: CurrentUserData,
    @Param('itemId') itemId: string,
    @Body() dto: SuggestDto,
  ) {
    return this.svc.suggest(user, await this.access.scopeOf(user), itemId, dto);
  }

  @Get('suggestions')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Sugestões geradas' })
  async suggestions(@CurrentUser() user: CurrentUserData, @Query('status') status?: string) {
    return this.svc.suggestions(await this.access.scopeOf(user), status);
  }

  @Post('suggestions/:id/decide')
  @Roles(...WFP_MANAGE_ROLES)
  @ApiOperation({ summary: 'Aceitar ou dispensar sugestão' })
  async decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideSuggestionDto,
  ) {
    return this.svc.decideSuggestion(user, await this.access.scopeOf(user), id, dto);
  }
}
