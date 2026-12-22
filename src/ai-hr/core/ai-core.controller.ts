// src/ai-hr/core/ai-core.controller.ts
import {
  Body,
  Controller,
  Get,
  Param,
  ParseEnumPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AiFeature } from '@prisma/client';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentUserData } from '../../common/types/current-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AI_ADMIN_ROLES, AI_AUDIT_ROLES, AI_USER_ROLES } from './ai-hr.constants';
import {
  ActivatePromptVersionDto,
  CreatePromptVersionDto,
  DecideSuggestionDto,
  EditSuggestionDto,
  KillSwitchDto,
  RecordEvaluationDto,
  RequestLogQueryDto,
  SuggestionFeedbackDto,
  SuggestionQueryDto,
  UpdateAiSettingsDto,
  UpdateFeatureDto,
  UpdateProviderDto,
  UpsertConsentNoticeDto,
  UsageQueryDto,
} from './ai-hr.dto';
import { AiSettingsService } from './ai-settings.service';
import { AiPromptsService } from './ai-prompts.service';
import { AiSuggestionsService } from './ai-suggestions.service';
import { AiConsentService } from './ai-consent.service';
import { AiQuotaService } from './ai-quota.service';
import { AiEvaluationService } from './ai-evaluation.service';
import { AiGatewayService } from './ai-gateway.service';

