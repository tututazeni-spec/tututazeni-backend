// src/attendance/time-clock/time-clock.controller.ts
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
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
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import {
  TA_ADMIN_ROLES,
  TA_BASE,
  TA_MANAGER_ROLES,
  TA_READ_ROLES,
  TA_SELF_ROLES,
} from '../core/ta.constants';
import { RequestMeta, TimeClockService } from './time-clock.service';
import {
  BulkManualDto,
  CorrectionQueryDto,
  CorrectionRequestDto,
  CreateDeviceDto,
  DayBoardQueryDto,
  DecideDto,
  DevicePunchDto,
  EntriesQueryDto,
  ImportEntriesDto,
  ManualEntryDto,
  PunchDto,
} from './time-clock.dto';

function metaOf(req: Request): RequestMeta {
  return { ip: req.ip, userAgent: req.headers['user-agent'] };
}

@ApiTags('Time & Attendance — Registo de ponto')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller(`${TA_BASE}/clock`)
export class TimeClockController {
  constructor(private readonly clock: TimeClockService) {}

  // Rotas fixas antes das parametrizadas.

  @Get('state')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Estado do ponto do próprio colaborador, acções válidas e marcações do dia',
  })
  state(@CurrentUser() user: CurrentUserData) {
    return this.clock.state(user);
  }

  @Post('punch')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Marcar o próprio ponto (web/telemóvel/QR; suporta marcações offline)' })
  punch(@CurrentUser() user: CurrentUserData, @Body() dto: PunchDto, @Req() req: Request) {
    return this.clock.punch(user, dto, metaOf(req));
  }

  @Get('entries')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Marcações de um colaborador (o próprio ou da equipa) num intervalo' })
  entries(@CurrentUser() user: CurrentUserData, @Query() q: EntriesQueryDto) {
    return this.clock.entries(user, q);
  }

  @Get('board')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({
    summary:
      'Marcações por dia da equipa/empresa + KPIs (filtros: Todos, Em trabalho, Ausentes, Pendências)',
  })
  board(@CurrentUser() user: CurrentUserData, @Query() q: DayBoardQueryDto) {
    return this.clock.board(user, q);
  }

  @Get('board/export')
  @Roles(...TA_READ_ROLES)
  @ApiOperation({ summary: 'Exportar a vista de gestão (CSV)' })
  exportBoard(@CurrentUser() user: CurrentUserData, @Query() q: DayBoardQueryDto) {
    return this.clock.exportBoard(user, q);
  }

  @Post('manual')
  @HttpCode(HttpStatus.CREATED)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Marcação manual por RH/gestor (motivo obrigatório, auditada)' })
  manual(@CurrentUser() user: CurrentUserData, @Body() dto: ManualEntryDto) {
    return this.clock.manual(user, dto);
  }

  @Post('manual/bulk')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Correcção em massa: várias marcações manuais de uma vez' })
  bulk(@CurrentUser() user: CurrentUserData, @Body() dto: BulkManualDto) {
    return this.clock.bulkManual(user, dto);
  }

  @Post('import')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Importar ficheiro de relógio biométrico (CSV)' })
  importCsv(@CurrentUser() user: CurrentUserData, @Body() dto: ImportEntriesDto) {
    return this.clock.importCsv(user, dto);
  }

  @Get('devices')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Terminais/QR do local' })
  devices() {
    return this.clock.listDevices();
  }

  @Post('devices')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Registar terminal (a chave só é mostrada nesta resposta)' })
  createDevice(@CurrentUser() user: CurrentUserData, @Body() dto: CreateDeviceDto) {
    return this.clock.createDevice(user, dto);
  }

  @Post('devices/:id/rotate-key')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Gerar nova chave para o terminal' })
  rotate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.clock.rotateDeviceKey(user, id);
  }

  @Patch('devices/:id/active')
  @Roles(...TA_ADMIN_ROLES)
  @ApiOperation({ summary: 'Activar/desactivar terminal' })
  setActive(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() body: { active: boolean },
  ) {
    return this.clock.setDeviceActive(user, id, !!body.active);
  }

  @Get('corrections')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({
    summary: 'Pedidos de correcção (do próprio, da equipa ou todos, conforme o perfil)',
  })
  corrections(@CurrentUser() user: CurrentUserData, @Query() q: CorrectionQueryDto) {
    return this.clock.listCorrections(user, q);
  }

  @Post('corrections')
  @Roles(...TA_SELF_ROLES)
  @ApiOperation({ summary: 'Pedir correcção de ponto (com justificação)' })
  requestCorrection(@CurrentUser() user: CurrentUserData, @Body() dto: CorrectionRequestDto) {
    return this.clock.requestCorrection(user, dto);
  }

  @Post('corrections/:id/decide')
  @HttpCode(HttpStatus.OK)
  @Roles(...TA_MANAGER_ROLES)
  @ApiOperation({ summary: 'Aprovar/rejeitar correcção (cria nova marcação ligada à original)' })
  decide(@CurrentUser() user: CurrentUserData, @Param('id') id: string, @Body() dto: DecideDto) {
    return this.clock.decideCorrection(user, id, dto);
  }
}

// API para terminais/relógios biométricos: pública no JWT, autenticada pela chave do terminal.
@ApiTags('Time & Attendance — Terminais')
@Controller(`${TA_BASE}/device`)
export class DevicePunchController {
  constructor(private readonly clock: TimeClockService) {}

  @Public()
  @Post('punch')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Marcação enviada por um terminal (cabeçalho x-device-key)' })
  punch(@Headers('x-device-key') key: string | undefined, @Body() dto: DevicePunchDto) {
    return this.clock.devicePunch(key, dto);
  }
}
