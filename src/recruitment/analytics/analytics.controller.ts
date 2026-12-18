// src/recruitment/analytics/analytics.controller.ts
import { Controller, Get, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { RECRUITMENT_ADMIN_ROLES } from '../recruitment.constants';
import { AnalyticsService } from './analytics.service';
import { AnalyticsQueryDto } from './analytics.dto';

const READ = [...RECRUITMENT_ADMIN_ROLES, Role.DIRECTOR, Role.AUDITOR];

@ApiTags('Recruitment — Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Get()
  @Roles(...READ)
  @ApiOperation({
    summary:
      'Indicadores agregados de recrutamento (filtros por período, departamento, vaga, recrutador, canal)',
  })
  overview(@CurrentUser() user: CurrentUserData, @Query() q: AnalyticsQueryDto) {
    return this.analytics.overview(user, q);
  }

  @Get('export.csv')
  @Roles(...READ)
  @ApiOperation({ summary: 'Exportar os indicadores em CSV' })
  async csv(
    @CurrentUser() user: CurrentUserData,
    @Query() q: AnalyticsQueryDto,
    @Res() res: Response,
  ) {
    const csv = await this.analytics.csv(user, q);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="recrutamento-indicadores.csv"',
    });
    // BOM para o Excel reconhecer UTF-8.
    res.send(`${String.fromCharCode(0xfeff)}${csv}`);
  }
}