@ApiTags('IA aplicada ao RH — Camada comum')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('ai-hr')
export class AiCoreController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly suggestions: AiSuggestionsService,
    private readonly consent: AiConsentService,
    private readonly quota: AiQuotaService,
    private readonly evaluation: AiEvaluationService,
    private readonly gateway: AiGatewayService,
  ) {}

  // ── Governação ──────────────────────────────────────────────────────────────
  @Get('settings')
  @Roles(...AI_AUDIT_ROLES)
  @ApiOperation({ summary: 'Definições de IA do tenant' })
  getSettings() {
    return this.settings.get();
  }

  @Patch('settings')
  @Roles(...AI_ADMIN_ROLES)
  updateSettings(@CurrentUser() user: CurrentUserData, @Body() dto: UpdateAiSettingsDto) {
    return this.settings.update(user, dto);
  }

  @Post('kill-switch')
  @Roles(...AI_ADMIN_ROLES)
  @ApiOperation({ summary: 'Interruptor de emergência: liga/desliga toda a IA do tenant' })
  killSwitch(@CurrentUser() user: CurrentUserData, @Body() dto: KillSwitchDto) {
    return this.settings.setKillSwitch(user, dto.active);
  }

  @Get('features')
  @Roles(...AI_USER_ROLES)
  @ApiOperation({ summary: 'Funcionalidades de IA e o seu estado (activa/inactiva)' })
  async features() {
    const [s, features] = await Promise.all([this.settings.get(), this.settings.listFeatures()]);
    return { killSwitch: s.killSwitch, features };
  }

  @Patch('features/:feature')
  @Roles(...AI_ADMIN_ROLES)
  updateFeature(
    @CurrentUser() user: CurrentUserData,
    @Param('feature', new ParseEnumPipe(AiFeature)) feature: AiFeature,
    @Body() dto: UpdateFeatureDto,
  ) {
    return this.settings.updateFeature(user, feature, dto);
  }

  @Get('providers')
  @Roles(...AI_AUDIT_ROLES)
  async providers() {
    return { configs: await this.settings.listProviders(), health: this.gateway.health() };
  }

  @Put('providers/:provider')
  @Roles(...AI_ADMIN_ROLES)
  updateProvider(
    @CurrentUser() user: CurrentUserData,
    @Param('provider') provider: string,
    @Body() dto: UpdateProviderDto,
  ) {
    return this.settings.updateProvider(user, provider.toLowerCase().slice(0, 40), dto);
  }

  // ── Prompts versionados ─────────────────────────────────────────────────────
  @Get('prompts')
  @Roles(...AI_AUDIT_ROLES)
  async listPrompts() {
    return this.prompts.list(await this.settings.resolveTenantId());
  }

  @Get('prompts/:key')
  @Roles(...AI_AUDIT_ROLES)
  async getPrompt(@Param('key') key: string) {
    return this.prompts.get(await this.settings.resolveTenantId(), key);
  }

  @Post('prompts/:key/versions')
  @Roles(...AI_ADMIN_ROLES)
  async createPromptVersion(
    @CurrentUser() user: CurrentUserData,
    @Param('key') key: string,
    @Body() dto: CreatePromptVersionDto,
  ) {
    return this.prompts.createVersion(user, await this.settings.resolveTenantId(), key, dto);
  }

  @Post('prompts/:key/activate')
  @Roles(...AI_ADMIN_ROLES)
  async activatePrompt(
    @CurrentUser() user: CurrentUserData,
    @Param('key') key: string,
    @Body() dto: ActivatePromptVersionDto,
  ) {
    return this.prompts.activate(user, await this.settings.resolveTenantId(), key, dto.version);
  }

  // ── Sugestões (validação humana) ────────────────────────────────────────────
  @Get('suggestions')
  @Roles(...AI_USER_ROLES)
  listSuggestions(@CurrentUser() user: CurrentUserData, @Query() q: SuggestionQueryDto) {
    return this.suggestions.list(user, q);
  }

  @Get('suggestions/:id')
  @Roles(...AI_USER_ROLES)
  getSuggestion(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.suggestions.getVisible(user, id);
  }

  @Post('suggestions/:id/accept')
  @Roles(...AI_USER_ROLES)
  accept(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideSuggestionDto,
  ) {
    return this.suggestions.accept(user, id, dto.reason);
  }

  @Post('suggestions/:id/edit')
  @Roles(...AI_USER_ROLES)
  edit(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: EditSuggestionDto,
  ) {
    return this.suggestions.edit(user, id, dto.payload, dto.reason);
  }

  @Post('suggestions/:id/reject')
  @Roles(...AI_USER_ROLES)
  reject(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: DecideSuggestionDto,
  ) {
    return this.suggestions.reject(user, id, dto.reason);
  }

  @Post('suggestions/:id/feedback')
  @Roles(...AI_USER_ROLES)
  feedback(
    @CurrentUser() user: CurrentUserData,
    @Param('id') id: string,
    @Body() dto: SuggestionFeedbackDto,
  ) {
    return this.suggestions.feedback(user, id, dto.helpful, dto.comment);
  }

  // ── Transparência e consentimento ───────────────────────────────────────────
  @Get('consent')
  @Roles(...AI_USER_ROLES)
  listConsent(@CurrentUser() user: CurrentUserData) {
    return this.consent.listForUser(user);
  }

  @Post('consent')
  @Roles(...AI_ADMIN_ROLES)
  publishConsent(@CurrentUser() user: CurrentUserData, @Body() dto: UpsertConsentNoticeDto) {
    return this.consent.publish(user, dto);
  }

  @Post('consent/:id/accept')
  @Roles(...AI_USER_ROLES)
  acceptConsent(@CurrentUser() user: CurrentUserData, @Param('id') id: string) {
    return this.consent.accept(user, id);
  }

  // ── Consumo, auditoria, avaliação ───────────────────────────────────────────
  @Get('usage')
  @Roles(...AI_AUDIT_ROLES)
  async usage(@Query() q: UsageQueryDto) {
    return this.quota.usage(await this.settings.resolveTenantId(), q.month);
  }

  @Get('stats')
  @Roles(...AI_AUDIT_ROLES)
  async stats() {
    return this.suggestions.acceptanceStats(await this.settings.resolveTenantId());
  }

  @Get('request-logs')
  @Roles(...AI_AUDIT_ROLES)
  async requestLogs(@Query() q: RequestLogQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const page = Math.max(1, q.page ?? 1);
    const limit = Math.min(100, Math.max(1, q.limit ?? 20));
    const where = { tenantId, feature: q.feature, userId: q.userId };
    const [items, total] = await Promise.all([
      this.prisma.aiRequestLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.aiRequestLog.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  @Get('evaluation/runs')
  @Roles(...AI_AUDIT_ROLES)
  runs(@Query() q: SuggestionQueryDto) {
    return this.evaluation.listRuns(q.feature);
  }

  @Post('evaluation/runs')
  @Roles(...AI_ADMIN_ROLES)
  recordRun(@CurrentUser() user: CurrentUserData, @Body() dto: RecordEvaluationDto) {
    return this.evaluation.recordRun(user, dto);
  }

  @Get('evaluation/bias-reports')
  @Roles(...AI_AUDIT_ROLES)
  biasReports(@Query() q: SuggestionQueryDto) {
    return this.evaluation.listBiasReports(q.feature);
  }
}
