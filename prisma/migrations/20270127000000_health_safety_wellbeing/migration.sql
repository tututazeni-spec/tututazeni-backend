-- Módulo 10 — Saúde, Segurança e Bem-estar (docs/saude-seguranca-bem-estar.md). Aditiva.

-- CreateEnum
CREATE TYPE "HsStaffRole" AS ENUM ('OCCUPATIONAL_DOCTOR', 'SAFETY_TECHNICIAN', 'COMMITTEE_MEMBER');
CREATE TYPE "HsFitnessResult" AS ENUM ('FIT', 'FIT_WITH_RESTRICTIONS', 'TEMP_UNFIT', 'UNFIT');
CREATE TYPE "HsExamKind" AS ENUM ('ADMISSION', 'PERIODIC', 'RETURN_TO_WORK', 'ROLE_CHANGE', 'DISMISSAL', 'RISK_SPECIFIC');
CREATE TYPE "HsExamStatus" AS ENUM ('SCHEDULED', 'DONE', 'MISSED', 'CANCELLED');
CREATE TYPE "HsRiskCategory" AS ENUM ('PHYSICAL', 'CHEMICAL', 'BIOLOGICAL', 'ERGONOMIC', 'PSYCHOSOCIAL', 'MECHANICAL', 'ELECTRICAL', 'FIRE', 'OTHER');
CREATE TYPE "HsRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE "HsControlHierarchy" AS ENUM ('ELIMINATE', 'SUBSTITUTE', 'ENGINEERING', 'ADMINISTRATIVE', 'PPE');
CREATE TYPE "HsActionStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE', 'VERIFIED', 'CANCELLED');
CREATE TYPE "HsPolicyKind" AS ENUM ('POLICY', 'PROCEDURE', 'EMERGENCY_PLAN');
CREATE TYPE "HsPolicyStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');
CREATE TYPE "HsInspectionStatus" AS ENUM ('PLANNED', 'DONE', 'CANCELLED');
CREATE TYPE "HsIncidentKind" AS ENUM ('LOST_TIME_ACCIDENT', 'NO_LOST_TIME_ACCIDENT', 'NEAR_MISS', 'HAZARD', 'SUSPECTED_OCCUPATIONAL_DISEASE', 'COMMUTING_ACCIDENT');
CREATE TYPE "HsIncidentStatus" AS ENUM ('REPORTED', 'UNDER_ANALYSIS', 'INVESTIGATING', 'ACTIONS_IN_PROGRESS', 'CLOSED');
CREATE TYPE "HsIncidentPersonRole" AS ENUM ('INJURED', 'WITNESS', 'INVOLVED');
CREATE TYPE "HsInvestigationMethod" AS ENUM ('FIVE_WHYS', 'FISHBONE', 'STRUCTURED');
CREATE TYPE "HsCauseLevel" AS ENUM ('IMMEDIATE', 'ROOT');
CREATE TYPE "HsCauseFactor" AS ENUM ('HUMAN', 'TECHNICAL', 'ORGANIZATIONAL');
CREATE TYPE "HsNotificationStatus" AS ENUM ('PENDING', 'SENT', 'ACKNOWLEDGED');
CREATE TYPE "HsSickLeaveStatus" AS ENUM ('NONE', 'ON_LEAVE', 'RETURNED');
CREATE TYPE "HsPpeCategory" AS ENUM ('HEAD', 'EYES', 'HEARING', 'RESPIRATORY', 'HANDS', 'FEET', 'FALL', 'CLOTHING', 'OTHER');
CREATE TYPE "HsPpeAssignmentStatus" AS ENUM ('ACTIVE', 'RETURNED', 'REPLACED', 'LOST');
CREATE TYPE "HsPpeInspectionResult" AS ENUM ('OK', 'REPLACE', 'FAIL');
CREATE TYPE "HsWellbeingCategory" AS ENUM ('PHYSICAL_ACTIVITY', 'NUTRITION', 'MENTAL_HEALTH', 'STRESS', 'ERGONOMICS', 'PREVENTION', 'FAMILY_SUPPORT');
CREATE TYPE "HsWellbeingStatus" AS ENUM ('PLANNED', 'ACTIVE', 'FINISHED', 'CANCELLED');
CREATE TYPE "HsEnrollmentStatus" AS ENUM ('ENROLLED', 'ATTENDED', 'NO_SHOW', 'CANCELLED');
CREATE TYPE "HsSupportStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'CLOSED');
CREATE TYPE "HsSurveyStatus" AS ENUM ('DRAFT', 'OPEN', 'CLOSED');

