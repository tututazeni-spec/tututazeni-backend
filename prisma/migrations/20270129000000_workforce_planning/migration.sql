-- CreateEnum
CREATE TYPE "WfpVersionStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'VALIDATED', 'APPROVED', 'ACTIVE', 'ARCHIVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WfpHorizon" AS ENUM ('ANNUAL', 'THREE_YEARS', 'FIVE_YEARS');

-- CreateEnum
CREATE TYPE "WfpPeriodicity" AS ENUM ('MONTHLY', 'QUARTERLY', 'ANNUAL');

-- CreateEnum
CREATE TYPE "WfpForecastMethod" AS ENUM ('MANUAL', 'RATIO', 'TREND', 'COMBINED');

-- CreateEnum
CREATE TYPE "WfpScopeType" AS ENUM ('COMPANY', 'DEPARTMENT', 'LOCATION', 'FUNCTION');

-- CreateEnum
CREATE TYPE "WfpMovementType" AS ENUM ('HIRE', 'EXIT', 'TRANSFER', 'PROMOTION');

-- CreateEnum
CREATE TYPE "WfpNeedReason" AS ENUM ('REPLACEMENT', 'GROWTH', 'NEW_SKILL', 'PROJECT');

-- CreateEnum
CREATE TYPE "WfpNeedOrigin" AS ENUM ('MANAGER', 'PLAN', 'EXIT_FORECAST', 'SKILL_GAP');

