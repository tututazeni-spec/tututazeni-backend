// src/recruitment/offers/offers.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { RECRUITMENT_ADMIN_ROLES, RECRUITMENT_MANAGER_ROLES } from '../recruitment.constants';
import { OffersService } from './offers.service';
import {
  CreateOfferDto,
  DecideOfferDto,
  NegotiateDto,
  OfferQueryDto,
  UpdateOfferDto,
} from './offers.dto';

const READ = [...RECRUITMENT_ADMIN_ROLES, Role.DIRECTOR, Role.AUDITOR];

@ApiTags('Recruitment — Propostas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/offers')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get()
  @Roles(...READ)
  @ApiOperation({ summary: 'Listar propostas' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: OfferQueryDto) {
    return this.offers.list(user, query);
  }

  @Get(':id')
  @Roles(...READ)
  @ApiOperation({ summary: 'Detalhe da proposta (aprovações e negociação)' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.offers.findOne(user, id);
  }

  @Get(':id/pdf')
  @Roles(...READ)
  @ApiOperation({ summary: 'Carta de proposta em PDF' })
  async pdf(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Res() res: Response) {
    const buf = await this.offers.letterPdf(user, id);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="proposta-${id}.pdf"`,
      'Content-Length': String(buf.length),
    });
    res.end(buf);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar proposta (rascunho; valida o teto salarial da requisição)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateOfferDto) {
    return this.offers.create(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Editar proposta em rascunho ou em negociação' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateOfferDto,
  ) {
    return this.offers.update(user, id, dto);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Submeter à aprovação interna' })
  submit(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.offers.submit(user, id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar o passo corrente' })
  approve(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideOfferDto,
  ) {
    return this.offers.decide(user, id, 'APPROVED', dto.comment);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Rejeitar (cancela a proposta; motivo obrigatório)' })
  reject(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideOfferDto,
  ) {
    return this.offers.decide(user, id, 'REJECTED', dto.comment);
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Devolver ao rascunho (comentário obrigatório)' })
  returnToDraft(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideOfferDto,
  ) {
    return this.offers.decide(user, id, 'RETURNED', dto.comment);
  }

  @Post(':id/send')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Enviar ao candidato (link pessoal por e-mail)' })
  send(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.offers.send(user, id);
  }

  @Post(':id/negotiate')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar contraproposta da empresa' })
  negotiate(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: NegotiateDto,
  ) {
    return this.offers.negotiate(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Cancelar proposta' })
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.offers.cancel(user, id);
  }

  @Post(':id/hire')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Repetir a conversão em colaborador + onboarding (proposta aceite)' })
  hire(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.offers.hire(user, id);
  }
}
