// src/labour-relations/occurrences/lr-occurrences.controller.ts
// Rotas fixas (queue, board, kpis, types) declaradas ANTES de `:id` (regra de route shadowing).
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { assertCanWrite } from '../lr-access';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrOccurrencesService } from './lr-occurrences.service';
import {
  CreateFollowUpDto,
  CreateLinkDto,
  CreateOccurrenceDto,
  CreateOccurrenceTypeDto,
  ListOccurrencesQueryDto,
  ParticipantInputDto,
  ResolveOccurrenceDto,
  TriageOccurrenceDto,
  UpdateFollowUpDto,
  UpdateOccurrenceTypeDto,
  VoidOccurrenceDto,
} from './lr-occurrences.dto';

@ApiTags('Relações Laborais — Ocorrências')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('labour-relations/occurrences')
export class LrOccurrencesController {
  constructor(private readonly svc: LrOccurrencesService) {}

  @Get('types')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Tipos de ocorrência (formulário de registo)' })
  listTypes(@Query('includeInactive') includeInactive?: string) {
    return this.svc.listTypes(includeInactive === 'true');
  }

  @Post('types')
  @Roles(...LR_MANAGE_ROLES)
  createType(@CurrentUser() user: CurrentUserData, @Body() dto: CreateOccurrenceTypeDto) {
    assertCanWrite(user);
    return this.svc.createType(user, dto);
  }

  @Patch('types/:id')
  @Roles(...LR_MANAGE_ROLES)
  updateType(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateOccurrenceTypeDto,
  ) {
    assertCanWrite(user);
    return this.svc.updateType(user, id, dto);
  }

  @Get('kpis')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Indicadores agregados (grupos pequenos fundidos)' })
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('queue')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Fila de triagem (sem descrição)' })
  queue(@CurrentUser() user: CurrentUserData) {
    return this.svc.queue(user);
  }

  @Get('board')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Kanban por estado, só do que tenho acesso' })
  board(@CurrentUser() user: CurrentUserData, @Query() q: ListOccurrencesQueryDto) {
    return this.svc.board(user, q);
  }

  @Get()
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Lista paginada, só do que tenho acesso' })
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListOccurrencesQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Registo rápido de ocorrência' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateOccurrenceDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  @Roles(...AUTHENTICATED_ROLES)
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Get(':id/timeline')
  @Roles(...AUTHENTICATED_ROLES)
  timeline(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.timeline(user, id);
  }

  @Post(':id/triage')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Triagem: decisão humana do RH' })
  triage(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: TriageOccurrenceDto,
  ) {
    return this.svc.triage(user, id, dto);
  }

  @Post(':id/resolve')
  @Roles(...LR_MANAGE_ROLES)
  resolve(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ResolveOccurrenceDto,
  ) {
    return this.svc.resolveCase(user, id, dto.notes);
  }

  @Post(':id/void')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Anular com motivo (nunca apaga)' })
  voidOne(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: VoidOccurrenceDto,
  ) {
    return this.svc.void(user, id, dto.reason);
  }

  @Post(':id/participants')
  @Roles(...AUTHENTICATED_ROLES)
  addParticipant(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ParticipantInputDto,
  ) {
    return this.svc.addParticipant(user, id, dto);
  }

  @Post(':id/participants/:participantId/informed')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Registar que o colaborador visado foi informado' })
  informed(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('participantId') participantId: string,
  ) {
    return this.svc.markInformed(user, id, participantId);
  }

  @Post(':id/follow-ups')
  @Roles(...LR_MANAGE_ROLES)
  addFollowUp(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateFollowUpDto,
  ) {
    return this.svc.addFollowUp(user, id, dto);
  }

  @Patch(':id/follow-ups/:followUpId')
  @Roles(...LR_MANAGE_ROLES)
  updateFollowUp(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('followUpId') followUpId: string,
    @Body() dto: UpdateFollowUpDto,
  ) {
    return this.svc.updateFollowUp(user, id, followUpId, dto);
  }

  @Post(':id/links')
  @Roles(...LR_MANAGE_ROLES)
  addLink(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateLinkDto,
  ) {
    return this.svc.addLink(user, id, dto);
  }
}
