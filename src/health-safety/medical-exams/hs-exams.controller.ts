// src/health-safety/medical-exams/hs-exams.controller.ts
// Rotas fixas (types, mine, due, calendar, kpis, export, bulk-reschedule) ANTES de `:id`.
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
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
import { HsExamsService } from './hs-exams.service';
import {
  BulkRescheduleDto,
  CompleteExamDto,
  CreateExamTypeDto,
  CreateScheduleDto,
  ListSchedulesQueryDto,
  RescheduleDto,
  UpdateExamTypeDto,
} from './hs-exams.dto';

@ApiTags('Saúde e Segurança — Exames médicos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/exams')
export class HsExamsController {
  constructor(private readonly svc: HsExamsService) {}

  @Get('types')
  listTypes(@Query('includeInactive') includeInactive?: string) {
    return this.svc.listTypes(includeInactive === 'true');
  }

  @Post('types')
  createType(@CurrentUser() user: CurrentUserData, @Body() dto: CreateExamTypeDto) {
    return this.svc.createType(user, dto);
  }

  @Patch('types/:id')
  updateType(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateExamTypeDto,
  ) {
    return this.svc.updateType(user, id, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: CurrentUserData) {
    return this.svc.mine(user);
  }

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('due')
  @ApiOperation({ summary: 'Exames devidos por cargo/risco/periodicidade' })
  due(@CurrentUser() user: CurrentUserData, @Query('horizonDays') horizonDays?: string) {
    const n = Number(horizonDays);
    return this.svc.due(user, Number.isFinite(n) && n > 0 && n <= 365 ? n : 30);
  }

  @Get('calendar')
  calendar(
    @CurrentUser() user: CurrentUserData,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const f = from ? new Date(from) : new Date();
    const t = to ? new Date(to) : new Date(f.getTime() + 31 * 86_400_000);
    return this.svc.calendar(user, f, t);
  }

  @Get('export')
  @ApiOperation({ summary: 'Mapa de exames em CSV (sem dados clínicos)' })
  async export(@CurrentUser() user: CurrentUserData, @Res({ passthrough: true }) res: Response) {
    const csv = await this.svc.exportCsv(user);
    res.set(safeDownloadHeaders({ filename: 'mapa-exames.csv', mime: 'text/csv' }));
    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'));
  }

  @Post('bulk-reschedule')
  bulkReschedule(@CurrentUser() user: CurrentUserData, @Body() dto: BulkRescheduleDto) {
    return this.svc.bulkReschedule(user, dto);
  }

  @Get()
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListSchedulesQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateScheduleDto) {
    return this.svc.create(user, dto);
  }

  @Post(':id/reschedule')
  reschedule(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RescheduleDto,
  ) {
    return this.svc.reschedule(user, id, dto);
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }

  @Post(':id/missed')
  missed(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.markMissed(user, id);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Registar resultado (só o médico): aptidão + dados clínicos restritos' })
  complete(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CompleteExamDto,
  ) {
    return this.svc.complete(user, id, dto);
  }

  @Get(':id/result-file')
  async resultFile(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.downloadResultFile(user, id);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }
}
