// src/workforce-planning/reports/wfp-report.controller.ts
import { Body, Controller, Get, Post, Query, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { WFP_READ_ROLES } from '../wfp.constants';
import { AiSummaryDto, ExportQueryDto } from '../wfp.dto';
import { WfpReportService } from './wfp-report.service';

@ApiTags('Planeamento da Força de Trabalho — Exportação e resumos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning')
export class WfpReportController {
  constructor(private readonly svc: WfpReportService) {}

  @Get('export')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({
    summary: 'Exportar relatório em PDF ou Excel (respeita o perfil de quem exporta)',
  })
  async export(
    @CurrentUser() user: CurrentUserData,
    @Query() q: ExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.exportFile(user, q.kind, q.id, q.format, q.ai === 'true');
    res.set({
      'Content-Type': f.mime,
      'Content-Disposition': `attachment; filename="${f.filename}"`,
    });
    return new StreamableFile(f.buffer);
  }

  @Post('ai/summary')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Resumo com IA de um relatório agregado (desativável por tenant)' })
  summary(@CurrentUser() user: CurrentUserData, @Body() dto: AiSummaryDto) {
    return this.svc.summarize(user, dto.kind, dto.id);
  }
}
