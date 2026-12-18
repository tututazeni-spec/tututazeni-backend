// src/compliance/hr-audits/hr-audits.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_DPO_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { HrAuditsService } from './hr-audits.service';
import { GrantAuditorAccessDto } from './hr-audits.dto';

@ApiTags('Compliance — Auditorias de RH')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/hr-audits')
export class HrAuditsController {
  constructor(private readonly hrAudits: HrAuditsService) {}

  @Get('overview')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Resumo das auditorias, constatações críticas e acções em atraso' })
  overview() {
    return this.hrAudits.overview();
  }

  @Get('auditors')
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Auditores e prazo do respectivo acesso' })
  auditors() {
    return this.hrAudits.listAuditors();
  }

  @Post('auditors/:userId/access')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Dar acesso temporário (só leitura) a um auditor' })
  grant(
    @CurrentUser() user: CurrentUserData,
    @Param('userId', ParseIntPipe) userId: number,
    @Body() dto: GrantAuditorAccessDto,
  ) {
    return this.hrAudits.grantAccess(user, userId, dto);
  }

  @Post('auditors/:userId/revoke')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_DPO_ROLES)
  @ApiOperation({ summary: 'Terminar já o acesso do auditor' })
  revoke(@CurrentUser() user: CurrentUserData, @Param('userId', ParseIntPipe) userId: number) {
    return this.hrAudits.revokeAccess(user, userId);
  }
}
