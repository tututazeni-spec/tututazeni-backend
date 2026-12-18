// src/compliance/obligations/obligations.controller.ts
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
import { COMPLIANCE_MANAGE_ROLES, COMPLIANCE_READ_ROLES } from '../compliance.constants';
import { ObligationsService } from './obligations.service';
import {
  AddEvidenceDto,
  ChangeObligationStatusDto,
  CreateObligationDto,
  ObligationQueryDto,
  UpdateObligationDto,
} from './obligations.dto';

@ApiTags('Compliance — Obrigações')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('compliance/obligations')
export class ObligationsController {
  constructor(private readonly obligations: ObligationsService) {}

  @Get('stats')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'KPIs das obrigações (pendentes, atrasadas, a vencer em 30 dias)' })
  stats() {
    return this.obligations.stats();
  }

  @Get()
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Listar obrigações (paginado, com filtros e intervalo de prazo)' })
  list(@Query() query: ObligationQueryDto) {
    return this.obligations.list(query);
  }

  @Get(':id')
  @Roles(...COMPLIANCE_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe da obrigação com evidências' })
  findOne(@Param('id') id: string) {
    return this.obligations.findOne(id);
  }

  @Post()
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Criar obrigação' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateObligationDto) {
    return this.obligations.create(user, dto);
  }

  @Patch(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Editar obrigação' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateObligationDto,
  ) {
    return this.obligations.update(user, id, dto);
  }

  @Post(':id/status')
  @HttpCode(HttpStatus.OK)
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Mudar o estado (cumprida exige evidência, se configurado)' })
  changeStatus(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ChangeObligationStatusDto,
  ) {
    return this.obligations.changeStatus(user, id, dto);
  }

  @Delete(':id')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Eliminar obrigação (fica no audit trail)' })
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.obligations.remove(user, id);
  }

  @Post(':id/evidences')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Juntar evidência (ligação, ficheiro ou nota)' })
  addEvidence(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AddEvidenceDto,
  ) {
    return this.obligations.addEvidence(user, id, dto);
  }

  @Delete(':id/evidences/:evidenceId')
  @Roles(...COMPLIANCE_MANAGE_ROLES)
  @ApiOperation({ summary: 'Remover evidência' })
  removeEvidence(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('evidenceId') evidenceId: string,
  ) {
    return this.obligations.removeEvidence(user, id, evidenceId);
  }
}
