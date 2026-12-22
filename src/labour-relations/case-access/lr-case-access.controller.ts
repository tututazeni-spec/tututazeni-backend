// src/labour-relations/case-access/lr-case-access.controller.ts
import { Body, Controller, Get, Param, ParseEnumPipe, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { LrCaseType } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { assertCanWrite } from '../lr-access';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrCaseAccessService } from './lr-case-access.service';
import { GrantCaseAccessDto, RevokeCaseAccessDto } from './lr-case-access.dto';

@ApiTags('Relações Laborais — Acesso por caso')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('labour-relations/access')
export class LrCaseAccessController {
  constructor(private readonly access: LrCaseAccessService) {}

  @Get('mine')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Casos a que tenho acesso ativo' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.access.listMine(user);
  }

  @Get(':caseType/:caseId')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Lista de acesso de um caso (auditada)' })
  forCase(
    @CurrentUser() user: CurrentUserData,
    @Param('caseType', new ParseEnumPipe(LrCaseType)) caseType: LrCaseType,
    @Param('caseId') caseId: string,
  ) {
    return this.access.listForCase(user, caseType, caseId);
  }

  @Post()
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Conceder acesso a um caso (motivo obrigatório)' })
  grant(@CurrentUser() user: CurrentUserData, @Body() dto: GrantCaseAccessDto) {
    assertCanWrite(user);
    return this.access.grant(user, dto);
  }

  @Post(':id/revoke')
  @Roles(...LR_MANAGE_ROLES)
  @ApiOperation({ summary: 'Revogar acesso a um caso' })
  revoke(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RevokeCaseAccessDto,
  ) {
    assertCanWrite(user);
    return this.access.revoke(user, id, dto.reason);
  }
}
