-- CreateEnum
CREATE TYPE "ComplianceObligationCategory" AS ENUM ('LABOR', 'TAX', 'PRIVACY', 'SAFETY', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplianceFrequency" AS ENUM ('ONCE', 'MONTHLY', 'QUARTERLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "ComplianceObligationStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'FULFILLED', 'OVERDUE');

-- CreateEnum
CREATE TYPE "CompliancePolicyCategory" AS ENUM ('CODE_OF_CONDUCT', 'PRIVACY', 'SECURITY', 'SAFETY', 'HR', 'OTHER');

-- CreateEnum
CREATE TYPE "CompliancePolicyStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "CompliancePolicyVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ComplianceLawTopic" AS ENUM ('VACATION', 'WORKING_HOURS', 'TERMINATION', 'SALARY', 'SAFETY', 'CONTRACTS', 'SOCIAL_SECURITY', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplianceLawStatus" AS ENUM ('IN_FORCE', 'REVOKED', 'AMENDING');

-- CreateEnum
CREATE TYPE "ComplianceLegalBasis" AS ENUM ('CONSENT', 'CONTRACT', 'LEGAL_OBLIGATION', 'LEGITIMATE_INTEREST');

-- CreateEnum
CREATE TYPE "ComplianceConsentAction" AS ENUM ('GRANTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ComplianceRiskCategory" AS ENUM ('LEGAL', 'OPERATIONAL', 'PRIVACY', 'SECURITY', 'REPUTATION', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplianceRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "ComplianceRiskStatus" AS ENUM ('IDENTIFIED', 'MITIGATING', 'ACCEPTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ComplianceRetentionTarget" AS ENUM ('DOCUMENT', 'COMPANY_DOCUMENT');

-- CreateEnum
CREATE TYPE "ComplianceRetentionAction" AS ENUM ('ARCHIVE', 'DELETE');

-- CreateEnum
CREATE TYPE "ComplianceRetentionCandidateStatus" AS ENUM ('MARKED', 'EXECUTED', 'RELEASED', 'BLOCKED');

-- CreateTable
CREATE TABLE "compliance_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requireEvidenceToFulfill" BOOLEAN NOT NULL DEFAULT true,
    "reminderDaysBeforeDue" INTEGER NOT NULL DEFAULT 7,
    "dsrResponseDays" INTEGER NOT NULL DEFAULT 30,
    "breachNotificationHours" INTEGER NOT NULL DEFAULT 72,
    "retentionGraceDays" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_obligations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "ComplianceObligationCategory" NOT NULL DEFAULT 'OTHER',
    "legalSource" TEXT,
    "jurisdiction" TEXT NOT NULL DEFAULT 'AO',
    "frequency" "ComplianceFrequency" NOT NULL DEFAULT 'ONCE',
    "dueDate" TIMESTAMP(3),
    "status" "ComplianceObligationStatus" NOT NULL DEFAULT 'PENDING',
    "ownerId" INTEGER,
    "lawItemId" TEXT,
    "fulfilledAt" TIMESTAMP(3),
    "lastReminderAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_obligations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_obligation_evidences" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "obligationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "note" TEXT,
    "addedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_obligation_evidences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_policies" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "CompliancePolicyCategory" NOT NULL DEFAULT 'OTHER',
    "status" "CompliancePolicyStatus" NOT NULL DEFAULT 'DRAFT',
    "requiresAcceptance" BOOLEAN NOT NULL DEFAULT true,
    "audienceDepartmentIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "audienceRoles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "publishedVersion" INTEGER,
    "ownerId" INTEGER,
    "createdById" INTEGER,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_policy_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "fileUrl" TEXT,
    "changeNote" TEXT,
    "status" "CompliancePolicyVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "publishedAt" TIMESTAMP(3),
    "publishedById" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_policy_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_policy_acceptances" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "compliance_policy_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_law_items" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT,
    "title" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "jurisdiction" TEXT NOT NULL DEFAULT 'AO',
    "topic" "ComplianceLawTopic" NOT NULL DEFAULT 'OTHER',
    "effectiveFrom" TIMESTAMP(3),
    "status" "ComplianceLawStatus" NOT NULL DEFAULT 'IN_FORCE',
    "linkedModule" TEXT,
    "sourceUrl" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_law_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_privacy_activities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "legalBasis" "ComplianceLegalBasis" NOT NULL,
    "dataCategories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "dataSubjects" TEXT NOT NULL,
    "recipients" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "internationalTransfer" BOOLEAN NOT NULL DEFAULT false,
    "destinationCountry" TEXT,
    "transferSafeguards" TEXT,
    "retentionPeriod" TEXT,
    "securityMeasures" TEXT,
    "ownerId" INTEGER,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastReviewedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_privacy_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_consent_purposes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "textVersion" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_consent_purposes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_consent_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "purposeId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "action" "ComplianceConsentAction" NOT NULL,
    "textVersion" INTEGER NOT NULL,
    "textSnapshot" TEXT NOT NULL,
    "ip" TEXT,
    "channel" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_consent_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_risks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "category" "ComplianceRiskCategory" NOT NULL DEFAULT 'OTHER',
    "probability" INTEGER NOT NULL,
    "impact" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "level" "ComplianceRiskLevel" NOT NULL,
    "status" "ComplianceRiskStatus" NOT NULL DEFAULT 'IDENTIFIED',
    "ownerId" INTEGER,
    "mitigationPlan" TEXT,
    "reviewDueAt" TIMESTAMP(3),
    "sourceType" TEXT,
    "sourceId" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_risks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_retention_rules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "target" "ComplianceRetentionTarget" NOT NULL,
    "documentCategory" "DocCategoryType",
    "retentionMonths" INTEGER NOT NULL,
    "legalBasis" TEXT,
    "action" "ComplianceRetentionAction" NOT NULL DEFAULT 'ARCHIVE',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_retention_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_legal_holds" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "activeFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "activeUntil" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "releasedById" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_legal_holds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_retention_candidates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "target" "ComplianceRetentionTarget" NOT NULL,
    "targetId" TEXT NOT NULL,
    "status" "ComplianceRetentionCandidateStatus" NOT NULL DEFAULT 'MARKED',
    "markedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "executeAfter" TIMESTAMP(3) NOT NULL,
    "executedAt" TIMESTAMP(3),
    "blockedReason" TEXT,

    CONSTRAINT "compliance_retention_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_retention_job_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "ruleId" TEXT,
    "phase" TEXT NOT NULL,
    "matched" INTEGER NOT NULL DEFAULT 0,
    "marked" INTEGER NOT NULL DEFAULT 0,
    "executed" INTEGER NOT NULL DEFAULT 0,
    "blocked" INTEGER NOT NULL DEFAULT 0,
    "triggeredBy" TEXT NOT NULL DEFAULT 'CRON',
    "triggeredById" INTEGER,
    "result" TEXT NOT NULL DEFAULT 'OK',
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "compliance_retention_job_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "compliance_incident_assessments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" INTEGER NOT NULL,
    "personalDataBreach" BOOLEAN NOT NULL DEFAULT false,
    "authorityNotifyRequired" BOOLEAN NOT NULL DEFAULT false,
    "authorityNotifiedAt" TIMESTAMP(3),
    "authorityReference" TEXT,
    "subjectsNotifiedAt" TIMESTAMP(3),
    "correctiveActions" TEXT,
    "assessedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "compliance_incident_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "compliance_settings_tenantId_key" ON "compliance_settings"("tenantId");

-- CreateIndex
CREATE INDEX "compliance_obligations_tenantId_status_idx" ON "compliance_obligations"("tenantId", "status");

-- CreateIndex
CREATE INDEX "compliance_obligations_tenantId_dueDate_idx" ON "compliance_obligations"("tenantId", "dueDate");

-- CreateIndex
CREATE INDEX "compliance_obligations_tenantId_ownerId_idx" ON "compliance_obligations"("tenantId", "ownerId");

-- CreateIndex
CREATE INDEX "compliance_obligation_evidences_obligationId_idx" ON "compliance_obligation_evidences"("obligationId");

-- CreateIndex
CREATE INDEX "compliance_policies_tenantId_status_idx" ON "compliance_policies"("tenantId", "status");

-- CreateIndex
CREATE INDEX "compliance_policy_versions_tenantId_status_idx" ON "compliance_policy_versions"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_policy_versions_policyId_version_key" ON "compliance_policy_versions"("policyId", "version");

-- CreateIndex
CREATE INDEX "compliance_policy_acceptances_tenantId_userId_idx" ON "compliance_policy_acceptances"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_policy_acceptances_versionId_userId_key" ON "compliance_policy_acceptances"("versionId", "userId");

-- CreateIndex
CREATE INDEX "compliance_law_items_tenantId_topic_idx" ON "compliance_law_items"("tenantId", "topic");

-- CreateIndex
CREATE INDEX "compliance_privacy_activities_tenantId_active_idx" ON "compliance_privacy_activities"("tenantId", "active");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_consent_purposes_tenantId_code_key" ON "compliance_consent_purposes"("tenantId", "code");

-- CreateIndex
CREATE INDEX "compliance_consent_records_tenantId_userId_purposeId_create_idx" ON "compliance_consent_records"("tenantId", "userId", "purposeId", "createdAt");

-- CreateIndex
CREATE INDEX "compliance_consent_records_purposeId_createdAt_idx" ON "compliance_consent_records"("purposeId", "createdAt");

-- CreateIndex
CREATE INDEX "compliance_risks_tenantId_level_idx" ON "compliance_risks"("tenantId", "level");

-- CreateIndex
CREATE INDEX "compliance_risks_tenantId_status_idx" ON "compliance_risks"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_risks_tenantId_sourceType_sourceId_key" ON "compliance_risks"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "compliance_retention_rules_tenantId_active_idx" ON "compliance_retention_rules"("tenantId", "active");

-- CreateIndex
CREATE INDEX "compliance_legal_holds_tenantId_releasedAt_idx" ON "compliance_legal_holds"("tenantId", "releasedAt");

-- CreateIndex
CREATE INDEX "compliance_legal_holds_targetType_targetId_idx" ON "compliance_legal_holds"("targetType", "targetId");

-- CreateIndex
CREATE INDEX "compliance_retention_candidates_tenantId_status_executeAfte_idx" ON "compliance_retention_candidates"("tenantId", "status", "executeAfter");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_retention_candidates_ruleId_target_targetId_key" ON "compliance_retention_candidates"("ruleId", "target", "targetId");

-- CreateIndex
CREATE INDEX "compliance_retention_job_logs_tenantId_runAt_idx" ON "compliance_retention_job_logs"("tenantId", "runAt");

-- CreateIndex
CREATE UNIQUE INDEX "compliance_incident_assessments_incidentId_key" ON "compliance_incident_assessments"("incidentId");

-- CreateIndex
CREATE INDEX "compliance_incident_assessments_tenantId_authorityNotifyReq_idx" ON "compliance_incident_assessments"("tenantId", "authorityNotifyRequired");

-- AddForeignKey
ALTER TABLE "compliance_obligations" ADD CONSTRAINT "compliance_obligations_lawItemId_fkey" FOREIGN KEY ("lawItemId") REFERENCES "compliance_law_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_obligation_evidences" ADD CONSTRAINT "compliance_obligation_evidences_obligationId_fkey" FOREIGN KEY ("obligationId") REFERENCES "compliance_obligations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_policy_versions" ADD CONSTRAINT "compliance_policy_versions_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "compliance_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_policy_acceptances" ADD CONSTRAINT "compliance_policy_acceptances_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "compliance_policy_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_consent_records" ADD CONSTRAINT "compliance_consent_records_purposeId_fkey" FOREIGN KEY ("purposeId") REFERENCES "compliance_consent_purposes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_retention_candidates" ADD CONSTRAINT "compliance_retention_candidates_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "compliance_retention_rules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "compliance_retention_job_logs" ADD CONSTRAINT "compliance_retention_job_logs_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "compliance_retention_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

