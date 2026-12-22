// src/ai-hr/ai-hr.module.ts
// Módulo 16 — IA aplicada ao RH (docs/ia-aplicada-rh.md). Camada comum (AI Core) primeiro; as 12
// abas entram depois como serviços que usam o AiGatewayService — nunca chamam fornecedores.
// Só acrescenta: reutiliza a integração existente (AiProvidersService) e a cadeia de auditoria.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { AiTutorModule } from '../ai-tutor/ai-tutor.module';
import { UploadsModule } from '../uploads/uploads.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { AiCoreController } from './core/ai-core.controller';
import { AiProviderPort, ExistingProviderAdapter } from './core/ai-provider.port';
import { AiSettingsService } from './core/ai-settings.service';
import { AiPromptsService } from './core/ai-prompts.service';
import { AiQuotaService } from './core/ai-quota.service';
import { AiGatewayService } from './core/ai-gateway.service';
import { AiSuggestionsService } from './core/ai-suggestions.service';
import { AiConsentService } from './core/ai-consent.service';
import { AiEvaluationService } from './core/ai-evaluation.service';
import { AiMaintenanceService } from './core/ai-maintenance.service';
import { HrAssistantController } from './hr-assistant/hr-assistant.controller';
import { HrAssistantService } from './hr-assistant/hr-assistant.service';
import { HrAssistantToolsService } from './hr-assistant/hr-assistant.tools';
import { KnowledgeAssistantController } from './knowledge-assistant/knowledge-assistant.controller';
import { KnowledgeAssistantService } from './knowledge-assistant/knowledge-assistant.service';
import { KnowledgeIndexService } from './knowledge-assistant/knowledge-index.service';
import { KnowledgeRetriever, PgFtsRetriever } from './knowledge-assistant/knowledge-retriever';
import { CareerRecommendationsController } from './career-recommendations/career-recommendations.controller';
import { CareerRecommendationsService } from './career-recommendations/career-recommendations.service';
import { LearningRecommendationsController } from './learning-recommendations/learning-recommendations.controller';
import { LearningRecommendationsService } from './learning-recommendations/learning-recommendations.service';
import { SkillsIntelligenceController } from './skills-intelligence/skills-intelligence.controller';
import { SkillsIntelligenceService } from './skills-intelligence/skills-intelligence.service';
import { RecruitmentAiController } from './recruitment/recruitment-ai.controller';
import { RecruitmentAiService } from './recruitment/recruitment-ai.service';
import { SentimentController } from './sentiment/sentiment.controller';
import { SentimentService } from './sentiment/sentiment.service';
import { PerformanceInsightsController } from './performance-insights/performance-insights.controller';
import { PerformanceInsightsService } from './performance-insights/performance-insights.service';
import { WorkforceAnalyticsController } from './workforce-analytics/workforce.controller';
import { WorkforceAnalyticsService } from './workforce-analytics/workforce.service';
import { RiskDetectionController } from './risk-detection/risk.controller';
import { RiskDetectionService } from './risk-detection/risk.service';
import { TalentIntelligenceController } from './talent-intelligence/talent-intelligence.controller';
import { TalentIntelligenceService } from './talent-intelligence/talent-intelligence.service';
import { DocumentProcessingController } from './document-processing/document-processing.controller';
import { DocumentProcessingService } from './document-processing/document-processing.service';

@Module({
  imports: [PrismaModule, CommonAuditModule, AiTutorModule, UploadsModule, NotificationsModule],
  controllers: [
    AiCoreController,
    HrAssistantController,
    KnowledgeAssistantController,
    CareerRecommendationsController,
    LearningRecommendationsController,
    SkillsIntelligenceController,
    DocumentProcessingController,
    RecruitmentAiController,
    SentimentController,
    PerformanceInsightsController,
    WorkforceAnalyticsController,
    RiskDetectionController,
    TalentIntelligenceController,
  ],
  providers: [
    { provide: AiProviderPort, useClass: ExistingProviderAdapter },
    AiSettingsService,
    AiPromptsService,
    AiQuotaService,
    AiGatewayService,
    AiSuggestionsService,
    AiConsentService,
    AiEvaluationService,
    AiMaintenanceService,
    HrAssistantToolsService,
    HrAssistantService,
    { provide: KnowledgeRetriever, useClass: PgFtsRetriever },
    KnowledgeIndexService,
    KnowledgeAssistantService,
    CareerRecommendationsService,
    LearningRecommendationsService,
    SkillsIntelligenceService,
    DocumentProcessingService,
    RecruitmentAiService,
    SentimentService,
    PerformanceInsightsService,
    WorkforceAnalyticsService,
    RiskDetectionService,
    TalentIntelligenceService,
  ],
  // As abas (módulos próprios) importam o AiHrModule e usam o gateway/sugestões.
  exports: [
    AiGatewayService,
    AiSuggestionsService,
    AiPromptsService,
    AiSettingsService,
    AiConsentService,
    AiEvaluationService,
  ],
})
export class AiHrModule {}
