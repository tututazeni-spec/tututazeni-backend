// src/health-safety/incidents/hs-incidents.controller.ts
// Rotas fixas (kpis, board, map, actions, notifications/pending) ANTES de `:id`.
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { HsActionsService } from './hs-actions.service';
import { HsIncidentsService } from './hs-incidents.service';
import {
  AddCauseDto,
  AdvanceIncidentDto,
  CreateActionDto,
  CreateIncidentDto,
  ListActionsQueryDto,
  ListIncidentsQueryDto,
  UpdateActionDto,
  UpdateIncidentDto,
  UpdateNotificationDto,
  UpsertInvestigationDto,
} from './hs-incidents.dto';

@ApiTags('Saúde e Segurança — Acidentes de trabalho')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/incidents')
export class HsIncidentsController {
  constructor(
    private readonly svc: HsIncidentsService,
    private readonly actions: HsActionsService,
  ) {}

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('board')
  board(@CurrentUser() user: CurrentUserData, @Query() q: ListIncidentsQueryDto) {
    return this.svc.board(user, q);
  }

  @Get('map')
  map(@CurrentUser() user: CurrentUserData, @Query() q: ListIncidentsQueryDto) {
    return this.svc.map(user, q);
  }

  @Get('notifications/pending')
  @ApiOperation({ summary: 'Comunicações a entidades com prazo a expirar' })
  pendingNotifications(@CurrentUser() user: CurrentUserData) {
    return this.svc.pendingNotifications(user);
  }

  @Get('payroll-export')
  @ApiOperation({ summary: 'Baixas por acidente para o Payroll (CSV; só Admin/RH)' })
  async payrollExport(
    @CurrentUser() user: CurrentUserData,
    @Query('from') from: string | undefined,
    @Query('to') to: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    const t = to ? new Date(to) : new Date();
    const f = from ? new Date(from) : new Date(t.getTime() - 31 * 86_400_000);
    const csv = await this.svc.payrollExport(user, f, t);
    res.set(safeDownloadHeaders({ filename: 'baixas-sst-payroll.csv', mime: 'text/csv' }));
    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'));
  }

  @Get('actions')
  listActions(@CurrentUser() user: CurrentUserData, @Query() q: ListActionsQueryDto) {
    return this.actions.list(user, q);
  }

  @Post('actions')
  createAction(@CurrentUser() user: CurrentUserData, @Body() dto: CreateActionDto) {
    return this.actions.create(user, dto);
  }

  @Patch('actions/:actionId')
  updateAction(
    @CurrentUser() user: CurrentUserData,
    @Param('actionId') actionId: string,
    @Body() dto: UpdateActionDto,
  ) {
    return this.actions.update(user, actionId, dto);
  }

  @Get()
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListIncidentsQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  @ApiOperation({
    summary: 'Registo rápido de acidente, quase-acidente ou perigo (qualquer colaborador)',
  })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateIncidentDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Get(':id/timeline')
  timeline(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.timeline(user, id);
  }

  @Get(':id/photos/:fileId')
  async photo(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.photo(user, id, fileId);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateIncidentDto,
  ) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/advance')
  advance(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AdvanceIncidentDto,
  ) {
    return this.svc.advance(user, id, dto);
  }

  @Put(':id/investigation')
  upsertInvestigation(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpsertInvestigationDto,
  ) {
    return this.svc.upsertInvestigation(user, id, dto);
  }

  @Post(':id/investigation/causes')
  addCause(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddCauseDto,
  ) {
    return this.svc.addCause(user, id, dto);
  }

  @Delete(':id/investigation/causes/:causeId')
  removeCause(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('causeId') causeId: string,
  ) {
    return this.svc.removeCause(user, id, causeId);
  }

  @Post(':id/investigation/complete')
  completeInvestigation(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.completeInvestigation(user, id);
  }

  @Patch(':id/notifications/:notificationId')
  updateNotification(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('notificationId') notificationId: string,
    @Body() dto: UpdateNotificationDto,
  ) {
    return this.svc.updateNotification(user, id, notificationId, dto);
  }
}
