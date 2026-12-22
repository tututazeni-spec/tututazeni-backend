// src/labour-relations/disciplinary/lr-disciplinary-documents.controller.ts
// Prefixo próprio (`disciplinary-documents`) para as rotas fixas dos modelos não colidirem com
// `disciplinary/:id` (route shadowing). O acesso a cada processo é verificado no serviço.
import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { LrDocumentKind } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrDisciplinaryDocumentsService } from './lr-disciplinary-documents.service';
import {
  CreateTemplateDto,
  GenerateDocumentDto,
  UpdateTemplateDto,
} from './lr-disciplinary-documents.dto';

@ApiTags('Relações Laborais — Documentos disciplinares')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('labour-relations/disciplinary-documents')
export class LrDisciplinaryDocumentsController {
  constructor(private readonly svc: LrDisciplinaryDocumentsService) {}

  @Get('templates/variables')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Variáveis permitidas por tipo de documento' })
  variables() {
    return this.svc.variables();
  }

  @Get('templates')
  @Roles(...LR_READ_ROLES)
  listTemplates(@Query('kind') kind?: LrDocumentKind) {
    return this.svc.listTemplates(kind);
  }

  @Post('templates')
  @Roles(...LR_MANAGE_ROLES)
  createTemplate(@CurrentUser() user: CurrentUserData, @Body() dto: CreateTemplateDto) {
    return this.svc.createTemplate(user, dto);
  }

  @Patch('templates/:id')
  @Roles(...LR_MANAGE_ROLES)
  updateTemplate(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.svc.updateTemplate(user, id, dto);
  }

  @Get('cases/:caseId')
  @ApiOperation({
    summary: 'Documentos gerados do processo (o colaborador vê só os que lhe são devidos)',
  })
  list(@CurrentUser() user: CurrentUserData, @Param('caseId') caseId: string) {
    return this.svc.list(user, caseId);
  }

  @Post('cases/:caseId')
  @ApiOperation({ summary: 'Gerar PDF (nota de culpa, ata ou decisão) a partir do modelo' })
  generate(
    @CurrentUser() user: CurrentUserData,
    @Param('caseId') caseId: string,
    @Body() dto: GenerateDocumentDto,
  ) {
    return this.svc.generate(user, caseId, dto);
  }

  @Get('cases/:caseId/:documentId/file')
  async file(
    @CurrentUser() user: CurrentUserData,
    @Param('caseId') caseId: string,
    @Param('documentId') documentId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.download(user, caseId, documentId);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }
}
