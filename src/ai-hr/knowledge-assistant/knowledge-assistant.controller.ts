// src/ai-hr/knowledge-assistant/knowledge-assistant.controller.ts
import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_USER_ROLES } from '../core/ai-hr.constants';
import {
  KnowledgeAskDto,
  KnowledgeFeedbackDto,
  UpdateKnowledgeSourcesDto,
} from './knowledge-assistant.dto';
import { KnowledgeAssistantService } from './knowledge-assistant.service';

@ApiTags('IA aplicada ao RH — 16.10 AI Knowledge Assistant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/knowledge')
export class KnowledgeAssistantController {
  constructor(private readonly knowledge: KnowledgeAssistantService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado do assistente de conhecimento, fontes e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.knowledge.overview(user);
  }

  @Post('ask')
  @ApiOperation({ summary: 'Perguntar aos documentos internos (só o que o utilizador pode ver)' })
  ask(@CurrentUser() user: CurrentUserData, @Body() dto: KnowledgeAskDto) {
    return this.knowledge.ask(user, dto);
  }

  @Get('conversations')
  list(@CurrentUser() user: CurrentUserData) {
    return this.knowledge.listConversations(user);
  }

  @Get('conversations/:id')
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.knowledge.getConversation(user, id);
  }

  @Delete('conversations/:id')
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.knowledge.deleteConversation(user, id);
  }

  @Post('messages/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: KnowledgeFeedbackDto,
  ) {
    return this.knowledge.feedback(user, id, dto.helpful);
  }

  @Post('messages/:id/ticket')
  @ApiOperation({ summary: 'Preparar um pedido ao atendimento de RH com o contexto da pergunta' })
  ticket(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.knowledge.proposeTicket(user, id);
  }

  // ── Governação (Admin/RH; o serviço valida) ───────────────────────────────
  @Get('sources')
  @ApiOperation({ summary: 'Fontes indexadas, estado do índice e palavras de exclusão' })
  sources(@CurrentUser() user: CurrentUserData) {
    return this.knowledge.sources(user);
  }

  @Put('sources')
  @ApiOperation({ summary: 'Escolher as fontes indexadas e as palavras de exclusão' })
  updateSources(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateKnowledgeSourcesDto) {
    return this.knowledge.updateSources(user, dto);
  }

  @Post('reindex')
  @ApiOperation({ summary: 'Reindexar agora' })
  reindex(@CurrentUser() user: CurrentUserData) {
    return this.knowledge.reindex(user);
  }

  @Get('gaps')
  @ApiOperation({ summary: 'Perguntas sem resposta (lacunas da Base de conhecimento)' })
  gaps(@CurrentUser() user: CurrentUserData) {
    return this.knowledge.gaps(user);
  }
}
