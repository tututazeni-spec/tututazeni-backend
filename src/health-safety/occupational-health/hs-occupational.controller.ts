// src/health-safety/occupational-health/hs-occupational.controller.ts
// Rotas fixas (kpis, mine, certificates, consultations, position-profile) ANTES de `:userId`.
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { HsOccupationalService } from './hs-occupational.service';
import {
  CreateConsultationDto,
  IssueCertificateDto,
  ListOccupationalQueryDto,
  UpdateRestrictionsDto,
} from './hs-occupational.dto';

@ApiTags('Saúde e Segurança — Saúde ocupacional')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/occupational')
export class HsOccupationalController {
  constructor(private readonly svc: HsOccupationalService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('mine')
  @ApiOperation({ summary: 'A minha aptidão, exames agendados e fichas' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.svc.mine(user);
  }

  @Get('position-profile/:positionId')
  @ApiOperation({ summary: 'Perfil de risco do cargo (exames, EPI e formação que determina)' })
  positionProfile(
    @CurrentUser() user: CurrentUserData,
    @Param('positionId', ParseIntPipe) positionId: number,
  ) {
    return this.svc.positionProfile(user, positionId);
  }

  @Post('certificates')
  @ApiOperation({ summary: 'Emitir ficha de aptidão (só o médico)' })
  issue(@CurrentUser() user: CurrentUserData, @Body() dto: IssueCertificateDto) {
    return this.svc.issueCertificate(user, dto);
  }

  @Get('certificates/:id/pdf')
  async pdf(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.certificatePdf(user, id);
    res.set(safeDownloadHeaders({ filename: f.fileName, mime: 'application/pdf' }));
    return new StreamableFile(f.bytes);
  }

  @Post('certificates/:id/void')
  voidCertificate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.voidCertificate(user, id);
  }

  @Post('consultations')
  @ApiOperation({ summary: 'Registar consulta (clínico, só o médico)' })
  createConsultation(@CurrentUser() user: CurrentUserData, @Body() dto: CreateConsultationDto) {
    return this.svc.createConsultation(user, dto);
  }

  @Get('consultations/:userId')
  listConsultations(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', ParseIntPipe) userId: number,
  ) {
    return this.svc.listConsultations(user, userId);
  }

  @Get()
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListOccupationalQueryDto) {
    return this.svc.list(user, q);
  }

  @Get(':userId')
  detail(@CurrentUser() user: CurrentUserData, @Param('userId', ParseIntPipe) userId: number) {
    return this.svc.detail(user, userId);
  }

  @Patch(':userId/restrictions')
  restrictions(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: UpdateRestrictionsDto,
  ) {
    return this.svc.updateRestrictions(user, userId, dto);
  }

  @Post(':userId/return-to-work')
  returnToWork(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', ParseIntPipe) userId: number,
  ) {
    return this.svc.flagReturnToWork(user, userId);
  }
}
