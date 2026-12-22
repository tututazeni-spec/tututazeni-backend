// src/health-safety/settings/hs-settings.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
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
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { HsAccessService } from '../hs-access.service';
import { HS_MANAGE_ROLES } from '../hs.constants';
import { HsSettingsService } from './hs-settings.service';
import {
  CreateNotifiableEntityDto,
  CreateProviderDto,
  CreateStaffDto,
  UpdateHsSettingsDto,
  UpdateNotifiableEntityDto,
  UpdateProviderDto,
} from './hs-settings.dto';

@ApiTags('Saúde e Segurança — Definições')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('health-safety/settings')
export class HsSettingsController {
  constructor(
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
  ) {}

  /** Perfil efetivo do utilizador no módulo (o frontend decide que abas/ações mostrar). */
  @Get('me')
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Funções do utilizador no módulo de Saúde e Segurança' })
  me(@CurrentUser() user: CurrentUserData) {
    return this.access.profile(user);
  }

  @Get()
  @Roles(...AUTHENTICATED_ROLES)
  @ApiOperation({ summary: 'Definições do módulo (periodicidades, escalas, metas)' })
  get() {
    return this.settings.get();
  }

  @Patch()
  @Roles(...HS_MANAGE_ROLES)
  async update(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateHsSettingsDto) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.update(user, dto);
  }

  @Get('staff')
  @Roles(...HS_MANAGE_ROLES)
  listStaff() {
    return this.settings.listStaff();
  }

  @Post('staff')
  @Roles(...HS_MANAGE_ROLES)
  async addStaff(@CurrentUser() user: CurrentUserData, @Body() dto: CreateStaffDto) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.addStaff(user, dto);
  }

  @Delete('staff/:id')
  @Roles(...HS_MANAGE_ROLES)
  async removeStaff(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.removeStaff(user, id);
  }

  @Get('providers')
  @Roles(...HS_MANAGE_ROLES)
  listProviders() {
    return this.settings.listProviders();
  }

  @Post('providers')
  @Roles(...HS_MANAGE_ROLES)
  async createProvider(@CurrentUser() user: CurrentUserData, @Body() dto: CreateProviderDto) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.createProvider(user, dto);
  }

  @Patch('providers/:id')
  @Roles(...HS_MANAGE_ROLES)
  async updateProvider(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateProviderDto,
  ) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.updateProvider(user, id, dto);
  }

  @Get('entities')
  @Roles(...AUTHENTICATED_ROLES)
  listEntities(@Query('includeInactive') includeInactive?: string) {
    return this.settings.listEntities(includeInactive === 'true');
  }

  @Post('entities')
  @Roles(...HS_MANAGE_ROLES)
  async createEntity(@CurrentUser() user: CurrentUserData, @Body() dto: CreateNotifiableEntityDto) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.createEntity(user, dto);
  }

  @Patch('entities/:id')
  @Roles(...HS_MANAGE_ROLES)
  async updateEntity(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateNotifiableEntityDto,
  ) {
    this.access.assertCanWrite(await this.access.profile(user));
    return this.settings.updateEntity(user, id, dto);
  }
}
