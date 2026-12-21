// src/health-safety/hs-me.controller.ts
// Resumo pessoal de SST, leve e pensado para telemóvel (app móvel e web móvel).
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { CurrentUserData } from '../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../auth/enums/role.enum';
import { HsMeService } from './hs-me.service';

@ApiTags('Saúde e Segurança — O meu resumo')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/me')
export class HsMeController {
  constructor(private readonly svc: HsMeService) {}

  @Get('summary')
  @ApiOperation({ summary: 'A minha aptidão, exames, EPI, formação, políticas e ocorrências' })
  summary(@CurrentUser() user: CurrentUserData) {
    return this.svc.summary(user);
  }
}
