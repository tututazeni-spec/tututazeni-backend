// src/attendance/shifts/shifts.controller.ts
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
import {
  TA_ADMIN_ROLES,
  TA_BASE,
  TA_MANAGER_ROLES,
  TA_READ_ROLES,
  TA_SELF_ROLES,
} from '../core/ta.constants';
import { ShiftsService } from './shifts.service';
import {
  AssignShiftDto,
  BulkAssignShiftDto,
  CreateSwapDto,
  DecideSwapDto,
  GenerateRotationDto,
  GridQueryDto,
  MyShiftsQueryDto,
  PeerResponseDto,
  PublishShiftsDto,
  RotationDto,
  RotationMemberDto,
  ShiftTemplateDto,
  SwapQueryDto,
} from './shifts.dto';

@ApiTags('Time & Attendance — Turnos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/shifts`)
export class ShiftsController {
  constructor(private readonly shifts: ShiftsService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('my')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Os meus turnos (publicados)' })
  my(@CurrentUser() user: CurrentUserData, @Query() q: MyShiftsQueryDto) {
    return this.shifts.myShifts(user, q);
  }

  @Get('grid')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Grelha semanal/mensal por equipa, com violações das regras' })
  grid(@CurrentUser() user: CurrentUserData, @Query() q: GridQueryDto) {
    return this.shifts.grid(user, q);
  }

  @Post('publish')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Publicar a escala e notificar os colaboradores' })
  publish(@CurrentUser() user: CurrentUserData, @Body() dto: PublishShiftsDto) {
    return this.shifts.publish(user, dto);
  }

  @Get('templates')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Modelos de turno' })
  templates() {
    return this.shifts.listTemplates();
  }

  @Post('templates')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar modelo de turno (suporta turnos que atravessam a meia-noite)' })
  createTemplate(@CurrentUser() user: CurrentUserData, @Body() dto: ShiftTemplateDto) {
    return this.shifts.createTemplate(user, dto);
  }

  @Patch('templates/:id')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar/desactivar modelo de turno' })
  updateTemplate(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: Partial<ShiftTemplateDto>,
  ) {
    return this.shifts.updateTemplate(user, id, dto);
  }

  @Get('rotations')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Rotações de turnos e respectivos colaboradores' })
  rotations() {
    return this.shifts.listRotations();
  }

  @Post('rotations')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar rotação (ciclo de N dias com turnos e folgas)' })
  createRotation(@CurrentUser() user: CurrentUserData, @Body() dto: RotationDto) {
    return this.shifts.createRotation(user, dto);
  }

  @Put('rotations/:id')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Actualizar rotação' })
  updateRotation(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: Partial<RotationDto>,
  ) {
    return this.shifts.updateRotation(user, id, dto);
  }

  @Post('rotations/:id/members')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Pôr um colaborador numa rotação (data de início e posição no ciclo)' })
  addMember(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RotationMemberDto,
  ) {
    return this.shifts.addMember(user, id, dto);
  }

  @Delete('rotations/members/:memberId')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Retirar um colaborador da rotação' })
  removeMember(@CurrentUser() user: CurrentUserData, @Param('memberId') memberId: string) {
    return this.shifts.removeMember(user, memberId);
  }

  @Post('rotations/:id/generate')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Gerar automaticamente os turnos (rascunho) de um intervalo de datas' })
  generate(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: GenerateRotationDto,
  ) {
    return this.shifts.generate(user, id, dto);
  }

  @Post('assignments')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({
    summary: 'Atribuir/alterar o turno de um colaborador num dia (devolve avisos de regras)',
  })
  assign(@CurrentUser() user: CurrentUserData, @Body() dto: AssignShiftDto) {
    return this.shifts.assign(user, dto);
  }

  @Post('assignments/bulk')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Atribuir vários turnos de uma vez' })
  bulkAssign(@CurrentUser() user: CurrentUserData, @Body() dto: BulkAssignShiftDto) {
    return this.shifts.bulkAssign(user, dto);
  }

  @Delete('assignments/:id')
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Cancelar um turno' })
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.shifts.cancel(user, id);
  }

  @Get('swaps')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Trocas de turno (as minhas, as propostas a mim e as da equipa)' })
  swaps(@CurrentUser() user: CurrentUserData, @Query() q: SwapQueryDto) {
    return this.shifts.listSwaps(user, q);
  }

  @Post('swaps')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Propor troca de turno a um colega' })
  createSwap(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSwapDto) {
    return this.shifts.createSwap(user, dto);
  }

  @Post('swaps/:id/peer')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'O colega aceita ou recusa a troca' })
  peer(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: PeerResponseDto,
  ) {
    return this.shifts.peerRespond(user, id, dto);
  }

  @Post('swaps/:id/decide')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'O gestor aprova ou rejeita a troca (valida o descanso mínimo)' })
  decide(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideSwapDto,
  ) {
    return this.shifts.decideSwap(user, id, dto);
  }

  @Post('swaps/:id/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Cancelar a minha proposta de troca' })
  cancelSwap(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.shifts.cancelSwap(user, id);
  }
}
