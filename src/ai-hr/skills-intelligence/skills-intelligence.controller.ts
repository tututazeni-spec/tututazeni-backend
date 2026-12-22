// src/ai-hr/skills-intelligence/skills-intelligence.controller.ts
import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_ADMIN_ROLES, AI_LEADER_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  CatalogDecisionDto,
  ExtractSkillsDto,
  GenerateCatalogDto,
  MapQueryDto,
  SearchPeopleQueryDto,
  SkillDecisionDto,
  SkillFeedbackDto,
} from './skills-intelligence.dto';
import { SkillsIntelligenceService } from './skills-intelligence.service';

@ApiTags('IA aplicada ao RH — 16.5 AI Skills Intelligence')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/skills')
export class SkillsIntelligenceController {
  constructor(private readonly skills: SkillsIntelligenceService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso obrigatório e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.skills.overview(user);
  }

  @Post('extract')
  @ApiOperation({ summary: 'Sugerir competências do catálogo a partir dos meus dados' })
  extract(@CurrentUser() user: CurrentUserData, @Body() dto: ExtractSkillsDto) {
    return this.skills.extract(user, dto);
  }

  @Get('inferences/latest')
  latest(@CurrentUser() user: CurrentUserData) {
    return this.skills.latest(user);
  }

  @Post('inferences/:id/items/:skillId/decision')
  @ApiOperation({
    summary: 'Confirmar (com nível corrigido) ou dispensar uma competência sugerida',
  })
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('skillId', ParseIntPipe) skillId: number,
    @Body() dto: SkillDecisionDto,
  ) {
    return this.skills.decide(user, id, skillId, dto);
  }

  @Post('inferences/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SkillFeedbackDto,
  ) {
    return this.skills.feedback(user, id, dto.helpful, dto.comment);
  }

  // ── Chefia directa / RH: apoio à confirmação ──────────────────────────────
  @Get('team')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Equipa directa, com competências por confirmar' })
  team(@CurrentUser() user: CurrentUserData) {
    return this.skills.supportedTeam(user);
  }

  @Get('team/:employeeId')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Competências sugeridas a um colaborador (chefia directa ou RH/Admin)' })
  supported(
    @CurrentUser() user: CurrentUserData,
    @Param('employeeId', ParseIntPipe) employeeId: number,
  ) {
    return this.skills.supportedByEmployee(user, employeeId);
  }

  @Post('team/:employeeId/inferences/:id/items/:skillId/decision')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'A chefia confirma ou dispensa uma competência do colaborador' })
  decideForEmployee(
    @CurrentUser() user: CurrentUserData,
    @Param('employeeId', ParseIntPipe) employeeId: number,
    @Param('id') id: string,
    @Param('skillId', ParseIntPipe) skillId: number,
    @Body() dto: SkillDecisionDto,
  ) {
    return this.skills.decideForEmployee(user, employeeId, id, skillId, dto);
  }

  // ── Mapa agregado e pesquisa (chefias) ─────────────────────────────────────
  @Get('map')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Mapa de competências agregado, sem dados individuais' })
  map(@CurrentUser() user: CurrentUserData, @Query() q: MapQueryDto) {
    return this.skills.map(user, q);
  }

  @Get('search')
  @Roles(...AI_LEADER_ROLES)
  @ApiOperation({ summary: 'Pessoas por competência (só quem optou por visibilidade)' })
  search(@CurrentUser() user: CurrentUserData, @Query() q: SearchPeopleQueryDto) {
    return this.skills.searchPeople(user, q);
  }

  // ── Catálogo (RH/Admin) ────────────────────────────────────────────────────
  @Post('catalog-suggestions')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Propor novas competências para o catálogo (vagas e textos)' })
  generateCatalog(@CurrentUser() user: CurrentUserData, @Body() dto: GenerateCatalogDto) {
    return this.skills.generateCatalog(user, dto);
  }

  @Get('catalog-suggestions/latest')
  @Roles(...AI_ADMIN_ROLES)
  latestCatalog(@CurrentUser() user: CurrentUserData) {
    return this.skills.latestCatalog(user);
  }

  @Post('catalog-suggestions/:id/items/:key/decision')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar no catálogo ou dispensar uma competência proposta' })
  decideCatalog(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('key') key: string,
    @Body() dto: CatalogDecisionDto,
  ) {
    return this.skills.decideCatalog(user, id, key, dto);
  }
}
