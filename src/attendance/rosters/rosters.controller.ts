// src/attendance/rosters/rosters.controller.ts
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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { TA_BASE, TA_MANAGER_ROLES, TA_READ_ROLES, TA_SELF_ROLES } from '../core/ta.constants';
import { RostersService } from './rosters.service';
import {
  AvailabilityQueryDto,
  CoverageRuleDto,
  CreateSlotsDto,
  PublishRosterDto,
  RosterDto,
  RosterQueryDto,
  SetAvailabilityDto,
  SuggestDto,
  UpdateSlotDto,
} from './rosters.dto';

@ApiTags('Time & Attendance — Escalas')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/rosters`)
export class RostersController {
  constructor(private readonly rosters: RostersService) {}

  // Rotas fixas antes das parametrizadas (`:id`).

  @Get('rules')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Regras de cobertura (mínimo/máximo por posto, dia e faixa horária)' })
  rules(@Query('departmentId') departmentId?: string) {
    return this.rosters.listRules(departmentId ? Number(departmentId) : undefined);
  }

  @Post('rules')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Criar regra de cobertura' })
  createRule(@CurrentUser() user: CurrentUserData, @Body() dto: CoverageRuleDto) {
    return this.rosters.saveRule(user, dto);
  }

  @Put('rules/:id')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Actualizar regra de cobertura' })
  updateRule(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CoverageRuleDto,
  ) {
    return this.rosters.saveRule(user, dto, id);
  }

  @Delete('rules/:id')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Desactivar regra de cobertura' })
  deactivateRule(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.deactivateRule(user, id);
  }

  @Get('availability')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Disponibilidade e preferências do colaborador' })
  availability(@CurrentUser() user: CurrentUserData, @Query() q: AvailabilityQueryDto) {
    return this.rosters.getAvailability(user, q);
  }

  @Put('availability')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Registar a minha disponibilidade/indisponibilidade/preferência' })
  setAvailability(@CurrentUser() user: CurrentUserData, @Body() dto: SetAvailabilityDto) {
    return this.rosters.setAvailability(user, dto);
  }

  @Get('open-slots')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Vagas de turno em aberto a que me posso candidatar' })
  openSlots(@CurrentUser() user: CurrentUserData) {
    return this.rosters.openSlots(user);
  }

  @Post('slots/:slotId/claim')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Aceitar uma vaga de turno (se elegível)' })
  claim(@CurrentUser() user: CurrentUserData, @Param('slotId') slotId: string) {
    return this.rosters.claim(user, slotId);
  }

  @Get('slots/:slotId/substitutes')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Substitutos disponíveis para uma lacuna' })
  substitutes(@CurrentUser() user: CurrentUserData, @Param('slotId') slotId: string) {
    return this.rosters.substitutes(user, slotId);
  }

  @Patch('slots/:slotId')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Atribuir/libertar/alterar um posto-turno (arrastar e largar)' })
  updateSlot(
    @CurrentUser() user: CurrentUserData,
    @Param('slotId') slotId: string,
    @Body() dto: UpdateSlotDto,
  ) {
    return this.rosters.updateSlot(user, slotId, dto);
  }

  @Delete('slots/:slotId')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Remover um posto-turno' })
  removeSlot(@CurrentUser() user: CurrentUserData, @Param('slotId') slotId: string) {
    return this.rosters.removeSlot(user, slotId);
  }

  @Get()
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Escalas (rascunho, publicadas)' })
  list(@CurrentUser() user: CurrentUserData, @Query() q: RosterQueryDto) {
    return this.rosters.list(user, q);
  }

  @Post()
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Criar escala (rascunho) para um período' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: RosterDto) {
    return this.rosters.create(user, dto);
  }

  @Get(':id')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Escala com postos, indicadores de cobertura e violações' })
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.get(user, id);
  }

  @Delete(':id')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Arquivar escala' })
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.archive(user, id);
  }

  @Post(':id/slots')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Acrescentar postos-turno à escala' })
  addSlots(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CreateSlotsDto,
  ) {
    return this.rosters.addSlots(user, id, dto);
  }

  @Get(':id/coverage')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Cobertura em tempo real: verde / amarelo / vermelho' })
  coverage(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.coverage(user, id);
  }

  @Get(':id/kpis')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({
    summary: 'KPIs: taxa de cobertura, descobertos, horas extra por falta de cobertura, equidade',
  })
  kpis(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.kpis(user, id);
  }

  @Post(':id/suggest')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({
    summary: 'Sugestão automática (cobertura, descanso, ausências, preferências, equidade)',
  })
  suggest(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: SuggestDto) {
    return this.rosters.suggest(user, id, dto);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Publicar a escala (cria os turnos e notifica)' })
  publish(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: PublishRosterDto,
  ) {
    return this.rosters.publish(user, id, dto);
  }

  @Post(':id/revise')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Reabrir uma escala publicada como nova versão em rascunho' })
  revise(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.revise(user, id);
  }

  @Get(':id/versions')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Histórico de versões publicadas' })
  versions(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.rosters.versions(user, id);
  }
}
