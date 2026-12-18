// src/recruitment/settings/recruitment-settings.controller.ts
import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { RECRUITMENT_ADMIN_ROLES, RECRUITMENT_READ_ROLES } from '../recruitment.constants';
import {
  RecruitmentSettingsService,
  RecruitmentSettingsView,
} from './recruitment-settings.service';
import { UpdateRecruitmentSettingsDto } from './recruitment-settings.dto';

@ApiTags('Recruitment')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/settings')
export class RecruitmentSettingsController {
  constructor(private readonly settings: RecruitmentSettingsService) {}

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({
    summary: 'Definições do módulo de recrutamento (portal, SLA, retenção, cadeias de aprovação)',
  })
  get(): Promise<RecruitmentSettingsView> {
    return this.settings.get();
  }

  @Put()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar as definições do módulo de recrutamento (ADMIN/RH)' })
  update(
    @Body() dto: UpdateRecruitmentSettingsDto,
    @CurrentUser() user: CurrentUserData,
  ): Promise<RecruitmentSettingsView> {
    return this.settings.update(user.id, dto);
  }
}
