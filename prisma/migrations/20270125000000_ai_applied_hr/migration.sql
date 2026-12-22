-- CreateEnum
CREATE TYPE "AiDataClass" AS ENUM ('PUBLIC', 'AGGREGATED', 'PSEUDONYMIZED', 'PERSONAL', 'SENSITIVE');

-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('HR_ASSISTANT', 'RECRUITMENT', 'LEARNING', 'PERFORMANCE', 'SKILLS', 'TALENT', 'WORKFORCE', 'SENTIMENT', 'DOCUMENTS', 'KNOWLEDGE', 'CAREER', 'RISK');

-- CreateEnum
CREATE TYPE "AiSuggestionStatus" AS ENUM ('PROPOSED', 'ACCEPTED', 'EDITED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AiRequestStatus" AS ENUM ('OK', 'ERROR', 'BLOCKED', 'QUOTA', 'DEGRADED', 'INVALID');

-- CreateEnum
CREATE TYPE "AiRiskStatus" AS ENUM ('NEW', 'IN_REVIEW', 'CONFIRMED', 'FALSE_POSITIVE', 'RESOLVED');

-- CreateEnum
CREATE TYPE "AiExtractionStatus" AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'REJECTED');

-- CreateTable
CREATE TABLE "ai_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "killSwitch" BOOLEAN NOT NULL DEFAULT false,
    "retentionDays" INTEGER NOT NULL DEFAULT 180,
    "conversationRetentionDays" INTEGER NOT NULL DEFAULT 90,
    "minGroupSize" INTEGER NOT NULL DEFAULT 5,
    "monthlyTokenQuota" INTEGER NOT NULL DEFAULT 2000000,
    "userDailyRequests" INTEGER NOT NULL DEFAULT 100,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_feature_configs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "maxDataClass" "AiDataClass" NOT NULL DEFAULT 'PSEUDONYMIZED',
    "modelOverride" TEXT,
    "options" JSONB,
    "enabledAt" TIMESTAMP(3),
    "enabledById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_feature_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_provider_configs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "maxDataClass" "AiDataClass" NOT NULL DEFAULT 'PSEUDONYMIZED',
    "paidPlan" BOOLEAN NOT NULL DEFAULT false,
    "excludesTraining" BOOLEAN NOT NULL DEFAULT false,
    "termsConfirmedAt" TIMESTAMP(3),
    "termsConfirmedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_provider_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_prompts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "description" TEXT,
    "activeVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_prompt_versions" (
    "id" TEXT NOT NULL,
    "promptId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "system" TEXT NOT NULL,
    "userTemplate" TEXT NOT NULL,
    "notes" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_prompt_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_request_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER,
    "feature" "AiFeature" NOT NULL,
    "purpose" TEXT NOT NULL,
    "dataCategories" TEXT[],
    "dataClass" "AiDataClass" NOT NULL DEFAULT 'PUBLIC',
    "provider" TEXT,
    "model" TEXT,
    "promptKey" TEXT,
    "promptVersion" INTEGER,
    "status" "AiRequestStatus" NOT NULL,
    "errorCode" TEXT,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "cached" BOOLEAN NOT NULL DEFAULT false,
    "redactions" INTEGER NOT NULL DEFAULT 0,
    "suggestionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_request_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_suggestions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectUserId" INTEGER,
    "createdById" INTEGER,
    "targetType" TEXT,
    "targetId" TEXT,
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "rationale" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "dataCategories" TEXT[],
    "limitations" TEXT,
    "status" "AiSuggestionStatus" NOT NULL DEFAULT 'PROPOSED',
    "editedPayload" JSONB,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "expiresAt" TIMESTAMP(3),
    "requestLogId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_suggestion_feedback" (
    "id" TEXT NOT NULL,
    "suggestionId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "helpful" BOOLEAN NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_suggestion_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_consent_notices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "requiresAcceptance" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_consent_notices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_consent_acceptances" (
    "id" TEXT NOT NULL,
    "noticeId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_consent_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_quota_usage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "tokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ai_quota_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_evaluation_runs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "promptKey" TEXT,
    "promptVersion" INTEGER,
    "total" INTEGER NOT NULL,
    "passed" INTEGER NOT NULL,
    "metrics" JSONB,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_evaluation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_bias_reports" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "findings" JSONB NOT NULL,
    "flagged" INTEGER NOT NULL DEFAULT 0,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_bias_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_knowledge_chunks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "section" TEXT,
    "version" TEXT,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "allowedRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "departmentId" INTEGER,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "indexedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "feature" "AiFeature" NOT NULL DEFAULT 'HR_ASSISTANT',
    "title" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversation_messages" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "sources" JSONB,
    "helpful" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_conversation_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_document_extractions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileRef" TEXT,
    "docType" TEXT,
    "docTypeConfidence" DOUBLE PRECISION,
    "sensitive" BOOLEAN NOT NULL DEFAULT false,
    "status" "AiExtractionStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "targetUserId" INTEGER,
    "checks" JSONB,
    "reviewedById" INTEGER,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_document_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_extracted_fields" (
    "id" TEXT NOT NULL,
    "extractionId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT,
    "correctedValue" TEXT,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "masked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ai_extracted_fields_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_sentiment_batches" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "surveyId" INTEGER,
    "label" TEXT NOT NULL,
    "total" INTEGER NOT NULL,
    "positive" INTEGER NOT NULL,
    "neutral" INTEGER NOT NULL,
    "negative" INTEGER NOT NULL,
    "index" INTEGER NOT NULL,
    "summary" TEXT,
    "suppressed" BOOLEAN NOT NULL DEFAULT false,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_sentiment_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_sentiment_topics" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "groupKey" TEXT,
    "mentions" INTEGER NOT NULL,
    "sentiment" INTEGER NOT NULL,

    CONSTRAINT "ai_sentiment_topics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_forecasts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "metric" TEXT NOT NULL,
    "horizon" INTEGER NOT NULL,
    "baseline" JSONB NOT NULL,
    "optimistic" JSONB NOT NULL,
    "pessimistic" JSONB NOT NULL,
    "reliability" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "explanation" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_forecasts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_risk_signals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "data" JSONB,
    "suggestedAction" TEXT,
    "dedupeKey" TEXT NOT NULL,
    "status" "AiRiskStatus" NOT NULL DEFAULT 'NEW',
    "assigneeId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_risk_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_risk_reviews" (
    "id" TEXT NOT NULL,
    "signalId" TEXT NOT NULL,
    "reviewerId" INTEGER NOT NULL,
    "fromStatus" "AiRiskStatus" NOT NULL,
    "toStatus" "AiRiskStatus" NOT NULL,
    "comment" TEXT,
    "evidence" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_risk_reviews_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_settings_tenantId_key" ON "ai_settings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_feature_configs_tenantId_feature_key" ON "ai_feature_configs"("tenantId", "feature");

-- CreateIndex
CREATE UNIQUE INDEX "ai_provider_configs_tenantId_provider_key" ON "ai_provider_configs"("tenantId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "ai_prompts_tenantId_key_key" ON "ai_prompts"("tenantId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "ai_prompt_versions_promptId_version_key" ON "ai_prompt_versions"("promptId", "version");

-- CreateIndex
CREATE INDEX "ai_request_logs_tenantId_createdAt_idx" ON "ai_request_logs"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_request_logs_tenantId_feature_createdAt_idx" ON "ai_request_logs"("tenantId", "feature", "createdAt");

-- CreateIndex
CREATE INDEX "ai_request_logs_tenantId_userId_createdAt_idx" ON "ai_request_logs"("tenantId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_suggestions_tenantId_feature_status_idx" ON "ai_suggestions"("tenantId", "feature", "status");

-- CreateIndex
CREATE INDEX "ai_suggestions_tenantId_subjectUserId_idx" ON "ai_suggestions"("tenantId", "subjectUserId");

-- CreateIndex
CREATE INDEX "ai_suggestions_tenantId_createdById_idx" ON "ai_suggestions"("tenantId", "createdById");

-- CreateIndex
CREATE UNIQUE INDEX "ai_suggestion_feedback_suggestionId_userId_key" ON "ai_suggestion_feedback"("suggestionId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ai_consent_notices_tenantId_feature_version_key" ON "ai_consent_notices"("tenantId", "feature", "version");

-- CreateIndex
CREATE UNIQUE INDEX "ai_consent_acceptances_noticeId_userId_key" ON "ai_consent_acceptances"("noticeId", "userId");

-- CreateIndex
CREATE INDEX "ai_quota_usage_tenantId_day_idx" ON "ai_quota_usage"("tenantId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "ai_quota_usage_tenantId_day_userId_feature_key" ON "ai_quota_usage"("tenantId", "day", "userId", "feature");

-- CreateIndex
CREATE INDEX "ai_evaluation_runs_tenantId_feature_createdAt_idx" ON "ai_evaluation_runs"("tenantId", "feature", "createdAt");

-- CreateIndex
CREATE INDEX "ai_bias_reports_tenantId_feature_createdAt_idx" ON "ai_bias_reports"("tenantId", "feature", "createdAt");

-- CreateIndex
CREATE INDEX "ai_knowledge_chunks_tenantId_archived_idx" ON "ai_knowledge_chunks"("tenantId", "archived");

-- CreateIndex
CREATE UNIQUE INDEX "ai_knowledge_chunks_tenantId_sourceType_sourceId_section_key" ON "ai_knowledge_chunks"("tenantId", "sourceType", "sourceId", "section");

-- CreateIndex
CREATE INDEX "ai_conversations_tenantId_userId_updatedAt_idx" ON "ai_conversations"("tenantId", "userId", "updatedAt");

-- CreateIndex
CREATE INDEX "ai_conversation_messages_conversationId_createdAt_idx" ON "ai_conversation_messages"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_document_extractions_tenantId_status_idx" ON "ai_document_extractions"("tenantId", "status");

-- CreateIndex
CREATE INDEX "ai_extracted_fields_extractionId_idx" ON "ai_extracted_fields"("extractionId");

-- CreateIndex
CREATE INDEX "ai_sentiment_batches_tenantId_createdAt_idx" ON "ai_sentiment_batches"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_sentiment_topics_batchId_idx" ON "ai_sentiment_topics"("batchId");

-- CreateIndex
CREATE INDEX "ai_forecasts_tenantId_metric_createdAt_idx" ON "ai_forecasts"("tenantId", "metric", "createdAt");

-- CreateIndex
CREATE INDEX "ai_risk_signals_tenantId_status_idx" ON "ai_risk_signals"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ai_risk_signals_tenantId_dedupeKey_key" ON "ai_risk_signals"("tenantId", "dedupeKey");

-- CreateIndex
CREATE INDEX "ai_risk_reviews_signalId_idx" ON "ai_risk_reviews"("signalId");

-- AddForeignKey
ALTER TABLE "ai_prompt_versions" ADD CONSTRAINT "ai_prompt_versions_promptId_fkey" FOREIGN KEY ("promptId") REFERENCES "ai_prompts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_suggestion_feedback" ADD CONSTRAINT "ai_suggestion_feedback_suggestionId_fkey" FOREIGN KEY ("suggestionId") REFERENCES "ai_suggestions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_consent_acceptances" ADD CONSTRAINT "ai_consent_acceptances_noticeId_fkey" FOREIGN KEY ("noticeId") REFERENCES "ai_consent_notices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_conversation_messages" ADD CONSTRAINT "ai_conversation_messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ai_conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_extracted_fields" ADD CONSTRAINT "ai_extracted_fields_extractionId_fkey" FOREIGN KEY ("extractionId") REFERENCES "ai_document_extractions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_sentiment_topics" ADD CONSTRAINT "ai_sentiment_topics_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ai_sentiment_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_risk_reviews" ADD CONSTRAINT "ai_risk_reviews_signalId_fkey" FOREIGN KEY ("signalId") REFERENCES "ai_risk_signals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

