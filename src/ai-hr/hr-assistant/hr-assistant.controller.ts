// src/ai-hr/hr-assistant/hr-assistant.controller.ts
import { Body, Controller, Delete, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_USER_ROLES } from '../core/ai-hr.constants';
import { AssistantChatDto, AssistantMessageFeedbackDto } from './hr-assistant.dto';
import { HrAssistantService } from './hr-assistant.service';

@ApiTags('IA aplicada ao RH — 16.1 AI HR Assistant')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...AI_USER_ROLES)
@Controller('ai-hr/assistant')
export class HrAssistantController {
  constructor(private readonly assistant: HrAssistantService) {}

  @Get('overview')
  @ApiOperation({ summary: 'Estado do assistente, ferramentas disponíveis e KPIs' })
  overview(@CurrentUser() user: CurrentUserData) {
    return this.assistant.overview(user);
  }

  @Post('chat')
  @ApiOperation({ summary: 'Enviar uma mensagem ao assistente de RH' })
  chat(@CurrentUser() user: CurrentUserData, @Body() dto: AssistantChatDto) {
    return this.assistant.chat(user, dto);
  }

  @Get('conversations')
  @ApiOperation({ summary: 'As minhas conversas (privadas)' })
  list(@CurrentUser() user: CurrentUserData) {
    return this.assistant.listConversations(user);
  }

  @Get('conversations/:id')
  get(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assistant.getConversation(user, id);
  }

  @Delete('conversations/:id')
  remove(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.assistant.deleteConversation(user, id);
  }

  @Delete('conversations')
  @ApiOperation({ summary: 'Apagar todas as minhas conversas' })
  removeAll(@CurrentUser() user: CurrentUserData) {
    return this.assistant.deleteAllConversations(user);
  }

  @Post('messages/:id/feedback')
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: AssistantMessageFeedbackDto,
  ) {
    return this.assistant.messageFeedback(user, id, dto.helpful);
  }
}
