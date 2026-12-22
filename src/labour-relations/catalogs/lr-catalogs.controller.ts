// src/labour-relations/catalogs/lr-catalogs.controller.ts
import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { assertCanWrite } from '../lr-access';
import { LR_MANAGE_ROLES, LR_READ_ROLES } from '../lr.constants';
import { LrCatalogsService } from './lr-catalogs.service';
import {
  CreateInfractionTypeDto,
  CreateSanctionTypeDto,
  UpdateInfractionTypeDto,
  UpdateSanctionTypeDto,
} from './lr-catalogs.dto';

@ApiTags('Relações Laborais — Catálogos')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('labour-relations/catalogs')
export class LrCatalogsController {
  constructor(private readonly catalogs: LrCatalogsService) {}

  @Get('infractions')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Tipos de infração' })
  listInfractions(@Query('includeInactive') includeInactive?: string) {
    return this.catalogs.listInfractions(includeInactive === 'true');
  }

  @Post('infractions')
  @Roles(...LR_MANAGE_ROLES)
  createInfraction(@CurrentUser() user: CurrentUserData, @Body() dto: CreateInfractionTypeDto) {
    assertCanWrite(user);
    return this.catalogs.createInfraction(user, dto);
  }

  @Patch('infractions/:id')
  @Roles(...LR_MANAGE_ROLES)
  updateInfraction(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateInfractionTypeDto,
  ) {
    assertCanWrite(user);
    return this.catalogs.updateInfraction(user, id, dto);
  }

  @Get('sanctions')
  @Roles(...LR_READ_ROLES)
  @ApiOperation({ summary: 'Tipos de sanção' })
  listSanctions(@Query('includeInactive') includeInactive?: string) {
    return this.catalogs.listSanctions(includeInactive === 'true');
  }

  @Post('sanctions')
  @Roles(...LR_MANAGE_ROLES)
  createSanction(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSanctionTypeDto) {
    assertCanWrite(user);
    return this.catalogs.createSanction(user, dto);
  }

  @Patch('sanctions/:id')
  @Roles(...LR_MANAGE_ROLES)
  updateSanction(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateSanctionTypeDto,
  ) {
    assertCanWrite(user);
    return this.catalogs.updateSanction(user, id, dto);
  }
}
