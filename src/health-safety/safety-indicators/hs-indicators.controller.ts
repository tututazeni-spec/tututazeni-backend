// src/health-safety/safety-indicators/hs-indicators.controller.ts
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { HsIndicatorsService } from './hs-indicators.service';

export class IndicatorsQueryDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}/)
  from?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}/)
  to?: string;

  @IsOptional()
  @IsInt()
  @Type(() => Number)
  departmentId?: number;

  @IsOptional()
  @IsString()
  location?: string;
}

export class CloseMonthDto {
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Período inválido (AAAA-MM).' })
  period!: string;
}

export class YearQueryDto {
  @IsInt()
  @Min(2000)
  @Max(2100)
  @Type(() => Number)
  year!: number;
}

/** Período por omissão: ano corrente até hoje. */
function range(q: { from?: string; to?: string }): { from: Date; to: Date } {
  const now = new Date();
  const from = q.from ? new Date(q.from) : new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  // «até» só com data (AAAA-MM-DD) inclui o dia inteiro, senão as ocorrências de hoje ficavam de fora.
  const to = q.to
    ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(q.to) ? `${q.to}T23:59:59.999Z` : q.to)
    : now;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    throw new BadRequestException('Período inválido.');
  }
  return { from, to };
}

@ApiTags('Saúde e Segurança — Indicadores')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/indicators')
export class HsIndicatorsController {
  constructor(private readonly svc: HsIndicatorsService) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Painel de indicadores reativos e preventivos com semáforo' })
  dashboard(@CurrentUser() user: CurrentUserData, @Query() q: IndicatorsQueryDto) {
    const { from, to } = range(q);
    return this.svc.dashboard(user, from, to, {
      departmentId: q.departmentId,
      location: q.location,
    });
  }

  @Get('trend')
  trend(@CurrentUser() user: CurrentUserData, @Query('months') months?: string) {
    const n = Number(months);
    return this.svc.trend(user, Number.isInteger(n) && n >= 3 && n <= 36 ? n : 12);
  }

  @Get('breakdown')
  breakdown(@CurrentUser() user: CurrentUserData, @Query() q: IndicatorsQueryDto) {
    const { from, to } = range(q);
    return this.svc.breakdown(user, from, to);
  }

  @Get('pyramid')
  pyramid(@CurrentUser() user: CurrentUserData, @Query() q: IndicatorsQueryDto) {
    const { from, to } = range(q);
    return this.svc.pyramid(user, from, to);
  }

  @Get('snapshots')
  snapshots(@CurrentUser() user: CurrentUserData) {
    return this.svc.snapshots(user);
  }

  @Post('snapshots')
  @ApiOperation({ summary: 'Fecho mensal (guarda os valores do mês)' })
  closeMonth(@CurrentUser() user: CurrentUserData, @Body() dto: CloseMonthDto) {
    return this.svc.closeMonth(user, dto.period);
  }

  @Get('export/csv')
  async csv(
    @CurrentUser() user: CurrentUserData,
    @Query() q: IndicatorsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { from, to } = range(q);
    const csv = await this.svc.exportCsv(user, from, to);
    res.set(safeDownloadHeaders({ filename: 'indicadores-sst.csv', mime: 'text/csv' }));
    return new StreamableFile(Buffer.from(`\uFEFF${csv}`, 'utf8'));
  }

  @Get('export/xlsx')
  async xlsx(
    @CurrentUser() user: CurrentUserData,
    @Query() q: IndicatorsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { from, to } = range(q);
    const buf = await this.svc.exportXlsx(user, from, to);
    res.set(
      safeDownloadHeaders({
        filename: 'indicadores-sst.xlsx',
        mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    return new StreamableFile(buf);
  }

  @Get('report/annual')
  @ApiOperation({ summary: 'Relatório anual de SST (PDF)' })
  async annual(
    @CurrentUser() user: CurrentUserData,
    @Query() q: YearQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const buf = await this.svc.annualReportPdf(user, q.year);
    res.set(
      safeDownloadHeaders({ filename: `relatorio-sst-${q.year}.pdf`, mime: 'application/pdf' }),
    );
    return new StreamableFile(buf);
  }
}
