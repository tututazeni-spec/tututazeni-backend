// src/recruitment/candidates/candidates.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { RECRUITMENT_ADMIN_ROLES, RECRUITMENT_READ_ROLES } from '../recruitment.constants';
import { CandidatesService } from './candidates.service';
import {
  AddConsentDto,
  AddDocumentDto,
  AnonymizeCandidateDto,
  CandidateQueryDto,
  MergeCandidatesDto,
  ParseCvDto,
  RegisterCandidateDto,
  UpdateCandidateDto,
} from './candidates.dto';

@ApiTags('Recruitment — Candidatos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/candidates')
export class CandidatesController {
  constructor(private readonly candidates: CandidatesService) {}

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Listar candidatos (pesquisa por nome, competências, local, origem)' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: CandidateQueryDto) {
    return this.candidates.list(user, query);
  }

  @Get('check-duplicate')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Verificar se já existe candidato com este e-mail ou telefone' })
  checkDuplicate(
    @CurrentUser() user: CurrentUserData,
    @Query('email') email?: string,
    @Query('phone') phone?: string,
  ) {
    return this.candidates.checkDuplicate(user, email, phone);
  }

  @Post('parse-cv')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Ler um CV e sugerir os campos do formulário (revisão obrigatória)' })
  parseCv(@CurrentUser() user: CurrentUserData, @Body() dto: ParseCvDto) {
    return this.candidates.parseCv(user, dto.cv);
  }

  @Get(':id')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Perfil do candidato (regista o acesso a dados pessoais)' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.candidates.findOne(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar candidato manualmente (exige confirmação de consentimento)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: RegisterCandidateDto) {
    return this.candidates.create(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Editar perfil do candidato' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateCandidateDto,
  ) {
    return this.candidates.update(user, id, dto);
  }

  @Get(':id/duplicates')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Possíveis duplicados (documento, telefone, nome + nascimento)' })
  duplicates(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.candidates.duplicates(user, id);
  }

  @Post(':id/merge')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Fundir um perfil duplicado neste (o duplicado fica anonimizado)' })
  merge(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: MergeCandidatesDto,
  ) {
    return this.candidates.merge(user, id, dto.sourceId);
  }

  @Post(':id/anonymize')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Anonimizar/eliminar dados pessoais a pedido do titular' })
  anonymize(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AnonymizeCandidateDto,
  ) {
    return this.candidates.anonymize(user, id, dto);
  }

  @Get(':id/export')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Exportar todos os dados do candidato (portabilidade)' })
  exportData(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.candidates.exportData(user, id);
  }

  @Post(':id/consents')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar (ou renovar) um consentimento' })
  addConsent(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddConsentDto,
  ) {
    return this.candidates.addConsent(user, id, dto);
  }

  @Post(':id/consents/:consentId/revoke')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Revogar um consentimento' })
  revokeConsent(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('consentId') consentId: string,
  ) {
    return this.candidates.revokeConsent(user, id, consentId);
  }

  @Post(':id/documents')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Associar documento ao candidato' })
  addDocument(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddDocumentDto,
  ) {
    return this.candidates.addDocument(user, id, dto);
  }

  @Delete(':id/documents/:documentId')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Remover documento do candidato' })
  removeDocument(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('documentId') documentId: string,
  ) {
    return this.candidates.removeDocument(user, id, documentId);
  }
}
