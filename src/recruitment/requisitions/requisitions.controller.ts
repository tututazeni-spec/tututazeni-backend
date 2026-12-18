// src/recruitment/requisitions/requisitions.controller.ts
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { RECRUITMENT_MANAGER_ROLES, RECRUITMENT_READ_ROLES } from '../recruitment.constants';
import { RequisitionsService } from './requisitions.service';
import {
  CancelRequisitionDto,
  CreateRequisitionDto,
  DecideRequisitionDto,
  RequisitionQueryDto,
  UpdateRequisitionDto,
} from './requisitions.dto';

@ApiTags('Recruitment — Requisições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/requisitions')
export class RequisitionsController {
  constructor(private readonly requisitions: RequisitionsService) {}

  @Get('stats')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({
    summary: 'KPIs das requisições (abertas, pendentes, aprovadas no mês, tempo médio)',
  })
  stats(@CurrentUser() user: CurrentUserData) {
    return this.requisitions.stats(user);
  }

  @Get()
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Listar requisições (paginado, com filtros)' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: RequisitionQueryDto) {
    return this.requisitions.list(user, query);
  }

  @Get(':id')
  @Roles(...RECRUITMENT_READ_ROLES)
  @ApiOperation({ summary: 'Detalhe da requisição com cadeia de aprovação' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.requisitions.findOne(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Criar requisição (rascunho)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateRequisitionDto) {
    return this.requisitions.create(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Editar requisição em rascunho ou devolvida' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateRequisitionDto,
  ) {
    return this.requisitions.update(user, id, dto);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Submeter à cadeia de aprovação' })
  submit(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.requisitions.submit(user, id);
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar o passo corrente' })
  approve(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideRequisitionDto,
  ) {
    return this.requisitions.approve(user, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Rejeitar (motivo obrigatório)' })
  reject(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideRequisitionDto,
  ) {
    return this.requisitions.reject(user, id, dto);
  }

  @Post(':id/return')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Devolver para ajustes (comentário obrigatório)' })
  returnForChanges(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideRequisitionDto,
  ) {
    return this.requisitions.returnForChanges(user, id, dto);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_MANAGER_ROLES)
  @ApiOperation({ summary: 'Cancelar requisição' })
  cancel(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CancelRequisitionDto,
  ) {
    return this.requisitions.cancel(user, id, dto);
  }
}
