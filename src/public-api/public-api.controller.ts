import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators';
import { ApiKeyGuard, ApiKeyRequest, RequireApiScope } from './api-key.guard';
import { BiQueryDto, LmsResultsDto, XapiStatementsDto } from '../integrations/int.dto';
import { IntBiService } from '../integrations/bi/int-bi.service';
import { IntLmsService } from '../integrations/lms/int-lms.service';
import { PublicApiService } from './public-api.service';
import { PublicEnrollDto, PublicListDto } from './public-api.dto';

// API pública para integrações externas. Só expõe o que está aqui, com dados mínimos; nada
// do resto da plataforma é acessível por chave. @Public() só desliga a sessão JWT — a
// autenticação é feita pelo ApiKeyGuard.
@ApiTags('Public API')
@ApiSecurity('api-key')
@Public()
@UseGuards(ApiKeyGuard)
@Controller('public-api')
export class PublicApiController {
  constructor(
    private readonly svc: PublicApiService,
    private readonly bi: IntBiService,
    private readonly lms: IntLmsService,
  ) {}

  @Get('me')
  @RequireApiScope('read')
  @ApiOperation({
    summary: 'Identifica a chave usada: nome, scopes, limite por minuto e expiração',
  })
  me(@Req() req: ApiKeyRequest) {
    const k = req.apiKey!;
    return {
      name: k.name,
      scopes: k.scopes,
      rateLimitPerMinute: k.rateLimit ?? 1000,
      expiresAt: k.expiresAt ?? null,
    };
  }

  @Get('employees')
  @RequireApiScope('read')
  @ApiOperation({ summary: 'Colaboradores activos (dados mínimos)' })
  employees(@Query() q: PublicListDto) {
    return this.svc.employees(q.page, q.limit);
  }

  @Get('courses')
  @RequireApiScope('read')
  @ApiOperation({ summary: 'Cursos publicados' })
  courses(@Query() q: PublicListDto) {
    return this.svc.courses(q.page, q.limit);
  }

  @Get('courses/:id/enrollments')
  @RequireApiScope('read')
  @ApiOperation({ summary: 'Inscrições de um curso e o respectivo estado' })
  enrollments(@Param('id', ParseIntPipe) id: number, @Query() q: PublicListDto) {
    return this.svc.courseEnrollments(id, q.page, q.limit);
  }

  @Post('enrollments')
  @RequireApiScope('write')
  @ApiOperation({ summary: 'Inscrever um colaborador num curso publicado' })
  enroll(@Body() dto: PublicEnrollDto) {
    return this.svc.enroll(dto);
  }

  // ─── Módulo 19 — BI e LMS externo (chave de API) ──────────────────────────
  @Get('bi/datasets')
  @RequireApiScope('read')
  @ApiOperation({ summary: 'Catálogo de datasets de BI (agregados)' })
  biCatalog() {
    return this.bi.catalog(false);
  }

  @Get('bi/:dataset')
  @RequireApiScope('read')
  @ApiOperation({ summary: 'Ler um dataset de BI em JSON (ou CSV com ?format=csv)' })
  async biRead(
    @Param('dataset') dataset: string,
    @Query() q: BiQueryDto,
    @Req() req: ApiKeyRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const k = req.apiKey!;
    const out = await this.bi.read(dataset, q, k.createdById, false, 'API_KEY', k.id);
    if (out.kind === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      return new StreamableFile(Buffer.from(out.content, 'utf8'));
    }
    return out;
  }

  @Post('lms/results')
  @RequireApiScope('write')
  @ApiOperation({ summary: 'Receber conclusões/notas de um LMS externo' })
  lmsResults(@Body() dto: LmsResultsDto, @Req() req: ApiKeyRequest) {
    return this.lms.ingest(req.apiKey!.createdById, dto, 'WEBHOOK');
  }

  @Post('lms/xapi')
  @RequireApiScope('write')
  @ApiOperation({ summary: 'Receber declarações xAPI de um LMS externo' })
  lmsXapi(@Body() dto: XapiStatementsDto, @Req() req: ApiKeyRequest) {
    return this.lms.ingestXapi(req.apiKey!.createdById, dto);
  }
}
