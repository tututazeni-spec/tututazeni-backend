// src/compliance/policies/policies.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { AnyAuthenticated } from '../../common/decorators/authz.decorators';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { COMPLIANCE_MANAGE_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { PoliciesService } from './policies.service';
import {
  AcceptancesQueryDto,
  CreatePolicyDto,
  CreateVersionDto,
  PolicyQueryDto,
  UpdatePolicyDto,
  UpdateVersionDto,
} from './policies.dto';

@ApiTags('Compliance — Políticas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/policies')
export class PoliciesController {
  constructor(private readonly policies: PoliciesService) {}

  // ─── Colaborador (rotas literais antes de :id) ───────────────────────────

  @Get('me')
  @AnyAuthenticated()
  @ApiOperation({ summary: 'As minhas políticas publicadas e o estado do meu aceite' })
  mine(@CurrentUser() user: CurrentUserData) {
    return this.policies.mine(user.id);
  }

  @Get('me/:id')
  @AnyAuthenticated()
  @ApiOperation({ summary: 'Texto da versão publicada de uma política dirigida a mim' })
  mineOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.mineOne(user, id);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  @AnyAuthenticated()
  @ApiOperation({ summary: 'Aceitar a versão publicada (fica data, IP e versão como prova)' })
  accept(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Req() req: Request) {
    return this.policies.accept(user, id, req.ip, req.headers['user-agent']);
  }

  // ─── Gestão ──────────────────────────────────────────────────────────────

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Listar políticas (com cobertura de aceites)' })
  list(@Query() query: PolicyQueryDto) {
    return this.policies.list(query);
  }

  @Get(':id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe com histórico de versões' })
  findOne(@Param('id') id: string) {
    return this.policies.findOne(id);
  }

  @Get(':id/acceptances')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Quem aceitou e quem falta (versão publicada)' })
  acceptances(@Param('id') id: string, @Query() query: AcceptancesQueryDto) {
    return this.policies.acceptances(id, query);
  }

  @Post()
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar política (rascunho, versão 1)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreatePolicyDto) {
    return this.policies.create(user, dto);
  }

  @Patch(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar dados da política (público-alvo, aceite obrigatório…)' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdatePolicyDto,
  ) {
    return this.policies.update(user, id, dto);
  }

  @Delete(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Eliminar política nunca publicada' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.remove(user, id);
  }

  @Post(':id/versions')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Nova versão em rascunho' })
  createVersion(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateVersionDto,
  ) {
    return this.policies.createVersion(user, id, dto);
  }

  @Patch(':id/versions/:version')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar uma versão em rascunho (publicadas são imutáveis)' })
  updateVersion(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
    @Body() dto: UpdateVersionDto,
  ) {
    return this.policies.updateVersion(user, id, version, dto);
  }

  @Post(':id/versions/:version/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Enviar a versão para revisão' })
  submit(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.policies.submitForReview(user, id, version);
  }

  @Post(':id/versions/:version/return')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Devolver a versão a rascunho' })
  returnToDraft(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.policies.returnToDraft(user, id, version);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Publicar a versão em revisão (exige novo aceite)' })
  publish(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.publish(user, id);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Arquivar política' })
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.archive(user, id);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Restaurar política arquivada' })
  restore(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.restore(user, id);
  }

  @Post(':id/remind')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Lembrar quem ainda não aceitou' })
  remind(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.policies.remind(user, id);
  }
}
