import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  StreamableFile,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { CurrentUser, Roles, CurrentUserData } from '../../common/decorators';
import { ADMIN_RH_AUDITOR_ROLES, ADMIN_RH_LEADERSHIP_ROLES } from '../../auth/enums/role-groups';
import { ReportsService } from '../reports.service';
import { ReportFilterDto } from '../reports.dto';
import { ReportCatalogService } from './report-catalog.service';

// Porta de entrada; o acesso a cada relatório é verificado no serviço.
const CENTRAL_ROLES = [...new Set([...ADMIN_RH_LEADERSHIP_ROLES, ...ADMIN_RH_AUDITOR_ROLES])];

@ApiTags('Reports — Central')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...CENTRAL_ROLES)
@Controller('reports')
export class ReportCatalogController {
  constructor(
    private readonly catalog: ReportCatalogService,
    private readonly reports: ReportsService,
  ) {}

  @Get('templates')
  @ApiOperation({ summary: 'Modelos da Central de Relatórios visíveis a este perfil' })
  async templates(@CurrentUser() user: CurrentUserData) {
    const builtIn = await this.reports.getTemplates(user);
    return [...builtIn, ...this.catalog.list(user)];
  }

  @Get('catalog/:key')
  @ApiOperation({ summary: 'Executar um relatório do catálogo' })
  run(
    @CurrentUser() user: CurrentUserData,
    @Param('key') key: string,
    @Query() q: ReportFilterDto,
  ) {
    return this.catalog.run(user, key, q);
  }

  @Get('catalog/:key/export/:format')
  @ApiOperation({ summary: 'Exportar um relatório do catálogo (CSV ou XLSX)' })
  async export(
    @CurrentUser() user: CurrentUserData,
    @Param('key') key: string,
    @Param('format') format: string,
    @Query() q: ReportFilterDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (format !== 'csv' && format !== 'xlsx')
      throw new BadRequestException('Formato suportado: csv ou xlsx.');
    const out = await this.catalog.export(user, key, q, format);
    res.set({
      'Content-Type':
        format === 'csv'
          ? 'text/csv; charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${this.catalog.fileName(key)}.${format}"`,
    });
    // BOM para o Excel reconhecer UTF-8.
    return new StreamableFile(typeof out === 'string' ? Buffer.from(`\uFEFF${out}`, 'utf8') : out);
  }
}
