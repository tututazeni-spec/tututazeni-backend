// src/recruitment/interviews/interviews.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import {
  RECRUITMENT_ADMIN_ROLES,
  RECRUITMENT_MANAGER_ROLES,
  RECRUITMENT_READ_ROLES,
} from '../recruitment.constants';
import { InterviewsService } from './interviews.service';
import {
  CancelInterviewDto,
  CompareQueryDto,
  CreateInterviewDto,
  InterviewQueryDto,
  RescheduleInterviewDto,
  SubmitScorecardDto,
} from './interviews.dto';

@ApiTags('Recruitment — Entrevistas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/interviews')
export class InterviewsController {
  constructor(private readonly interviews: InterviewsService) {}

  @Get('compare')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Comparar candidaturas pelas fichas de avaliação' })
  compare(@CurrentUser() user: CurrentUserData, @Query() q: CompareQueryDto) {
    return this.interviews.compare(
      user,
      q.applicationIds
        .split(',')
        .map(s => s.trim())
        .filter(Boolean),
    );
  }

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Listar entrevistas (calendário/lista/minhas)' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: InterviewQueryDto) {
    return this.interviews.list(user, query);
  }

  @Get(':id')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe da entrevista' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.interviews.findOne(user, id);
  }

  @Get(':id/consolidated')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Avaliações consolidadas (após submeter a sua ficha)' })
  consolidated(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.interviews.consolidated(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Agendar entrevista (verifica conflitos e envia convites)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateInterviewDto) {
    return this.interviews.create(user, dto);
  }

  @Post(':id/reschedule')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Reagendar' })
  reschedule(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RescheduleInterviewDto,
  ) {
    return this.interviews.reschedule(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Cancelar' })
  cancel(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CancelInterviewDto,
  ) {
    return this.interviews.cancel(user, id, dto);
  }

  @Post(':id/no-show')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar falta do candidato' })
  noShow(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.interviews.markNoShow(user, id);
  }

  @Post(':id/scorecard')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Submeter a ficha de avaliação (só entrevistadores desta entrevista)' })
  scorecard(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SubmitScorecardDto,
  ) {
    return this.interviews.submitScorecard(user, id, dto);
  }
}
