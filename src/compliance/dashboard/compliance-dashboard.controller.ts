// src/compliance/dashboard/compliance-dashboard.controller.ts
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AnyAuthenticated } from '../../common/decorators/authz.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { ComplianceDashboardService } from './compliance-dashboard.service';

@ApiTags('Compliance — Painel')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/dashboard')
export class ComplianceDashboardController {
  constructor(private readonly dashboard: ComplianceDashboardService) {}

  @Get('me')
  @AnyAuthenticated()
  @ApiOperation({ summary: 'O que falta ao próprio utilizador (políticas e consentimentos)' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.dashboard.mine(user);
  }

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Resumo do módulo para os StatCards' })
  summary() {
    return this.dashboard.summary();
  }
}
