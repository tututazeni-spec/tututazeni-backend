// src/ai-hr/recruitment/recruitment-ai.controller.ts
import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_ADMIN_ROLES, AI_AUDIT_ROLES } from '../core/ai-hr.constants';
import { GenerateTextDto, InterviewSummaryDto, MessageDraftDto } from './recruitment-ai.dto';
import { RecruitmentAiService } from './recruitment-ai.service';

@ApiTags('IA aplicada ao RH — 16.2 AI Recruitment')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('ai-hr/recruitment')
export class RecruitmentAiController {
  constructor(private readonly recruitment: RecruitmentAiService) {}

  @Get('overview')
  @Roles(...AI_AUDIT_ROLES)
  @ApiOperation({ summary: 'Estado, KPIs da triagem e último relatório de enviesamento' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.recruitment.overview(user);
  }

  @Get('bias')
  @Roles(...AI_AUDIT_ROLES)
  biasReports(@CurrentUser() user: CurrentUserData) {
    return this.recruitment.biasReports(user);
  }

  @Post('bias')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Gerar relatório de enviesamento agregado' })
  generateBias(@CurrentUser() user: CurrentUserData) {
    return this.recruitment.generateBiasReport(user);
  }

  @Post('generate')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Redigir descrição, anúncio, perguntas ou grelha a partir da vaga' })
  generate(@CurrentUser() user: CurrentUserData, @Body() dto: GenerateTextDto) {
    return this.recruitment.generate(user, dto);
  }

  @Post('message-draft')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Rascunho de mensagem a um candidato (não é enviado)' })
  message(@CurrentUser() user: CurrentUserData, @Body() dto: MessageDraftDto) {
    return this.recruitment.messageDraft(user, dto);
  }

  @Post('interview-summary')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Resumir as notas escritas de uma entrevista' })
  interview(@CurrentUser() user: CurrentUserData, @Body() dto: InterviewSummaryDto) {
    return this.recruitment.interviewSummary(user, dto);
  }

  @Get('duplicates')
  @Roles(...AI_ADMIN_ROLES)
  duplicates(@CurrentUser() user: CurrentUserData) {
    return this.recruitment.duplicates(user);
  }

  @Get('vacancies/:vacancyId/organization')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Etiquetas, agrupamento e sugestão de etapa (sem mover nada)' })
  organization(@CurrentUser() user: CurrentUserData, @Param('vacancyId') vacancyId: string) {
    return this.recruitment.organization(user, vacancyId);
  }
}
