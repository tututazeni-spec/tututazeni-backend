// src/health-safety/safety-policies/hs-emergency.controller.ts
// Planos de emergência — rota `health-safety/safety/emergency`. Rotas fixas antes das com `:id`.
import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { HsEmergencyService } from './hs-emergency.service';
import {
  AddBrigadeMemberDto,
  CompleteDrillDto,
  CreateAssemblyPointDto,
  CreateEmergencyContactDto,
  ScheduleDrillDto,
  UpdateAssemblyPointDto,
} from './hs-emergency.dto';

@ApiTags('Saúde e Segurança — Emergência')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/safety/emergency')
export class HsEmergencyController {
  constructor(private readonly svc: HsEmergencyService) {}

  @Get('drills')
  drills(@CurrentUser() user: CurrentUserData) {
    return this.svc.listDrills(user);
  }

  @Post('drills/:id/complete')
  complete(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: CompleteDrillDto,
  ) {
    return this.svc.completeDrill(user, id, dto);
  }

  @Post('drills/:id/cancel')
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.cancelDrill(user, id);
  }

  @Delete('brigade/:memberId')
  removeMember(@CurrentUser() user: CurrentUserData, @Param('memberId') memberId: string) {
    return this.svc.removeMember(user, memberId);
  }

  @Patch('points/:pointId')
  updatePoint(
    @CurrentUser() user: CurrentUserData,
    @Param('pointId') pointId: string,
    @Body() dto: UpdateAssemblyPointDto,
  ) {
    return this.svc.updatePoint(user, pointId, dto);
  }

  @Delete('contacts/:contactId')
  removeContact(@CurrentUser() user: CurrentUserData, @Param('contactId') contactId: string) {
    return this.svc.removeContact(user, contactId);
  }

  @Get('plans/:planId')
  overview(@CurrentUser() user: CurrentUserData, @Param('planId') planId: string) {
    return this.svc.overview(user, planId);
  }

  @Post('plans/:planId/brigade')
  addMember(
    @CurrentUser() user: CurrentUserData,
    @Param('planId') planId: string,
    @Body() dto: AddBrigadeMemberDto,
  ) {
    return this.svc.addMember(user, planId, dto);
  }

  @Post('plans/:planId/points')
  createPoint(
    @CurrentUser() user: CurrentUserData,
    @Param('planId') planId: string,
    @Body() dto: CreateAssemblyPointDto,
  ) {
    return this.svc.createPoint(user, planId, dto);
  }

  @Post('plans/:planId/contacts')
  createContact(
    @CurrentUser() user: CurrentUserData,
    @Param('planId') planId: string,
    @Body() dto: CreateEmergencyContactDto,
  ) {
    return this.svc.createContact(user, planId, dto);
  }

  @Post('plans/:planId/drills')
  schedule(
    @CurrentUser() user: CurrentUserData,
    @Param('planId') planId: string,
    @Body() dto: ScheduleDrillDto,
  ) {
    return this.svc.scheduleDrill(user, planId, dto);
  }
}
