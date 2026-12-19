// src/compliance/privacy/privacy.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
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
import { COMPLIANCE_DPO_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { PrivacyService } from './privacy.service';
import {
  CreatePrivacyActivityDto,
  PrivacyActivityQueryDto,
  PrivacyRequestQueryDto,
  UpdatePrivacyActivityDto,
} from './privacy.dto';

@ApiTags('Compliance — Privacidade')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/privacy')
export class PrivacyController {
  constructor(private readonly privacy: PrivacyService) {}

  @Get('activities')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Registo de actividades de tratamento' })
  listActivities(@Query() query: PrivacyActivityQueryDto) {
    return this.privacy.listActivities(query);
  }

  @Get('activities/:id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Ficha da actividade de tratamento' })
  findActivity(@Param('id') id: string) {
    return this.privacy.findActivity(id);
  }

  @Post('activities')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Registar actividade de tratamento' })
  createActivity(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePrivacyActivityDto) {
    return this.privacy.createActivity(user, dto);
  }

  @Patch('activities/:id')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Editar actividade de tratamento' })
  updateActivity(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePrivacyActivityDto,
  ) {
    return this.privacy.updateActivity(user, id, dto);
  }

  @Post('activities/:id/review')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Marcar a actividade como revista hoje' })
  review(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.privacy.markReviewed(user, id);
  }

  @Delete('activities/:id')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Eliminar actividade de tratamento' })
  removeActivity(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.privacy.removeActivity(user, id);
  }

  @Get('requests/stats')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Pedidos de titulares em aberto e em atraso' })
  requestStats() {
    return this.privacy.requestStats();
  }

  @Get('requests')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({
    summary: 'Pedidos dos titulares com contador de prazo (dados de Definições › Privacidade)',
  })
  listRequests(@Query() query: PrivacyRequestQueryDto) {
    return this.privacy.listRequests(query);
  }

  @Get('requests/:id/erasure-check')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'O que bloqueia a eliminação (legal holds, retenção)' })
  erasureCheck(@Param('id', ParseIntPipe) id: number) {
    return this.privacy.erasureCheck(id);
  }
}
