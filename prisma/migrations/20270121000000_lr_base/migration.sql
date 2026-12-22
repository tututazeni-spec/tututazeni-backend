-- Módulo 11 — Relações Laborais (Fase 1): definições, catálogos e acesso por caso. Aditiva.

-- CreateEnum
CREATE TYPE "LrDeadlineMode" AS ENUM ('CALENDAR_DAYS', 'BUSINESS_DAYS');
CREATE TYPE "LrSeverity" AS ENUM ('LIGHT', 'SERIOUS', 'VERY_SERIOUS');
CREATE TYPE "LrSanctionKind" AS ENUM ('WARNING', 'REPRIMAND', 'SUSPENSION', 'FINANCIAL', 'TERMINATION', 'OTHER');
CREATE TYPE "LrCaseType" AS ENUM ('RELATION', 'OCCURRENCE', 'DISCIPLINARY', 'COMPLAINT', 'CONFLICT', 'UNION_MATTER', 'LEGAL_CASE');
CREATE TYPE "LrCaseRole" AS ENUM ('OWNER', 'INSTRUCTOR', 'DECISION_MAKER', 'LEGAL', 'CHANNEL_MANAGER', 'MEDIATOR', 'PARTY', 'REVIEWER', 'OBSERVER');

-- CreateTable
CREATE TABLE "lr_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "unionModuleEnabled" BOOLEAN NOT NULL DEFAULT false,
    "anonymousChannelEnabled" BOOLEAN NOT NULL DEFAULT true,
    "deadlineMode" "LrDeadlineMode" NOT NULL DEFAULT 'CALENDAR_DAYS',
    "reminderDaysBeforeDue" INTEGER NOT NULL DEFAULT 3,
    "preliminaryAnalysisDays" INTEGER,
    "chargeResponseDays" INTEGER,
    "decisionDays" INTEGER,
    "appealDays" INTEGER,
    "prescriptionDays" INTEGER,
    "recidivismRelevanceMonths" INTEGER,
    "complaintAckDays" INTEGER,
    "complaintConclusionDays" INTEGER,
    "aggregateMinGroupSize" INTEGER NOT NULL DEFAULT 5,
    "retentionMonths" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_infraction_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "severity" "LrSeverity" NOT NULL DEFAULT 'LIGHT',
    "prescriptionDays" INTEGER,
    "legalBasis" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_infraction_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_sanction_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "kind" "LrSanctionKind" NOT NULL DEFAULT 'WARNING',
    "maxDurationDays" INTEGER,
    "relevanceMonths" INTEGER,
    "generatesPayrollProposal" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_sanction_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_case_access" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "caseType" "LrCaseType" NOT NULL,
    "caseId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" "LrCaseRole" NOT NULL,
    "reason" TEXT NOT NULL,
    "grantedById" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lr_case_access_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lr_settings_tenantId_key" ON "lr_settings"("tenantId");
CREATE UNIQUE INDEX "lr_infraction_types_tenantId_code_key" ON "lr_infraction_types"("tenantId", "code");
CREATE INDEX "lr_infraction_types_tenantId_isActive_idx" ON "lr_infraction_types"("tenantId", "isActive");
CREATE UNIQUE INDEX "lr_sanction_types_tenantId_code_key" ON "lr_sanction_types"("tenantId", "code");
CREATE INDEX "lr_sanction_types_tenantId_isActive_idx" ON "lr_sanction_types"("tenantId", "isActive");
CREATE INDEX "lr_case_access_tenantId_caseType_caseId_idx" ON "lr_case_access"("tenantId", "caseType", "caseId");
CREATE INDEX "lr_case_access_tenantId_userId_revokedAt_idx" ON "lr_case_access"("tenantId", "userId", "revokedAt");