-- CreateTable
CREATE TABLE "hs_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "expiryAlertDays" INTEGER[] DEFAULT ARRAY[30, 15, 7]::INTEGER[],
    "riskScaleSize" INTEGER NOT NULL DEFAULT 5,
    "riskMediumFrom" INTEGER,
    "riskHighFrom" INTEGER,
    "riskCriticalFrom" INTEGER,
    "frequencyRateBase" INTEGER NOT NULL DEFAULT 1000000,
    "severityRateBase" INTEGER NOT NULL DEFAULT 1000,
    "estimatedHoursPerWorkerMonth" INTEGER,
    "wellbeingMinGroupSize" INTEGER NOT NULL DEFAULT 5,
    "blockUntrainedAssignment" BOOLEAN NOT NULL DEFAULT false,
    "requireHealthConsent" BOOLEAN NOT NULL DEFAULT true,
    "retentionMonths" INTEGER,
    "kpiTargets" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_staff" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" "HsStaffRole" NOT NULL,
    "licenceNo" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_staff_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_providers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "contactName" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "contractRef" TEXT,
    "contractEnd" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_providers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_occupational_records" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "fitness" "HsFitnessResult",
    "lastExamAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "nextDueAt" TIMESTAMP(3),
    "genericRestrictions" TEXT,
    "restrictionsUntil" TIMESTAMP(3),
    "returnToWorkPending" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_occupational_records_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_fitness_certificates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "kind" "HsExamKind" NOT NULL,
    "result" "HsFitnessResult" NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3),
    "genericRestrictions" TEXT,
    "doctorId" INTEGER NOT NULL,
    "providerId" TEXT,
    "scheduleId" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_fitness_certificates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_clinical_consultations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "doctorId" INTEGER NOT NULL,
    "consultedAt" TIMESTAMP(3) NOT NULL,
    "notesEnc" TEXT NOT NULL,
    "referral" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_clinical_consultations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_exam_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "HsExamKind" NOT NULL,
    "periodicityMonths" INTEGER,
    "positionIds" INTEGER[],
    "riskCategories" "HsRiskCategory"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_exam_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_exam_schedules" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "examTypeId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "providerId" TEXT,
    "status" "HsExamStatus" NOT NULL DEFAULT 'SCHEDULED',
    "fitness" "HsFitnessResult",
    "completedAt" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "rescheduledFromId" TEXT,
    "reminderSentAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_exam_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_exam_results" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "summaryEnc" TEXT,
    "fileId" TEXT,
    "recordedBy" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_exam_results_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_safety_policies" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "HsPolicyKind" NOT NULL DEFAULT 'POLICY',
    "category" TEXT,
    "status" "HsPolicyStatus" NOT NULL DEFAULT 'DRAFT',
    "departmentIds" INTEGER[],
    "positionIds" INTEGER[],
    "location" TEXT,
    "ownerId" INTEGER,
    "reviewDate" TIMESTAMP(3),
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_safety_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_safety_policy_versions" (
    "id" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "fileId" TEXT,
    "changeNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_safety_policy_versions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_policy_acknowledgements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "policyId" TEXT NOT NULL,
    "versionId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_policy_acknowledgements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_safety_meetings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "heldAt" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "attendeeIds" INTEGER[],
    "minutes" TEXT NOT NULL,
    "decisions" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_safety_meetings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_emergency_equipment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "reference" TEXT,
    "lastCheckAt" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_emergency_equipment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_inspections" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "location" TEXT,
    "departmentId" INTEGER,
    "plannedAt" TIMESTAMP(3) NOT NULL,
    "performedAt" TIMESTAMP(3),
    "inspectorId" INTEGER NOT NULL,
    "status" "HsInspectionStatus" NOT NULL DEFAULT 'PLANNED',
    "checklist" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_inspections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_inspection_findings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "severity" "HsRiskLevel" NOT NULL DEFAULT 'MEDIUM',
    "closedAt" TIMESTAMP(3),
    "hazardId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_inspection_findings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_notifiable_entities" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "deadlineHours" INTEGER,
    "incidentKinds" "HsIncidentKind"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_notifiable_entities_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_incidents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "kind" "HsIncidentKind" NOT NULL,
    "status" "HsIncidentStatus" NOT NULL DEFAULT 'REPORTED',
    "severity" "HsRiskLevel" NOT NULL DEFAULT 'LOW',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "departmentId" INTEGER,
    "description" TEXT NOT NULL,
    "immediateMeasures" TEXT,
    "equipment" TEXT,
    "activity" TEXT,
    "injuryNature" TEXT,
    "bodyPart" TEXT,
    "materialAgent" TEXT,
    "lostDays" INTEGER NOT NULL DEFAULT 0,
    "cost" DECIMAL(14,2),
    "photoFileIds" TEXT[],
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "sickLeave" "HsSickLeaveStatus" NOT NULL DEFAULT 'NONE',
    "returnedAt" TIMESTAMP(3),
    "restrictionsNote" TEXT,
    "reportedById" INTEGER NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_incidents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_incident_people" (
    "id" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "role" "HsIncidentPersonRole" NOT NULL,
    "userId" INTEGER,
    "externalName" TEXT,
    "statement" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_incident_people_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_investigations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "responsibleId" INTEGER NOT NULL,
    "teamIds" INTEGER[],
    "dueAt" TIMESTAMP(3),
    "method" "HsInvestigationMethod" NOT NULL DEFAULT 'FIVE_WHYS',
    "summary" TEXT,
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_investigations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_root_causes" (
    "id" TEXT NOT NULL,
    "investigationId" TEXT NOT NULL,
    "level" "HsCauseLevel" NOT NULL,
    "factor" "HsCauseFactor" NOT NULL,
    "description" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_root_causes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_corrective_actions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" TEXT,
    "findingId" TEXT,
    "hazardId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "responsibleId" INTEGER NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" "HsActionStatus" NOT NULL DEFAULT 'OPEN',
    "completedAt" TIMESTAMP(3),
    "evidenceFileId" TEXT,
    "evidenceNote" TEXT,
    "effectivenessVerifiedAt" TIMESTAMP(3),
    "effectivenessNote" TEXT,
    "overdueNotifiedAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_corrective_actions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_incident_notifications" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "status" "HsNotificationStatus" NOT NULL DEFAULT 'PENDING',
    "reference" TEXT,
    "proofFileId" TEXT,
    "alertedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_incident_notifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_risk_assessments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "activity" TEXT,
    "location" TEXT,
    "departmentId" INTEGER,
    "positionIds" INTEGER[],
    "version" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "assessedAt" TIMESTAMP(3) NOT NULL,
    "nextReviewAt" TIMESTAMP(3),
    "assessorId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_risk_assessments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_hazards" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "HsRiskCategory" NOT NULL,
    "exposedCount" INTEGER NOT NULL DEFAULT 0,
    "inherentProb" INTEGER NOT NULL,
    "inherentSev" INTEGER NOT NULL,
    "inherentScore" INTEGER NOT NULL,
    "inherentLevel" "HsRiskLevel" NOT NULL,
    "residualProb" INTEGER,
    "residualSev" INTEGER,
    "residualScore" INTEGER,
    "residualLevel" "HsRiskLevel",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_hazards_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_risk_control_measures" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "hazardId" TEXT NOT NULL,
    "hierarchy" "HsControlHierarchy" NOT NULL,
    "description" TEXT NOT NULL,
    "responsibleId" INTEGER,
    "dueAt" TIMESTAMP(3),
    "status" "HsActionStatus" NOT NULL DEFAULT 'OPEN',
    "cost" DECIMAL(14,2),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_risk_control_measures_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_risk_revisions" (
    "id" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_risk_revisions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_ppe_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "HsPpeCategory" NOT NULL,
    "standards" TEXT,
    "lifeMonths" INTEGER,
    "inspectionMonths" INTEGER,
    "sizes" TEXT[],
    "supplier" TEXT,
    "unitCost" DECIMAL(14,2),
    "positionIds" INTEGER[],
    "riskCategories" "HsRiskCategory"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_ppe_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_ppe_stock" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "typeId" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "minQuantity" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_ppe_stock_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_ppe_stock_movements" (
    "id" TEXT NOT NULL,
    "stockId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_ppe_stock_movements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_ppe_assignments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "typeId" TEXT NOT NULL,
    "stockId" TEXT,
    "size" TEXT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "status" "HsPpeAssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "returnedAt" TIMESTAMP(3),
    "returnReason" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "unitCost" DECIMAL(14,2),
    "costCenter" TEXT,
    "assignedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_ppe_assignments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_ppe_inspections" (
    "id" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "inspectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "inspectorId" INTEGER NOT NULL,
    "result" "HsPpeInspectionResult" NOT NULL,
    "note" TEXT,
    "nextDueAt" TIMESTAMP(3),
    CONSTRAINT "hs_ppe_inspections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_training_requirements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "courseId" INTEGER,
    "trainingId" INTEGER,
    "positionIds" INTEGER[],
    "departmentIds" INTEGER[],
    "riskCategories" "HsRiskCategory"[],
    "location" TEXT,
    "validityMonths" INTEGER,
    "blocksAssignment" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_training_requirements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_external_trainings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requirementId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "entityName" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL,
    "validUntil" TIMESTAMP(3),
    "hours" DECIMAL(8,2),
    "fileId" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_external_trainings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_wellbeing_programs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" "HsWellbeingCategory" NOT NULL,
    "description" TEXT,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3),
    "responsibleId" INTEGER,
    "capacity" INTEGER,
    "budget" DECIMAL(14,2),
    "location" TEXT,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "isCampaign" BOOLEAN NOT NULL DEFAULT false,
    "status" "HsWellbeingStatus" NOT NULL DEFAULT 'PLANNED',
    "eventId" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_wellbeing_programs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_wellbeing_enrollments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "HsEnrollmentStatus" NOT NULL DEFAULT 'ENROLLED',
    "feedbackScore" INTEGER,
    "feedbackText" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_wellbeing_enrollments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_wellbeing_surveys" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "questions" JSONB NOT NULL,
    "status" "HsSurveyStatus" NOT NULL DEFAULT 'DRAFT',
    "opensAt" TIMESTAMP(3),
    "closesAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_wellbeing_surveys_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_survey_responses" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "departmentId" INTEGER,
    "answers" JSONB NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_survey_responses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_survey_participations" (
    "id" TEXT NOT NULL,
    "surveyId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_survey_participations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_support_requests" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "status" "HsSupportStatus" NOT NULL DEFAULT 'OPEN',
    "messageEnc" TEXT NOT NULL,
    "assignedToId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_support_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_kpi_snapshots" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "values" JSONB NOT NULL,
    "closedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_kpi_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hs_settings_tenantId_key" ON "hs_settings"("tenantId");
CREATE UNIQUE INDEX "hs_staff_tenantId_userId_role_key" ON "hs_staff"("tenantId", "userId", "role");
CREATE INDEX "hs_staff_tenantId_role_isActive_idx" ON "hs_staff"("tenantId", "role", "isActive");
CREATE INDEX "hs_providers_tenantId_isActive_idx" ON "hs_providers"("tenantId", "isActive");
CREATE UNIQUE INDEX "hs_occupational_records_tenantId_userId_key" ON "hs_occupational_records"("tenantId", "userId");
CREATE INDEX "hs_occupational_records_tenantId_fitness_idx" ON "hs_occupational_records"("tenantId", "fitness");
CREATE INDEX "hs_occupational_records_tenantId_nextDueAt_idx" ON "hs_occupational_records"("tenantId", "nextDueAt");
CREATE UNIQUE INDEX "hs_fitness_certificates_tenantId_seq_key" ON "hs_fitness_certificates"("tenantId", "seq");
CREATE INDEX "hs_fitness_certificates_tenantId_userId_issuedAt_idx" ON "hs_fitness_certificates"("tenantId", "userId", "issuedAt");
CREATE INDEX "hs_clinical_consultations_tenantId_userId_consultedAt_idx" ON "hs_clinical_consultations"("tenantId", "userId", "consultedAt");
CREATE UNIQUE INDEX "hs_exam_types_tenantId_code_key" ON "hs_exam_types"("tenantId", "code");
CREATE INDEX "hs_exam_types_tenantId_isActive_idx" ON "hs_exam_types"("tenantId", "isActive");
CREATE INDEX "hs_exam_schedules_tenantId_status_scheduledAt_idx" ON "hs_exam_schedules"("tenantId", "status", "scheduledAt");
CREATE INDEX "hs_exam_schedules_tenantId_userId_idx" ON "hs_exam_schedules"("tenantId", "userId");
CREATE UNIQUE INDEX "hs_exam_results_scheduleId_key" ON "hs_exam_results"("scheduleId");
CREATE INDEX "hs_exam_results_tenantId_userId_idx" ON "hs_exam_results"("tenantId", "userId");
CREATE UNIQUE INDEX "hs_safety_policies_tenantId_code_key" ON "hs_safety_policies"("tenantId", "code");
CREATE INDEX "hs_safety_policies_tenantId_status_idx" ON "hs_safety_policies"("tenantId", "status");
CREATE UNIQUE INDEX "hs_safety_policy_versions_policyId_version_key" ON "hs_safety_policy_versions"("policyId", "version");
CREATE UNIQUE INDEX "hs_policy_acknowledgements_versionId_userId_key" ON "hs_policy_acknowledgements"("versionId", "userId");
CREATE INDEX "hs_policy_acknowledgements_tenantId_policyId_idx" ON "hs_policy_acknowledgements"("tenantId", "policyId");
CREATE INDEX "hs_policy_acknowledgements_tenantId_userId_idx" ON "hs_policy_acknowledgements"("tenantId", "userId");
CREATE INDEX "hs_safety_meetings_tenantId_heldAt_idx" ON "hs_safety_meetings"("tenantId", "heldAt");
CREATE INDEX "hs_emergency_equipment_tenantId_nextCheckAt_idx" ON "hs_emergency_equipment"("tenantId", "nextCheckAt");
CREATE UNIQUE INDEX "hs_inspections_tenantId_seq_key" ON "hs_inspections"("tenantId", "seq");
CREATE INDEX "hs_inspections_tenantId_status_plannedAt_idx" ON "hs_inspections"("tenantId", "status", "plannedAt");
CREATE INDEX "hs_inspection_findings_tenantId_closedAt_idx" ON "hs_inspection_findings"("tenantId", "closedAt");
CREATE INDEX "hs_notifiable_entities_tenantId_isActive_idx" ON "hs_notifiable_entities"("tenantId", "isActive");
CREATE UNIQUE INDEX "hs_incidents_tenantId_seq_key" ON "hs_incidents"("tenantId", "seq");
CREATE INDEX "hs_incidents_tenantId_status_idx" ON "hs_incidents"("tenantId", "status");
CREATE INDEX "hs_incidents_tenantId_occurredAt_idx" ON "hs_incidents"("tenantId", "occurredAt");
CREATE INDEX "hs_incidents_tenantId_departmentId_idx" ON "hs_incidents"("tenantId", "departmentId");
CREATE INDEX "hs_incident_people_incidentId_idx" ON "hs_incident_people"("incidentId");
CREATE INDEX "hs_incident_people_userId_idx" ON "hs_incident_people"("userId");
CREATE UNIQUE INDEX "hs_investigations_incidentId_key" ON "hs_investigations"("incidentId");
CREATE INDEX "hs_root_causes_investigationId_idx" ON "hs_root_causes"("investigationId");
CREATE INDEX "hs_corrective_actions_tenantId_status_dueAt_idx" ON "hs_corrective_actions"("tenantId", "status", "dueAt");
CREATE INDEX "hs_corrective_actions_incidentId_idx" ON "hs_corrective_actions"("incidentId");
CREATE UNIQUE INDEX "hs_incident_notifications_incidentId_entityId_key" ON "hs_incident_notifications"("incidentId", "entityId");
CREATE INDEX "hs_incident_notifications_tenantId_status_dueAt_idx" ON "hs_incident_notifications"("tenantId", "status", "dueAt");
CREATE INDEX "hs_risk_assessments_tenantId_isActive_idx" ON "hs_risk_assessments"("tenantId", "isActive");
CREATE INDEX "hs_risk_assessments_tenantId_departmentId_idx" ON "hs_risk_assessments"("tenantId", "departmentId");
CREATE INDEX "hs_hazards_tenantId_inherentLevel_idx" ON "hs_hazards"("tenantId", "inherentLevel");
CREATE INDEX "hs_hazards_assessmentId_idx" ON "hs_hazards"("assessmentId");
CREATE INDEX "hs_risk_control_measures_tenantId_status_dueAt_idx" ON "hs_risk_control_measures"("tenantId", "status", "dueAt");
CREATE INDEX "hs_risk_control_measures_hazardId_idx" ON "hs_risk_control_measures"("hazardId");
CREATE UNIQUE INDEX "hs_risk_revisions_assessmentId_version_key" ON "hs_risk_revisions"("assessmentId", "version");
CREATE UNIQUE INDEX "hs_ppe_types_tenantId_code_key" ON "hs_ppe_types"("tenantId", "code");
CREATE INDEX "hs_ppe_types_tenantId_isActive_idx" ON "hs_ppe_types"("tenantId", "isActive");
CREATE UNIQUE INDEX "hs_ppe_stock_tenantId_typeId_location_key" ON "hs_ppe_stock"("tenantId", "typeId", "location");
CREATE INDEX "hs_ppe_stock_movements_stockId_createdAt_idx" ON "hs_ppe_stock_movements"("stockId", "createdAt");
CREATE INDEX "hs_ppe_assignments_tenantId_userId_status_idx" ON "hs_ppe_assignments"("tenantId", "userId", "status");
CREATE INDEX "hs_ppe_assignments_tenantId_status_expiresAt_idx" ON "hs_ppe_assignments"("tenantId", "status", "expiresAt");
CREATE INDEX "hs_ppe_inspections_assignmentId_inspectedAt_idx" ON "hs_ppe_inspections"("assignmentId", "inspectedAt");
CREATE INDEX "hs_training_requirements_tenantId_isActive_idx" ON "hs_training_requirements"("tenantId", "isActive");
CREATE INDEX "hs_external_trainings_tenantId_userId_idx" ON "hs_external_trainings"("tenantId", "userId");
CREATE INDEX "hs_external_trainings_requirementId_idx" ON "hs_external_trainings"("requirementId");
CREATE INDEX "hs_wellbeing_programs_tenantId_status_idx" ON "hs_wellbeing_programs"("tenantId", "status");
CREATE UNIQUE INDEX "hs_wellbeing_enrollments_programId_userId_key" ON "hs_wellbeing_enrollments"("programId", "userId");
CREATE INDEX "hs_wellbeing_enrollments_tenantId_userId_idx" ON "hs_wellbeing_enrollments"("tenantId", "userId");
CREATE INDEX "hs_wellbeing_surveys_tenantId_status_idx" ON "hs_wellbeing_surveys"("tenantId", "status");
CREATE INDEX "hs_survey_responses_surveyId_departmentId_idx" ON "hs_survey_responses"("surveyId", "departmentId");
CREATE UNIQUE INDEX "hs_survey_participations_surveyId_userId_key" ON "hs_survey_participations"("surveyId", "userId");
CREATE INDEX "hs_support_requests_tenantId_status_idx" ON "hs_support_requests"("tenantId", "status");
CREATE INDEX "hs_support_requests_tenantId_userId_idx" ON "hs_support_requests"("tenantId", "userId");
CREATE UNIQUE INDEX "hs_kpi_snapshots_tenantId_period_key" ON "hs_kpi_snapshots"("tenantId", "period");

-- AddForeignKey
ALTER TABLE "hs_exam_schedules" ADD CONSTRAINT "hs_exam_schedules_examTypeId_fkey" FOREIGN KEY ("examTypeId") REFERENCES "hs_exam_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hs_exam_results" ADD CONSTRAINT "hs_exam_results_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "hs_exam_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_safety_policy_versions" ADD CONSTRAINT "hs_safety_policy_versions_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "hs_safety_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_policy_acknowledgements" ADD CONSTRAINT "hs_policy_acknowledgements_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "hs_safety_policy_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_inspection_findings" ADD CONSTRAINT "hs_inspection_findings_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "hs_inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_incident_people" ADD CONSTRAINT "hs_incident_people_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "hs_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_investigations" ADD CONSTRAINT "hs_investigations_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "hs_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_root_causes" ADD CONSTRAINT "hs_root_causes_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "hs_investigations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_corrective_actions" ADD CONSTRAINT "hs_corrective_actions_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "hs_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_corrective_actions" ADD CONSTRAINT "hs_corrective_actions_findingId_fkey" FOREIGN KEY ("findingId") REFERENCES "hs_inspection_findings"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "hs_incident_notifications" ADD CONSTRAINT "hs_incident_notifications_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "hs_incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_incident_notifications" ADD CONSTRAINT "hs_incident_notifications_entityId_fkey" FOREIGN KEY ("entityId") REFERENCES "hs_notifiable_entities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hs_hazards" ADD CONSTRAINT "hs_hazards_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "hs_risk_assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_risk_control_measures" ADD CONSTRAINT "hs_risk_control_measures_hazardId_fkey" FOREIGN KEY ("hazardId") REFERENCES "hs_hazards"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_risk_revisions" ADD CONSTRAINT "hs_risk_revisions_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "hs_risk_assessments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_ppe_stock" ADD CONSTRAINT "hs_ppe_stock_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "hs_ppe_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_ppe_stock_movements" ADD CONSTRAINT "hs_ppe_stock_movements_stockId_fkey" FOREIGN KEY ("stockId") REFERENCES "hs_ppe_stock"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_ppe_assignments" ADD CONSTRAINT "hs_ppe_assignments_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "hs_ppe_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hs_ppe_inspections" ADD CONSTRAINT "hs_ppe_inspections_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "hs_ppe_assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_external_trainings" ADD CONSTRAINT "hs_external_trainings_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "hs_training_requirements"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_wellbeing_enrollments" ADD CONSTRAINT "hs_wellbeing_enrollments_programId_fkey" FOREIGN KEY ("programId") REFERENCES "hs_wellbeing_programs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_survey_responses" ADD CONSTRAINT "hs_survey_responses_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "hs_wellbeing_surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_survey_participations" ADD CONSTRAINT "hs_survey_participations_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "hs_wellbeing_surveys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
