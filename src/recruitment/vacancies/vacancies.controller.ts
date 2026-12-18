// src/recruitment/vacancies/vacancies.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { RECRUITMENT_MANAGER_ROLES, RECRUITMENT_READ_ROLES } from '../recruitment.constants';
import { VacanciesService } from './vacancies.service';
import {
  UpdateStageDto,
  AddVacancyChannelDto,
  ChangeVacancyStatusDto,
  CreateVacancyDto,
  UpdateVacancyDto,
  VacancyQueryDto,
} from './vacancies.dto';

@ApiTags('Recruitment — Vagas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/vacancies')
export class VacanciesController {
  constructor(private readonly vacancies: VacanciesService) {}

  @Get('stats')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'KPIs das vagas (abertas, candidaturas, dias em aberto, a expirar)' })
  stats(@CurrentUser() user: CurrentUserData) {
    return this.vacancies.stats(user);
  }

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Listar vagas (paginado, com filtros)' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: VacancyQueryDto) {
    return this.vacancies.list(user, query);
  }

  @Get(':id')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe da vaga com canais, pipeline e candidaturas por etapa' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.vacancies.findOne(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Criar vaga (a partir de uma requisição aprovada)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateVacancyDto) {
    return this.vacancies.create(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Editar vaga' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateVacancyDto,
  ) {
    return this.vacancies.update(user, id, dto);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Mudar o estado (publicar, pausar, fechar, preenchida)' })
  changeStatus(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ChangeVacancyStatusDto,
  ) {
    return this.vacancies.changeStatus(user, id, dto.status);
  }

  @Patch(':id/stages/:stageId')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Configurar etapa do pipeline (nome, SLA, teste automático)' })
  updateStage(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('stageId') stageId: string,
    @Body() dto: UpdateStageDto,
  ) {
    return this.vacancies.updateStage(user, id, stageId, dto);
  }

  @Post(':id/duplicate')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Duplicar vaga (cópia em rascunho)' })
  duplicate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.vacancies.duplicate(user, id);
  }

  @Post(':id/channels')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Registar canal de publicação e custo' })
  addChannel(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddVacancyChannelDto,
  ) {
    return this.vacancies.addChannel(user, id, dto);
  }

  @Delete(':id/channels/:channelId')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Remover canal de publicação' })
  removeChannel(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('channelId') channelId: string,
  ) {
    return this.vacancies.removeChannel(user, id, channelId);
  }
}
