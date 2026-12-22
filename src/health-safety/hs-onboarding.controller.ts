// src/health-safety/hs-onboarding.controller.ts
// Checklist de SST para o plano de integração (Onboarding): só leitura, sem duplicar dados.
import { Controller, Get, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CurrentUserData } from '../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../auth/enums/role.enum';
import { HsOnboardingService } from './hs-onboarding.service';

@ApiTags('Saúde e Segurança — Integração')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/onboarding')
export class HsOnboardingController {
  constructor(private readonly svc: HsOnboardingService) {}

  @Get(':userId')
  @ApiOperation({
    summary: 'O que a SST exige a um colaborador novo (exame, EPI, políticas, formação)',
  })
  checklist(@CurrentUser() user: CurrentUserData, @Param('userId', ParseIntPipe) userId: number) {
    return this.svc.checklist(user, userId);
  }
}
