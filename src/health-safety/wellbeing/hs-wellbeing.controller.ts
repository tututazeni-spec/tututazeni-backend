// src/health-safety/wellbeing/hs-wellbeing.controller.ts
// Rotas fixas (programs, surveys, support, kpis, impact) ANTES de parâmetros.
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
import { HsSurveyStatus } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AUTHENTICATED_ROLES } from '../../auth/enums/role.enum';
import { HsWellbeingService } from './hs-wellbeing.service';
import {
  CreateProgramDto,
  CreateSupportRequestDto,
  CreateSurveyDto,
  FeedbackDto,
  RespondSurveyDto,
  UpdateProgramDto,
  UpdateSupportRequestDto,
} from './hs-wellbeing.dto';

@ApiTags('Saúde e Segurança — Bem-estar')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AUTHENTICATED_ROLES)
@Controller('health-safety/wellbeing')
export class HsWellbeingController {
  constructor(private readonly svc: HsWellbeingService) {}

  @Get('kpis')
  kpis(@CurrentUser() user: CurrentUserData) {
    return this.svc.kpis(user);
  }

  @Get('impact')
  @ApiOperation({ summary: 'Participação vs. absentismo (só agregado)' })
  impact(@CurrentUser() user: CurrentUserData) {
    return this.svc.impact(user);
  }

  // ── Inquéritos (anónimos) ──
  @Get('surveys')
  listSurveys(@CurrentUser() user: CurrentUserData) {
    return this.svc.listSurveys(user);
  }

  @Post('surveys')
  createSurvey(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSurveyDto) {
    return this.svc.createSurvey(user, dto);
  }

  @Post('surveys/:id/open')
  openSurvey(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.setSurveyStatus(user, id, HsSurveyStatus.OPEN);
  }

  @Post('surveys/:id/close')
  closeSurvey(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.setSurveyStatus(user, id, HsSurveyStatus.CLOSED);
  }

  @Post('surveys/:id/respond')
  @ApiOperation({ summary: 'Responder de forma anónima' })
  respond(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: RespondSurveyDto,
  ) {
    return this.svc.respond(user, id, dto);
  }

  @Get('surveys/:id/results')
  results(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.results(user, id);
  }

  // ── Apoio confidencial ──
  @Get('support/mine')
  mySupport(@CurrentUser() user: CurrentUserData) {
    return this.svc.mySupportRequests(user);
  }

  @Get('support/counts')
  supportCounts(@CurrentUser() user: CurrentUserData) {
    return this.svc.supportCounts(user);
  }

  @Get('support')
  listSupport(@CurrentUser() user: CurrentUserData) {
    return this.svc.listSupportRequests(user);
  }

  @Post('support')
  createSupport(@CurrentUser() user: CurrentUserData, @Body() dto: CreateSupportRequestDto) {
    return this.svc.createSupportRequest(user, dto);
  }

  @Patch('support/:id')
  updateSupport(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateSupportRequestDto,
  ) {
    return this.svc.updateSupportRequest(user, id, dto);
  }

  // ── Programas ──
  @Get('programs')
  listPrograms(
    @CurrentUser() user: CurrentUserData,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.svc.listPrograms(
      user,
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
    );
  }

  @Post('programs')
  createProgram(@CurrentUser() user: CurrentUserData, @Body() dto: CreateProgramDto) {
    return this.svc.createProgram(user, dto);
  }

  @Patch('programs/:id')
  updateProgram(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateProgramDto,
  ) {
    return this.svc.updateProgram(user, id, dto);
  }

  @Post('programs/:id/announce')
  announce(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.announce(user, id);
  }

  @Post('programs/:id/enroll')
  enroll(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.enroll(user, id);
  }

  @Delete('programs/:id/enroll')
  cancel(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.cancelEnrollment(user, id);
  }

  @Post('programs/:id/check-in')
  checkIn(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.svc.checkIn(user, id);
  }

  @Post('programs/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: FeedbackDto,
  ) {
    return this.svc.feedback(user, id, dto);
  }
}
