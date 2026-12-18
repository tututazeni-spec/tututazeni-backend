// src/recruitment/assessments/assessments.controller.ts
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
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
import { RECRUITMENT_ADMIN_ROLES } from '../recruitment.constants';
import { Role } from '../../auth/enums/role.enum';
import { AssessmentsService } from './assessments.service';
import {
  AssessmentQueryDto,
  CreateAssessmentDto,
  GradeDto,
  SendInviteDto,
  UpdateAssessmentDto,
} from './assessments.dto';

const READ = [...RECRUITMENT_ADMIN_ROLES, Role.AUDITOR];

@ApiTags('Recruitment — Testes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('recruitment/assessments')
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Get('applications/:applicationId/invites')
  @Roles(...READ)
  @ApiOperation({ summary: 'Convites e resultados de testes de uma candidatura' })
  invites(@CurrentUser() user: CurrentUserData, @Param('applicationId') applicationId: string) {
    return this.assessments.listInvites(user, applicationId);
  }

  @Post('invites/:inviteId/cancel')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Cancelar convite' })
  cancelInvite(@CurrentUser() user: CurrentUserData, @Param('inviteId') inviteId: string) {
    return this.assessments.cancelInvite(user, inviteId);
  }

  @Post('invites/:inviteId/grade')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Corrigir respostas abertas (soma ao resultado automático)' })
  grade(
    @CurrentUser() user: CurrentUserData,
    @Param('inviteId') inviteId: string,
    @Body() dto: GradeDto,
  ) {
    return this.assessments.grade(user, inviteId, dto);
  }

  @Get()
  @Roles(...READ)
  @ApiOperation({ summary: 'Biblioteca de testes' })
  list(@CurrentUser() user: CurrentUserData, @Query() query: AssessmentQueryDto) {
    return this.assessments.list(user, query);
  }

  @Get(':id')
  @Roles(...READ)
  @ApiOperation({ summary: 'Teste com questões e respostas certas (só equipa de RH)' })
  findOne(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assessments.findOne(user, id);
  }

  @Post()
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar teste (rascunho)' })
  create(@CurrentUser() user: CurrentUserData, @Body() dto: CreateAssessmentDto) {
    return this.assessments.create(user, dto);
  }

  @Patch(':id')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Editar teste em rascunho' })
  update(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: UpdateAssessmentDto,
  ) {
    return this.assessments.update(user, id, dto);
  }

  @Post(':id/activate')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Ativar teste' })
  activate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assessments.setStatus(user, id, 'ACTIVE');
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Arquivar teste' })
  archive(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assessments.setStatus(user, id, 'ARCHIVED');
  }

  @Post(':id/new-version')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Criar nova versão (rascunho)' })
  newVersion(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assessments.newVersion(user, id);
  }

  @Post(':id/duplicate')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Duplicar teste' })
  duplicate(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assessments.duplicate(user, id);
  }

  @Post(':id/invite')
  @Roles(...RECRUITMENT_ADMIN_ROLES)
  @ApiOperation({ summary: 'Enviar convite (link único com validade) a uma candidatura' })
  invite(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SendInviteDto,
  ) {
    return this.assessments.sendInvite(user, id, dto);
  }
}