-- CreateEnum
CREATE TYPE "WfpNeedStatus" AS ENUM ('DRAFT', 'PROPOSED', 'IN_REVIEW', 'APPROVED', 'CONVERTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WfpNeedAlternative" AS ENUM ('HIRE', 'INTERNAL_TRAINING', 'INTERNAL_MOBILITY', 'OUTSOURCING', 'AUTOMATION');

-- CreateEnum
CREATE TYPE "WfpPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "WfpSkillTrend" AS ENUM ('CRITICAL', 'EMERGING', 'DECLINING', 'STABLE');

-- CreateEnum
CREATE TYPE "WfpSkillStrategy" AS ENUM ('HIRE', 'TRAIN', 'MOBILITY', 'MENTORING', 'EXTERNAL_PARTNER');

-- CreateEnum
CREATE TYPE "WfpSkillScope" AS ENUM ('POSITION', 'DEPARTMENT', 'INITIATIVE');

-- CreateEnum
CREATE TYPE "WfpGapStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'CLOSED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "WfpBudgetCategory" AS ENUM ('BASE_SALARY', 'ALLOWANCES', 'OVERTIME', 'BONUS', 'SOCIAL_CHARGES', 'BENEFITS', 'TRAINING', 'RECRUITMENT', 'HEALTH_SAFETY', 'SEVERANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "WfpLineSource" AS ENUM ('PAYROLL_BASELINE', 'NEW_HIRE', 'EXIT', 'ADJUSTMENT', 'MANUAL');

-- CreateEnum
CREATE TYPE "WfpScenarioType" AS ENUM ('BASELINE', 'EXPANSION', 'REDUCTION', 'REORGANIZATION', 'AUTOMATION', 'OPTIMISTIC', 'PESSIMISTIC', 'CUSTOM');

-- CreateEnum
CREATE TYPE "WfpScenarioStatus" AS ENUM ('DRAFT', 'COMPUTING', 'COMPUTED', 'CHOSEN', 'PROMOTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "WfpApprovalEntity" AS ENUM ('PLAN_VERSION', 'BUDGET', 'NEED', 'SCENARIO');

-- CreateEnum
CREATE TYPE "WfpApprovalDecision" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED', 'RETURNED', 'VALIDATED');

-- CreateEnum
CREATE TYPE "WfpJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "WfpMetricKind" AS ENUM ('VOLUME', 'REVENUE', 'SERVICES', 'PROJECTS', 'QUALITY', 'WORKLOAD');

-- CreateEnum
CREATE TYPE "WfpMetricSource" AS ENUM ('MANUAL', 'CSV', 'API');

-- CreateEnum
CREATE TYPE "WfpExceptionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "WfpSuggestionKind" AS ENUM ('TRAINING', 'PDI_ACTION', 'HIRING', 'MENTORING');

-- CreateEnum
CREATE TYPE "WfpSuggestionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DISMISSED');

-- CreateTable
CREATE TABLE "wfp_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL DEFAULT 'AOA',
    "fiscalYearStartMonth" INTEGER NOT NULL DEFAULT 1,
    "timezone" TEXT NOT NULL DEFAULT 'Africa/Luanda',
    "defaultTurnoverPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "defaultAbsenteeismPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "defaultInflationPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "defaultSalaryAdjustPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "defaultPromotionPct" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "employerChargesPct" DECIMAL(7,4),
    "recruitmentCostPerHire" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "trainingCostPerHire" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "severanceMonthsPerYear" DECIMAL(7,2) NOT NULL DEFAULT 0,
    "defaultHiringLeadDays" INTEGER NOT NULL DEFAULT 60,
    "exchangeRates" JSONB,
    "weeklyHoursPerFte" INTEGER NOT NULL DEFAULT 40,
    "partTimeFtePct" DECIMAL(7,2) NOT NULL DEFAULT 50,
    "aggregateMinGroupSize" INTEGER NOT NULL DEFAULT 5,
    "snapshotAutoEnabled" BOOLEAN NOT NULL DEFAULT true,
    "aiSummariesEnabled" BOOLEAN NOT NULL DEFAULT false,
    "employeeSeesSuccession" BOOLEAN NOT NULL DEFAULT false,
    "retentionMonths" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "horizon" "WfpHorizon" NOT NULL DEFAULT 'ANNUAL',
    "periodicity" "WfpPeriodicity" NOT NULL DEFAULT 'QUARTERLY',
    "scopeType" "WfpScopeType" NOT NULL DEFAULT 'COMPANY',
    "scopeDepartmentId" INTEGER,
    "scopeValue" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "fiscalYear" INTEGER NOT NULL,
    "method" "WfpForecastMethod" NOT NULL DEFAULT 'MANUAL',
    "strategicObjectives" JSONB,
    "description" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_plan_versions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "WfpVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "label" TEXT,
    "factors" JSONB,
    "ratioConfig" JSONB,
    "notes" TEXT,
    "restoredFrom" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_plan_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_position_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "period" TEXT NOT NULL,
    "currentHeadcount" INTEGER NOT NULL DEFAULT 0,
    "plannedHeadcount" INTEGER NOT NULL DEFAULT 0,
    "plannedFte" DECIMAL(10,2),
    "notes" TEXT,

    CONSTRAINT "wfp_position_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_headcount_movements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "period" TEXT NOT NULL,
    "type" "WfpMovementType" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "reason" TEXT,

    CONSTRAINT "wfp_headcount_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_headcount_snapshots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "departmentId" INTEGER,
    "headcount" INTEGER NOT NULL,
    "fte" DECIMAL(10,2) NOT NULL,
    "hires" INTEGER NOT NULL DEFAULT 0,
    "exits" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB,
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_headcount_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_headcount_exceptions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "requisitionId" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "justification" TEXT NOT NULL,
    "status" "WfpExceptionStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" INTEGER NOT NULL,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_headcount_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_hiring_needs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "planVersionId" TEXT,
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "title" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "neededBy" TIMESTAMP(3) NOT NULL,
    "reason" "WfpNeedReason" NOT NULL,
    "origin" "WfpNeedOrigin" NOT NULL DEFAULT 'MANAGER',
    "priority" "WfpPriority" NOT NULL DEFAULT 'MEDIUM',
    "contractType" "ContractType",
    "salaryMin" DECIMAL(16,2),
    "salaryMax" DECIMAL(16,2),
    "estimatedCost" DECIMAL(16,2),
    "status" "WfpNeedStatus" NOT NULL DEFAULT 'DRAFT',
    "alternative" "WfpNeedAlternative" NOT NULL DEFAULT 'HIRE',
    "alternativeNotes" TEXT,
    "justification" TEXT,
    "skillGapItemId" TEXT,
    "requisitionId" TEXT,
    "proposedById" INTEGER NOT NULL,
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_hiring_needs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_approvals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "entityType" "WfpApprovalEntity" NOT NULL,
    "entityId" TEXT NOT NULL,
    "step" INTEGER NOT NULL DEFAULT 0,
    "role" TEXT,
    "decision" "WfpApprovalDecision" NOT NULL,
    "comment" TEXT,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_skill_requirements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planVersionId" TEXT,
    "competencyId" INTEGER NOT NULL,
    "scope" "WfpSkillScope" NOT NULL DEFAULT 'POSITION',
    "positionId" INTEGER,
    "departmentId" INTEGER,
    "initiative" TEXT,
    "requiredLevel" INTEGER NOT NULL DEFAULT 3,
    "requiredCount" INTEGER NOT NULL DEFAULT 1,
    "horizonDate" TIMESTAMP(3) NOT NULL,
    "trend" "WfpSkillTrend" NOT NULL DEFAULT 'STABLE',
    "strategy" "WfpSkillStrategy",
    "strategicImpact" INTEGER NOT NULL DEFAULT 3,
    "acquisitionHard" INTEGER NOT NULL DEFAULT 3,
    "notes" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_skill_requirements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_skill_gap_analyses" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "departmentId" INTEGER,
    "horizonDate" TIMESTAMP(3) NOT NULL,
    "params" JSONB,
    "summary" JSONB,
    "runById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_skill_gap_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_skill_gap_items" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "analysisId" TEXT NOT NULL,
    "competencyId" INTEGER NOT NULL,
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "requiredLevel" INTEGER NOT NULL,
    "requiredCount" INTEGER NOT NULL,
    "availableCount" INTEGER NOT NULL,
    "gap" INTEGER NOT NULL,
    "isCritical" BOOLEAN NOT NULL DEFAULT false,
    "severity" "WfpPriority" NOT NULL DEFAULT 'MEDIUM',
    "strategy" "WfpSkillStrategy",
    "ownerId" INTEGER,
    "dueDate" TIMESTAMP(3),
    "estimatedCost" DECIMAL(16,2),
    "status" "WfpGapStatus" NOT NULL DEFAULT 'OPEN',
    "notes" TEXT,

    CONSTRAINT "wfp_skill_gap_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_hr_budgets" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "status" "WfpVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "isForecast" BOOLEAN NOT NULL DEFAULT false,
    "planVersionId" TEXT,
    "notes" TEXT,
    "restoredFrom" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_hr_budgets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_hr_budget_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "costCenter" TEXT,
    "category" "WfpBudgetCategory" NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" DECIMAL(16,2) NOT NULL,
    "source" "WfpLineSource" NOT NULL DEFAULT 'MANUAL',
    "hiringNeedId" TEXT,
    "note" TEXT,

    CONSTRAINT "wfp_hr_budget_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_cost_assumptions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "budgetId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" DECIMAL(14,6) NOT NULL,
    "note" TEXT,
    "updatedById" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_cost_assumptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_contingency_plans" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "criticalPositionId" INTEGER NOT NULL,
    "interimUserId" INTEGER,
    "actions" TEXT NOT NULL,
    "knowledgeTransfer" TEXT,
    "updatedById" INTEGER NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_contingency_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_scenarios" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT NOT NULL,
    "type" "WfpScenarioType" NOT NULL DEFAULT 'CUSTOM',
    "status" "WfpScenarioStatus" NOT NULL DEFAULT 'DRAFT',
    "description" TEXT,
    "startPeriod" TEXT NOT NULL,
    "horizonMonths" INTEGER NOT NULL DEFAULT 12,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "allowedUserIds" INTEGER[],
    "reorgMoves" JSONB,
    "summary" JSONB,
    "decisionNote" TEXT,
    "chosenById" INTEGER,
    "chosenAt" TIMESTAMP(3),
    "promotedPlanId" TEXT,
    "restoredFrom" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wfp_scenarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_scenario_assumptions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" DECIMAL(14,6) NOT NULL,
    "departmentId" INTEGER,
    "note" TEXT,

    CONSTRAINT "wfp_scenario_assumptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_scenario_results" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scenarioId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "headcount" DECIMAL(12,2) NOT NULL,
    "fte" DECIMAL(12,2) NOT NULL,
    "personnelCost" DECIMAL(18,2) NOT NULL,
    "implementationCost" DECIMAL(18,2) NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_scenario_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_jobs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "entityId" TEXT,
    "status" "WfpJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "result" JSONB,
    "requestedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "wfp_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_productivity_metrics" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "WfpMetricKind" NOT NULL DEFAULT 'VOLUME',
    "unit" TEXT NOT NULL,
    "departmentId" INTEGER,
    "source" "WfpMetricSource" NOT NULL DEFAULT 'MANUAL',
    "periodicity" "WfpPeriodicity" NOT NULL DEFAULT 'MONTHLY',
    "target" DECIMAL(18,2),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_productivity_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_productivity_points" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "metricId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "departmentId" INTEGER,
    "unitKey" TEXT NOT NULL DEFAULT 'ALL',
    "value" DECIMAL(18,2) NOT NULL,
    "source" "WfpMetricSource" NOT NULL DEFAULT 'MANUAL',
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_productivity_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wfp_suggestions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "gapItemId" TEXT,
    "kind" "WfpSuggestionKind" NOT NULL,
    "competencyId" INTEGER,
    "departmentId" INTEGER,
    "targetUserId" INTEGER,
    "courseId" INTEGER,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "status" "WfpSuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" INTEGER NOT NULL,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wfp_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "wfp_settings_tenantId_key" ON "wfp_settings"("tenantId");

-- CreateIndex
CREATE INDEX "wfp_plans_tenantId_fiscalYear_idx" ON "wfp_plans"("tenantId", "fiscalYear");

-- CreateIndex
CREATE INDEX "wfp_plans_tenantId_scopeDepartmentId_idx" ON "wfp_plans"("tenantId", "scopeDepartmentId");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_plans_tenantId_code_key" ON "wfp_plans"("tenantId", "code");

-- CreateIndex
CREATE INDEX "wfp_plan_versions_tenantId_status_idx" ON "wfp_plan_versions"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_plan_versions_planId_version_key" ON "wfp_plan_versions"("planId", "version");

-- CreateIndex
CREATE INDEX "wfp_position_plans_tenantId_versionId_idx" ON "wfp_position_plans"("tenantId", "versionId");

-- CreateIndex
CREATE INDEX "wfp_position_plans_tenantId_departmentId_period_idx" ON "wfp_position_plans"("tenantId", "departmentId", "period");

-- CreateIndex
CREATE INDEX "wfp_headcount_movements_tenantId_versionId_idx" ON "wfp_headcount_movements"("tenantId", "versionId");

-- CreateIndex
CREATE INDEX "wfp_headcount_movements_tenantId_departmentId_period_idx" ON "wfp_headcount_movements"("tenantId", "departmentId", "period");

-- CreateIndex
CREATE INDEX "wfp_headcount_snapshots_tenantId_period_idx" ON "wfp_headcount_snapshots"("tenantId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_headcount_snapshots_tenantId_period_scopeKey_key" ON "wfp_headcount_snapshots"("tenantId", "period", "scopeKey");

-- CreateIndex
CREATE INDEX "wfp_headcount_exceptions_tenantId_status_idx" ON "wfp_headcount_exceptions"("tenantId", "status");

-- CreateIndex
CREATE INDEX "wfp_headcount_exceptions_tenantId_departmentId_idx" ON "wfp_headcount_exceptions"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "wfp_hiring_needs_tenantId_status_idx" ON "wfp_hiring_needs"("tenantId", "status");

-- CreateIndex
CREATE INDEX "wfp_hiring_needs_tenantId_departmentId_idx" ON "wfp_hiring_needs"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "wfp_hiring_needs_tenantId_planVersionId_idx" ON "wfp_hiring_needs"("tenantId", "planVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_hiring_needs_tenantId_code_key" ON "wfp_hiring_needs"("tenantId", "code");

-- CreateIndex
CREATE INDEX "wfp_approvals_tenantId_entityType_entityId_idx" ON "wfp_approvals"("tenantId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "wfp_skill_requirements_tenantId_competencyId_idx" ON "wfp_skill_requirements"("tenantId", "competencyId");

-- CreateIndex
CREATE INDEX "wfp_skill_requirements_tenantId_departmentId_idx" ON "wfp_skill_requirements"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "wfp_skill_requirements_tenantId_positionId_idx" ON "wfp_skill_requirements"("tenantId", "positionId");

-- CreateIndex
CREATE INDEX "wfp_skill_gap_analyses_tenantId_createdAt_idx" ON "wfp_skill_gap_analyses"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "wfp_skill_gap_items_tenantId_analysisId_idx" ON "wfp_skill_gap_items"("tenantId", "analysisId");

-- CreateIndex
CREATE INDEX "wfp_skill_gap_items_tenantId_competencyId_idx" ON "wfp_skill_gap_items"("tenantId", "competencyId");

-- CreateIndex
CREATE INDEX "wfp_hr_budgets_tenantId_fiscalYear_status_idx" ON "wfp_hr_budgets"("tenantId", "fiscalYear", "status");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_hr_budgets_tenantId_rootId_version_key" ON "wfp_hr_budgets"("tenantId", "rootId", "version");

-- CreateIndex
CREATE INDEX "wfp_hr_budget_lines_tenantId_budgetId_idx" ON "wfp_hr_budget_lines"("tenantId", "budgetId");

-- CreateIndex
CREATE INDEX "wfp_hr_budget_lines_tenantId_budgetId_departmentId_month_idx" ON "wfp_hr_budget_lines"("tenantId", "budgetId", "departmentId", "month");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_cost_assumptions_budgetId_key_key" ON "wfp_cost_assumptions"("budgetId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_contingency_plans_criticalPositionId_key" ON "wfp_contingency_plans"("criticalPositionId");

-- CreateIndex
CREATE INDEX "wfp_contingency_plans_tenantId_idx" ON "wfp_contingency_plans"("tenantId");

-- CreateIndex
CREATE INDEX "wfp_scenarios_tenantId_status_idx" ON "wfp_scenarios"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_scenarios_tenantId_code_key" ON "wfp_scenarios"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_scenarios_tenantId_rootId_version_key" ON "wfp_scenarios"("tenantId", "rootId", "version");

-- CreateIndex
CREATE INDEX "wfp_scenario_assumptions_tenantId_scenarioId_idx" ON "wfp_scenario_assumptions"("tenantId", "scenarioId");

-- CreateIndex
CREATE INDEX "wfp_scenario_results_tenantId_scenarioId_period_idx" ON "wfp_scenario_results"("tenantId", "scenarioId", "period");

-- CreateIndex
CREATE INDEX "wfp_jobs_tenantId_type_createdAt_idx" ON "wfp_jobs"("tenantId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "wfp_productivity_metrics_tenantId_kind_idx" ON "wfp_productivity_metrics"("tenantId", "kind");

-- CreateIndex
CREATE INDEX "wfp_productivity_points_tenantId_period_idx" ON "wfp_productivity_points"("tenantId", "period");

-- CreateIndex
CREATE UNIQUE INDEX "wfp_productivity_points_metricId_period_unitKey_key" ON "wfp_productivity_points"("metricId", "period", "unitKey");

-- CreateIndex
CREATE INDEX "wfp_suggestions_tenantId_status_idx" ON "wfp_suggestions"("tenantId", "status");

-- CreateIndex
CREATE INDEX "wfp_suggestions_tenantId_gapItemId_idx" ON "wfp_suggestions"("tenantId", "gapItemId");

-- AddForeignKey
ALTER TABLE "wfp_plan_versions" ADD CONSTRAINT "wfp_plan_versions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "wfp_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_position_plans" ADD CONSTRAINT "wfp_position_plans_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "wfp_plan_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_headcount_movements" ADD CONSTRAINT "wfp_headcount_movements_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "wfp_plan_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_skill_gap_items" ADD CONSTRAINT "wfp_skill_gap_items_analysisId_fkey" FOREIGN KEY ("analysisId") REFERENCES "wfp_skill_gap_analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_hr_budget_lines" ADD CONSTRAINT "wfp_hr_budget_lines_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "wfp_hr_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_cost_assumptions" ADD CONSTRAINT "wfp_cost_assumptions_budgetId_fkey" FOREIGN KEY ("budgetId") REFERENCES "wfp_hr_budgets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_scenario_assumptions" ADD CONSTRAINT "wfp_scenario_assumptions_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "wfp_scenarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_scenario_results" ADD CONSTRAINT "wfp_scenario_results_scenarioId_fkey" FOREIGN KEY ("scenarioId") REFERENCES "wfp_scenarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wfp_productivity_points" ADD CONSTRAINT "wfp_productivity_points_metricId_fkey" FOREIGN KEY ("metricId") REFERENCES "wfp_productivity_metrics"("id") ON DELETE CASCADE ON UPDATE CASCADE;

