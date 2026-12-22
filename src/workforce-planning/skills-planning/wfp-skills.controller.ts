// src/workforce-planning/skills-planning/wfp-skills.controller.ts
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
import { WfpAccessService } from '../wfp-access.service';
import { WFP_PROPOSE_ROLES, WFP_READ_ROLES } from '../wfp.constants';
import { CreateSkillRequirementDto, SkillQueryDto, UpdateSkillRequirementDto } from '../wfp.dto';
import { WfpSkillsService } from './wfp-skills.service';

@ApiTags('Planeamento da Força de Trabalho — Competências (12.4)')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('workforce-planning/skills')
export class WfpSkillsController {
  constructor(
    private readonly svc: WfpSkillsService,
    private readonly access: WfpAccessService,
  ) {}

  @Get('requirements')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Requisitos de competências planeados' })
  async list(@CurrentUser() user: CurrentUserData, @Query() q: SkillQueryDto) {
    return this.svc.list(await this.access.scopeOf(user), q);
  }

  @Get('overview')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'KPIs e horizontes' })
  async overview(@CurrentUser() user: CurrentUserData, @Query() q: SkillQueryDto) {
    return this.svc.overview(await this.access.scopeOf(user), q);
  }

  @Get('position-profile/:positionId')
  @Roles(...WFP_READ_ROLES)
  @ApiOperation({ summary: 'Perfil de competências exigido ao cargo' })
  profile(@Param('positionId', ParseIntPipe) positionId: number) {
    return this.svc.positionProfile(positionId);
  }

  @Post('requirements')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Criar requisito de competência' })
  async create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSkillRequirementDto) {
    return this.svc.create(user, await this.access.scopeOf(user), dto);
  }

  @Patch('requirements/:id')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Atualizar requisito' })
  async update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateSkillRequirementDto,
  ) {
    return this.svc.update(user, await this.access.scopeOf(user), id, dto);
  }

  @Delete('requirements/:id')
  @Roles(...WFP_PROPOSE_ROLES)
  @ApiOperation({ summary: 'Eliminar requisito' })
  async remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.remove(user, await this.access.scopeOf(user), id);
  }
}
