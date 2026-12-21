// src/health-safety/safety-policies/hs-policies.controller.ts
// Aba 10.3 — duas rotas-raiz: `safety/policies` e `safety/{inspections,meetings,equipment}`.
// Rotas fixas ANTES de `:id`.
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { HsPolicyStatus } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { HsPoliciesService } from './hs-policies.service';
import { HsInspectionsService } from './hs-inspections.service';
import {
  CompleteInspectionDto,
  CreateEquipmentDto,
  CreateInspectionDto,
  CreateMeetingDto,
  CreatePolicyDto,
  ListInspectionsQueryDto,
  ListPoliciesQueryDto,
  NewPolicyVersionDto,
  UpdateEquipmentDto,
  UpdatePolicyDto,
} from './hs-policies.dto';

@ApiTags('Saúde e Segurança — Políticas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/safety/policies')
export class HsPoliciesController {
  constructor(private readonly svc: HsPoliciesService) {}

  @Get('pending')
  pending(@CurrentUser() user: CurrentUserData) {
    return this.svc.pendingForMe(user);
  }

  @Get()
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListPoliciesQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePolicyDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
  ) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/versions')
  newVersion(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: NewPolicyVersionDto,
  ) {
    return this.svc.newVersion(user, id, dto);
  }

  @Get(':id/versions/:version/file')
  async versionFile(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.downloadVersionFile(user, id, version);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }

  @Post(':id/review')
  review(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.transition(user, id, HsPolicyStatus.IN_REVIEW);
  }

  @Post(':id/publish')
  publish(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.transition(user, id, HsPolicyStatus.PUBLISHED);
  }

  @Post(':id/archive')
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.transition(user, id, HsPolicyStatus.ARCHIVED);
  }

  @Post(':id/reopen')
  reopen(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.transition(user, id, HsPolicyStatus.DRAFT);
  }

  @Post(':id/acknowledge')
  acknowledge(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.acknowledge(user, id);
  }

  @Get(':id/acknowledgements')
  report(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.acknowledgementReport(user, id);
  }
}

@ApiTags('Saúde e Segurança — Inspeções')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/safety')
export class HsInspectionsController {
  constructor(private readonly svc: HsInspectionsService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('meetings')
  listMeetings(@CurrentUser() user: CurrentUserData) {
    return this.svc.listMeetings(user);
  }

  @Post('meetings')
  createMeeting(@CurrentUser() user: CurrentUserData, @Body() dto: CreateMeetingDto) {
    return this.svc.createMeeting(user, dto);
  }

  @Get('equipment')
  listEquipment(@CurrentUser() user: CurrentUserData) {
    return this.svc.listEquipment(user);
  }

  @Post('equipment')
  createEquipment(@CurrentUser() user: CurrentUserData, @Body() dto: CreateEquipmentDto) {
    return this.svc.createEquipment(user, dto);
  }

  @Patch('equipment/:id')
  updateEquipment(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateEquipmentDto,
  ) {
    return this.svc.updateEquipment(user, id, dto);
  }

  @Post('findings/:findingId/close')
  closeFinding(@CurrentUser() user: CurrentUserData, @Param('findingId') findingId: string) {
    return this.svc.closeFinding(user, findingId);
  }

  @Get('inspections')
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListInspectionsQueryDto) {
    return this.svc.list(user, q);
  }

  @Post('inspections')
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateInspectionDto) {
    return this.svc.create(user, dto);
  }

  @Get('inspections/:id')
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Post('inspections/:id/complete')
  complete(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CompleteInspectionDto,
  ) {
    return this.svc.complete(user, id, dto);
  }

  @Post('inspections/:id/cancel')
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.cancel(user, id);
  }
}
