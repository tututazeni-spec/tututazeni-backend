// src/ai-hr/document-processing/document-processing.controller.ts
import { Body, Controller, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_ADMIN_ROLES, AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  ConfirmExtractionDto,
  ExtractBatchDto,
  ExtractDocumentDto,
  ListExtractionsQueryDto,
  RejectExtractionDto,
} from './document-processing.dto';
import { DocumentProcessingService } from './document-processing.service';

@ApiTags('IA aplicada ao RH — 16.9 AI Document Processing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/documents')
export class DocumentProcessingController {
  constructor(private readonly documents: DocumentProcessingService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado, aviso, tipos suportados e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.documents.overview(user);
  }

  @Post('extractions')
  @ApiOperation({ summary: 'Classificar e extrair campos de um ficheiro já carregado' })
  extract(@CurrentUser() user: CurrentUserData, @Body() dto: ExtractDocumentDto) {
    return this.documents.extract(user, dto);
  }

  @Post('batch')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Processar vários ficheiros (RH); relatório de erros por ficheiro' })
  batch(@CurrentUser() user: CurrentUserData, @Body() dto: ExtractBatchDto) {
    return this.documents.extractBatch(user, dto);
  }

  @Get('extractions')
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListExtractionsQueryDto) {
    return this.documents.list(user, q);
  }

  @Get('extractions/:id')
  detail(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.documents.detail(user, id);
  }

  @Get('extractions/:id/file')
  @ApiOperation({ summary: 'Original, para a revisão lado a lado' })
  file(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.documents.file(user, id);
  }

  @Post('extractions/:id/confirm')
  @ApiOperation({ summary: 'Confirmar (com correcções) — só grava na própria extracção' })
  confirm(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ConfirmExtractionDto,
  ) {
    return this.documents.confirm(user, id, dto);
  }

  @Post('extractions/:id/reject')
  reject(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RejectExtractionDto,
  ) {
    return this.documents.reject(user, id, dto);
  }

  @Post('fields/:fieldId/reveal')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Ver um campo mascarado em claro (ADMIN/RH; fica em auditoria)' })
  reveal(@CurrentUser() user: CurrentUserData, @Param('fieldId') fieldId: string) {
    return this.documents.reveal(user, fieldId);
  }
}
