// src/health-safety/risk-management/hs-risks.controller.ts
// Rotas fixas (kpis, heatmap, import, hazards, measures) declaradas ANTES de `:id` (route shadowing).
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
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { HsRisksService } from './hs-risks.service';
import {
  CreateRiskAssessmentDto,
  HazardInputDto,
  ImportHazardDto,
  ListRisksQueryDto,
  MeasureInputDto,
  ReviseRiskDto,
  UpdateHazardDto,
  UpdateMeasureDto,
  UpdateRiskAssessmentDto,
} from './hs-risks.dto';

@ApiTags('Saúde e Segurança — Riscos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/risks')
export class HsRisksController {
  constructor(private readonly svc: HsRisksService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('heatmap')
  @ApiOperation({ summary: 'Mapa de riscos por departamento/local' })
  heatmap(@CurrentUser() user: CurrentUserData) {
    return this.svc.heatmap(user);
  }

  @Post('import')
  @ApiOperation({ summary: 'Importar achado de inspeção ou ocorrência como perigo' })
  importHazard(@CurrentUser() user: CurrentUserData, @Body() dto: ImportHazardDto) {
    return this.svc.importHazard(user, dto);
  }

  @Patch('hazards/:hazardId')
  updateHazard(
    @CurrentUser() user: CurrentUserData,
    @Param('hazardId') hazardId: string,
    @Body() dto: UpdateHazardDto,
  ) {
    return this.svc.updateHazard(user, hazardId, dto);
  }

  @Delete('hazards/:hazardId')
  removeHazard(@CurrentUser() user: CurrentUserData, @Param('hazardId') hazardId: string) {
    return this.svc.removeHazard(user, hazardId);
  }

  @Post('hazards/:hazardId/measures')
  addMeasure(
    @CurrentUser() user: CurrentUserData,
    @Param('hazardId') hazardId: string,
    @Body() dto: MeasureInputDto,
  ) {
    return this.svc.addMeasure(user, hazardId, dto);
  }

  @Patch('measures/:id')
  updateMeasure(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateMeasureDto,
  ) {
    return this.svc.updateMeasure(user, id, dto);
  }

  @Get()
  list(@CurrentUser() user: CurrentUserData, @Query() q: ListRisksQueryDto) {
    return this.svc.list(user, q);
  }

  @Post()
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateRiskAssessmentDto) {
    return this.svc.create(user, dto);
  }

  @Get(':id')
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.findOne(user, id);
  }

  @Get(':id/revisions/:version')
  revision(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Param('version', ParseIntPipe) version: number,
  ) {
    return this.svc.revision(user, id, version);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateRiskAssessmentDto,
  ) {
    return this.svc.update(user, id, dto);
  }

  @Post(':id/revise')
  revise(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: ReviseRiskDto,
  ) {
    return this.svc.revise(user, id, dto.nextReviewAt);
  }

  @Post(':id/hazards')
  addHazard(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: HazardInputDto,
  ) {
    return this.svc.addHazard(user, id, dto);
  }
}
