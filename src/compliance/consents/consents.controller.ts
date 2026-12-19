// src/compliance/consents/consents.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AnyAuthenticated } from '../../common/decorators/authz.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_DPO_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { ConsentsService } from './consents.service';
import {
  ConsentActionDto,
  ConsentRecordQueryDto,
  CreateConsentPurposeDto,
  UpdateConsentPurposeDto,
} from './consents.dto';

@ApiTags('Compliance — Consentimentos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/consents')
export class ConsentsController {
  constructor(private readonly consents: ConsentsService) {}

  // ─── Colaborador ─────────────────────────────────────────────────────────

  @Get('me')
  @AnyAuthenticated()
  @ApiOperation({ summary: 'Os meus consentimentos (finalidades activas e estado)' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.consents.mine(user.id);
  }

  @Post('me/:purposeId/grant')
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  @ApiOperation({ summary: 'Conceder consentimento' })
  grant(
    @CurrentUser() user: CurrentUserData,
    @Param('purposeId') purposeId: string,
    @Body() dto: ConsentActionDto,
    @Req() req: Request,
  ) {
    return this.consents.grant(user, purposeId, dto, req.ip);
  }

  @Post('me/:purposeId/revoke')
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  @ApiOperation({ summary: 'Revogar consentimento (tão fácil como conceder)' })
  revoke(
    @CurrentUser() user: CurrentUserData,
    @Param('purposeId') purposeId: string,
    @Body() dto: ConsentActionDto,
    @Req() req: Request,
  ) {
    return this.consents.revoke(user, purposeId, dto, req.ip);
  }

  // ─── Gestão ──────────────────────────────────────────────────────────────

  @Get('purposes')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Finalidades com taxa de consentimento' })
  listPurposes() {
    return this.consents.listPurposes();
  }

  @Post('purposes')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Criar finalidade de consentimento' })
  createPurpose(@CurrentUser() user: CurrentUserData, @Body() dto: CreateConsentPurposeDto) {
    return this.consents.createPurpose(user, dto);
  }

  @Patch('purposes/:id')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Editar finalidade (mudar o texto sobe a versão)' })
  updatePurpose(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateConsentPurposeDto,
  ) {
    return this.consents.updatePurpose(user, id, dto);
  }

  @Get('records')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Histórico de consentimentos (só leitura)' })
  records(@Query() query: ConsentRecordQueryDto) {
    return this.consents.listRecords(query);
  }
}
