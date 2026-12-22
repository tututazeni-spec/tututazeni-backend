// src/health-safety/safety-training/hs-training.controller.ts
// Rotas fixas ANTES de `:id`.
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { safeDownloadHeaders } from '../../common/files/safe-download';
import { HsTrainingService } from './hs-training.service';
import {
  CreateExternalTrainingDto,
  CreateRequirementDto,
  EnrollRequirementDto,
  MatrixQueryDto,
  UpdateRequirementDto,
} from './hs-training.dto';

@ApiTags('Saúde e Segurança — Formação')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/training')
export class HsTrainingController {
  constructor(private readonly svc: HsTrainingService) {}

  @Get('requirements')
  listRequirements(@Query('includeInactive') includeInactive?: string) {
    return this.svc.listRequirements(includeInactive === 'true');
  }

  @Post('requirements')
  createRequirement(@CurrentUser() user: CurrentUserData, @Body() dto: CreateRequirementDto) {
    return this.svc.createRequirement(user, dto);
  }

  @Patch('requirements/:id')
  updateRequirement(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateRequirementDto,
  ) {
    return this.svc.updateRequirement(user, id, dto);
  }

  @Get('matrix')
  @ApiOperation({ summary: 'Estado de conformidade por colaborador e requisito' })
  matrix(@CurrentUser() user: CurrentUserData, @Query() q: MatrixQueryDto) {
    return this.svc.matrix(user, q);
  }

  @Get('mine')
  mine(@CurrentUser() user: CurrentUserData) {
    return this.svc.mine(user);
  }

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('expirations')
  expirations(@CurrentUser() user: CurrentUserData) {
    return this.svc.expirations(user);
  }

  @Post('enroll')
  @ApiOperation({ summary: 'Inscrever nos cursos existentes quem precisa da formação' })
  enroll(@CurrentUser() user: CurrentUserData, @Body() dto: EnrollRequirementDto) {
    return this.svc.enrollNeeded(user, dto);
  }

  @Get('check/:userId')
  @ApiOperation({ summary: 'Pode ocupar postos de risco? (alerta ou bloqueio configurável)' })
  check(@CurrentUser() user: CurrentUserData, @Param('userId', ParseIntPipe) userId: number) {
    return this.svc.checkAssignment(user, userId);
  }

  @Get('external')
  listExternal(@CurrentUser() user: CurrentUserData, @Query('userId') userId?: string) {
    const n = Number(userId);
    return this.svc.listExternal(user, Number.isInteger(n) && n > 0 ? n : undefined);
  }

  @Get('external/:id/file')
  async externalFile(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const f = await this.svc.downloadExternalFile(user, id);
    res.set(safeDownloadHeaders({ filename: f.meta.fileName, mime: f.meta.mimeType }));
    return new StreamableFile(f.bytes);
  }

  @Post('external')
  addExternal(@CurrentUser() user: CurrentUserData, @Body() dto: CreateExternalTrainingDto) {
    return this.svc.addExternal(user, dto);
  }

  @Delete('external/:id')
  removeExternal(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.removeExternal(user, id);
  }
}
