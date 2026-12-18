// src/recruitment/applications/applications.controller.ts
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
import { ApplicationsService } from './applications.service';
import {
  AddNoteDto,
  ApplicationQueryDto,
  BoardQueryDto,
  BulkMoveDto,
  BulkRejectDto,
  CreateApplicationDto,
  MoveApplicationDto,
  RejectApplicationDto,
  SetScoreDto,
  StatusReasonDto,
} from './applications.dto';

@ApiTags('Recruitment — Candidaturas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/applications')
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  @Get('stats')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({
    summary: 'KPIs das candidaturas (activas, novas, paradas, reprovadas, contratadas)',
  })
  stats(@CurrentUser() user: CurrentUserData) {
    return this.applications.stats(user);
  }

  @Get('board')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Quadro Kanban de uma vaga (etapas com candidaturas activas)' })
  board(@CurrentUser() user: CurrentUserData, @Query() query: BoardQueryDto) {
    return this.applications.board(user, query.vacancyId);
  }

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Listar candidaturas (paginado, com filtros)' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: ApplicationQueryDto) {
    return this.applications.list(user, query);
  }

  @Post('bulk/move')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Mover várias candidaturas de etapa' })
  bulkMove(@CurrentUser() user: CurrentUserData, @Body() dto: BulkMoveDto) {
    return this.applications.bulkMove(user, dto);
  }

  @Post('bulk/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Reprovar várias candidaturas (motivo obrigatório)' })
  bulkReject(@CurrentUser() user: CurrentUserData, @Body() dto: BulkRejectDto) {
    return this.applications.bulkReject(user, dto);
  }

  @Get(':id')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe da candidatura com histórico, notas e triagem' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.applications.findOne(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Inscrever um candidato numa vaga (exige consentimento válido)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateApplicationDto) {
    return this.applications.create(user, dto);
  }

  @Post(':id/move')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Mover de etapa' })
  move(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: MoveApplicationDto,
  ) {
    return this.applications.move(user, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Reprovar (motivo obrigatório, e-mail opcional)' })
  reject(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RejectApplicationDto,
  ) {
    return this.applications.reject(user, id, dto);
  }

  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar desistência' })
  withdraw(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.applications.withdraw(user, id, dto.reason);
  }

  @Post(':id/talent-pool')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Mover para o banco de talentos' })
  toTalentPool(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: StatusReasonDto,
  ) {
    return this.applications.toTalentPool(user, id, dto.reason);
  }

  @Post(':id/reactivate')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Reativar candidatura reprovada, desistida ou no banco de talentos' })
  reactivate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.applications.reactivate(user, id);
  }

  @Post(':id/score')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Atribuir pontuação (0–100)' })
  setScore(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SetScoreDto,
  ) {
    return this.applications.setScore(user, id, dto.score);
  }

  @Post(':id/notes')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Adicionar nota (privada por omissão)' })
  addNote(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: AddNoteDto) {
    return this.applications.addNote(user, id, dto);
  }
}
