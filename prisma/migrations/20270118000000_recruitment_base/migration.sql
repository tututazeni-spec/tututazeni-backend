-- CreateEnum
CREATE TYPE "RecruitmentRequisitionReason" AS ENUM ('REPLACEMENT', 'HEADCOUNT_INCREASE', 'NEW_POSITION');

-- CreateEnum
CREATE TYPE "RecruitmentPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'URGENT');

-- CreateEnum
CREATE TYPE "RecruitmentRequisitionStatus" AS ENUM ('DRAFT', 'IN_APPROVAL', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecruitmentApprovalRole" AS ENUM ('MANAGER', 'HR', 'FINANCE', 'DIRECTION');

-- CreateEnum
CREATE TYPE "RecruitmentApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "RecruitmentVacancyStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'PAUSED', 'CLOSED', 'FILLED');

-- CreateEnum
CREATE TYPE "RecruitmentVacancyVisibility" AS ENUM ('INTERNAL', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "RecruitmentChannelType" AS ENUM ('CAREERS_PORTAL', 'JOB_BOARD', 'SOCIAL', 'AGENCY', 'REFERRAL', 'OTHER');

-- CreateEnum
CREATE TYPE "RecruitmentSource" AS ENUM ('PORTAL', 'REFERRAL', 'HEADHUNTER', 'SOCIAL', 'AGENCY', 'JOB_BOARD', 'INTERNAL', 'SPONTANEOUS', 'MANUAL', 'OTHER');

-- CreateEnum
CREATE TYPE "RecruitmentDocumentType" AS ENUM ('CV', 'COVER_LETTER', 'PORTFOLIO', 'CRIMINAL_RECORD', 'ID_DOCUMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "RecruitmentApplicationStatus" AS ENUM ('ACTIVE', 'HIRED', 'REJECTED', 'WITHDRAWN', 'TALENT_POOL');

-- CreateEnum
CREATE TYPE "RecruitmentStageKind" AS ENUM ('NEW', 'SCREENING', 'HR_INTERVIEW', 'TEST', 'MANAGER_INTERVIEW', 'OFFER', 'HIRED', 'CUSTOM');

-- CreateEnum
CREATE TYPE "RecruitmentScreeningStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "RecruitmentInterviewType" AS ENUM ('HR', 'TECHNICAL', 'MANAGER', 'PANEL');

-- CreateEnum
CREATE TYPE "RecruitmentInterviewMode" AS ENUM ('ONSITE', 'ZOOM', 'TEAMS', 'PHONE', 'OTHER');

-- CreateEnum
CREATE TYPE "RecruitmentInterviewStatus" AS ENUM ('SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW');

-- CreateEnum
CREATE TYPE "RecruitmentRecommendation" AS ENUM ('ADVANCE', 'MAYBE', 'NO_ADVANCE');

-- CreateEnum
CREATE TYPE "RecruitmentAssessmentType" AS ENUM ('TECHNICAL', 'PSYCHOMETRIC', 'BEHAVIORAL', 'LANGUAGE', 'APTITUDE');

-- CreateEnum
CREATE TYPE "RecruitmentAssessmentStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "RecruitmentInviteStatus" AS ENUM ('PENDING', 'STARTED', 'SUBMITTED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecruitmentPoolKind" AS ENUM ('AREA', 'SKILL', 'PROJECT');

-- CreateEnum
CREATE TYPE "RecruitmentPoolEntrySource" AS ENUM ('MANUAL', 'AUTO_REJECTED', 'SPONTANEOUS', 'END_OF_PROCESS', 'REFERRAL', 'INTERNAL');

-- CreateEnum
CREATE TYPE "RecruitmentReferralStatus" AS ENUM ('SUBMITTED', 'IN_REVIEW', 'HIRED', 'NOT_HIRED');

-- CreateEnum
CREATE TYPE "RecruitmentOfferStatus" AS ENUM ('DRAFT', 'IN_APPROVAL', 'APPROVED', 'SENT', 'NEGOTIATING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecruitmentNegotiationParty" AS ENUM ('COMPANY', 'CANDIDATE');

-- CreateEnum
CREATE TYPE "RecruitmentCheckKind" AS ENUM ('PROFESSIONAL_REFERENCE', 'IDENTITY', 'EDUCATION', 'CRIMINAL_RECORD', 'PREVIOUS_EMPLOYMENT');

-- CreateEnum
CREATE TYPE "RecruitmentCheckStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED', 'NO_RESPONSE');

-- CreateEnum
CREATE TYPE "RecruitmentCheckVerdict" AS ENUM ('POSITIVE', 'RESERVATIONS', 'NEGATIVE');

-- CreateEnum
CREATE TYPE "RecruitmentMessageChannel" AS ENUM ('EMAIL', 'SMS', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "RecruitmentCommunicationDirection" AS ENUM ('OUTBOUND', 'INBOUND');

-- CreateTable
CREATE TABLE "recruitment_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "portalEnabled" BOOLEAN NOT NULL DEFAULT false,
    "portalSlug" TEXT,
    "portalLogoUrl" TEXT,
    "portalPrimaryColor" TEXT,
    "portalBannerUrl" TEXT,
    "portalAboutText" TEXT,
    "portalSeoTitle" TEXT,
    "portalSeoDescription" TEXT,
    "requisitionChain" JSONB,
    "offerChain" JSONB,
    "defaultRetentionDays" INTEGER NOT NULL DEFAULT 730,
    "applicationSlaDays" INTEGER NOT NULL DEFAULT 7,
    "requireReferenceBeforeOffer" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_requisitions" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "departmentId" INTEGER,
    "costCenter" TEXT,
    "location" TEXT,
    "reason" "RecruitmentRequisitionReason" NOT NULL,
    "replacedEmployeeId" INTEGER,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "contractType" "ContractType",
    "workMode" "WorkMode",
    "salaryMin" DECIMAL(14,2),
    "salaryMax" DECIMAL(14,2),
    "approvedBudget" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "deadline" TIMESTAMP(3),
    "priority" "RecruitmentPriority" NOT NULL DEFAULT 'MEDIUM',
    "justification" TEXT,
    "attachments" JSONB,
    "status" "RecruitmentRequisitionStatus" NOT NULL DEFAULT 'DRAFT',
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "requesterId" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "cancelledReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_requisitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_requisition_approvals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requisitionId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "role" "RecruitmentApprovalRole" NOT NULL,
    "approverId" INTEGER,
    "status" "RecruitmentApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_requisition_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_vacancies" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "slug" TEXT,
    "requisitionId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "mission" TEXT,
    "responsibilities" TEXT,
    "mandatoryRequirements" JSONB,
    "desirableRequirements" JSONB,
    "technicalSkills" JSONB,
    "behavioralSkills" JSONB,
    "languages" JSONB,
    "education" TEXT,
    "experience" TEXT,
    "benefits" TEXT,
    "salaryMin" DECIMAL(14,2),
    "salaryMax" DECIMAL(14,2),
    "salaryVisible" BOOLEAN NOT NULL DEFAULT false,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "location" TEXT,
    "workMode" "WorkMode",
    "contractType" "ContractType",
    "openingDate" TIMESTAMP(3),
    "closingDate" TIMESTAMP(3),
    "departmentId" INTEGER,
    "positionId" INTEGER,
    "recruiterId" INTEGER,
    "hiringManagerId" INTEGER,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "visibility" "RecruitmentVacancyVisibility" NOT NULL DEFAULT 'EXTERNAL',
    "status" "RecruitmentVacancyStatus" NOT NULL DEFAULT 'DRAFT',
    "knockoutQuestions" JSONB,
    "applicationForm" JSONB,
    "scorecardCriteria" JSONB,
    "publishedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_vacancies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_vacancy_channels" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "vacancyId" TEXT NOT NULL,
    "type" "RecruitmentChannelType" NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT,
    "cost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_vacancy_channels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_candidates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "birthDate" TIMESTAMP(3),
    "nationality" TEXT,
    "residence" TEXT,
    "documentNumberEnc" TEXT,
    "documentNumberHash" TEXT,
    "headline" TEXT,
    "summary" TEXT,
    "experience" JSONB,
    "education" JSONB,
    "certifications" JSONB,
    "languages" JSONB,
    "skills" TEXT[],
    "tags" TEXT[],
    "expectedSalary" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "availability" TEXT,
    "mobility" TEXT,
    "source" "RecruitmentSource" NOT NULL DEFAULT 'PORTAL',
    "sourceDetail" TEXT,
    "userId" INTEGER,
    "referredById" INTEGER,
    "mergedIntoId" TEXT,
    "anonymizedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_candidate_documents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "type" "RecruitmentDocumentType" NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" INTEGER,
    "restricted" BOOLEAN NOT NULL DEFAULT false,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_candidate_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_candidate_consents" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "policyVersion" TEXT,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retentionUntil" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "renewalAskedAt" TIMESTAMP(3),
    "ipAddress" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_candidate_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_application_stages" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "vacancyId" TEXT,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "kind" "RecruitmentStageKind" NOT NULL DEFAULT 'CUSTOM',
    "slaDays" INTEGER,
    "assessmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_application_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_applications" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "vacancyId" TEXT,
    "candidateId" TEXT NOT NULL,
    "stageId" TEXT,
    "status" "RecruitmentApplicationStatus" NOT NULL DEFAULT 'ACTIVE',
    "spontaneous" BOOLEAN NOT NULL DEFAULT false,
    "coverLetter" TEXT,
    "answers" JSONB,
    "knockoutPassed" BOOLEAN,
    "score" DECIMAL(5,2),
    "rejectionReason" TEXT,
    "rejectionNote" TEXT,
    "accessTokenHash" TEXT,
    "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stageEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_application_stage_history" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "fromStageId" TEXT,
    "toStageId" TEXT,
    "movedById" INTEGER,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_application_stage_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_application_notes" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "authorId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "isPrivate" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_application_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_cv_screenings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" "RecruitmentScreeningStatus" NOT NULL DEFAULT 'PENDING',
    "score" INTEGER,
    "strengths" JSONB,
    "gaps" JSONB,
    "summary" TEXT,
    "extractedData" JSONB,
    "modelProvider" TEXT,
    "modelName" TEXT,
    "overriddenScore" INTEGER,
    "overriddenById" INTEGER,
    "overrideReason" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_cv_screenings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_interviews" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "type" "RecruitmentInterviewType" NOT NULL,
    "mode" "RecruitmentInterviewMode" NOT NULL DEFAULT 'ONSITE',
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "durationMinutes" INTEGER NOT NULL DEFAULT 60,
    "location" TEXT,
    "meetingUrl" TEXT,
    "status" "RecruitmentInterviewStatus" NOT NULL DEFAULT 'SCHEDULED',
    "scorecardDueAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_interviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_interview_participants" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "isLead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_interview_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_interview_scorecards" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "interviewId" TEXT NOT NULL,
    "evaluatorId" INTEGER NOT NULL,
    "scores" JSONB NOT NULL,
    "comments" TEXT,
    "recommendation" "RecruitmentRecommendation" NOT NULL,
    "weightedScore" DECIMAL(5,2),
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_interview_scorecards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_assessments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "type" "RecruitmentAssessmentType" NOT NULL,
    "status" "RecruitmentAssessmentStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "parentId" TEXT,
    "timeLimitMinutes" INTEGER,
    "passScore" INTEGER,
    "randomize" BOOLEAN NOT NULL DEFAULT false,
    "questions" JSONB NOT NULL,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_assessment_invites" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assessmentId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "RecruitmentInviteStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "submittedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_assessment_invites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_assessment_results" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "inviteId" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "autoScore" DECIMAL(5,2),
    "manualScore" DECIMAL(5,2),
    "finalScore" DECIMAL(5,2),
    "passed" BOOLEAN,
    "gradedById" INTEGER,
    "gradedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_assessment_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_talent_pools" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "kind" "RecruitmentPoolKind" NOT NULL DEFAULT 'AREA',
    "criteria" JSONB,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_talent_pools_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_talent_pool_members" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "poolId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "source" "RecruitmentPoolEntrySource" NOT NULL DEFAULT 'MANUAL',
    "notes" TEXT,
    "addedById" INTEGER,
    "referredById" INTEGER,
    "referralStatus" "RecruitmentReferralStatus",
    "retentionUntil" TIMESTAMP(3),
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_talent_pool_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_offers" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "positionTitle" TEXT NOT NULL,
    "departmentId" INTEGER,
    "salary" DECIMAL(14,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'AOA',
    "allowances" JSONB,
    "benefits" JSONB,
    "contractType" "ContractType",
    "startDate" TIMESTAMP(3),
    "validUntil" TIMESTAMP(3),
    "specialConditions" TEXT,
    "status" "RecruitmentOfferStatus" NOT NULL DEFAULT 'DRAFT',
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "declineReason" TEXT,
    "pdfUrl" TEXT,
    "accessTokenHash" TEXT,
    "sentAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "hiredUserId" INTEGER,
    "onboardingPlanId" INTEGER,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_offer_approvals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "step" INTEGER NOT NULL,
    "role" "RecruitmentApprovalRole" NOT NULL,
    "approverId" INTEGER,
    "status" "RecruitmentApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_offer_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_offer_negotiations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "party" "RecruitmentNegotiationParty" NOT NULL,
    "salary" DECIMAL(14,2),
    "message" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_offer_negotiations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_reference_checks" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" "RecruitmentCheckKind" NOT NULL DEFAULT 'PROFESSIONAL_REFERENCE',
    "refereeName" TEXT,
    "refereeCompany" TEXT,
    "refereePosition" TEXT,
    "refereeContact" TEXT,
    "relationship" TEXT,
    "mandatory" BOOLEAN NOT NULL DEFAULT false,
    "status" "RecruitmentCheckStatus" NOT NULL DEFAULT 'PENDING',
    "verdict" "RecruitmentCheckVerdict",
    "answers" JSONB,
    "notes" TEXT,
    "tokenHash" TEXT,
    "requestedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_reference_checks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_message_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "channel" "RecruitmentMessageChannel" NOT NULL DEFAULT 'EMAIL',
    "locale" TEXT NOT NULL DEFAULT 'pt',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recruitment_message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recruitment_communications" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "applicationId" TEXT,
    "channel" "RecruitmentMessageChannel" NOT NULL,
    "direction" "RecruitmentCommunicationDirection" NOT NULL DEFAULT 'OUTBOUND',
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recruitment_communications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_settings_tenantId_key" ON "recruitment_settings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_settings_portalSlug_key" ON "recruitment_settings"("portalSlug");

-- CreateIndex
CREATE INDEX "recruitment_requisitions_tenantId_status_idx" ON "recruitment_requisitions"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_requisitions_tenantId_requesterId_idx" ON "recruitment_requisitions"("tenantId", "requesterId");

-- CreateIndex
CREATE INDEX "recruitment_requisitions_tenantId_departmentId_idx" ON "recruitment_requisitions"("tenantId", "departmentId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_requisitions_tenantId_code_key" ON "recruitment_requisitions"("tenantId", "code");

-- CreateIndex
CREATE INDEX "recruitment_requisition_approvals_tenantId_status_idx" ON "recruitment_requisition_approvals"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_requisition_approvals_tenantId_approverId_idx" ON "recruitment_requisition_approvals"("tenantId", "approverId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_requisition_approvals_requisitionId_step_key" ON "recruitment_requisition_approvals"("requisitionId", "step");

-- CreateIndex
CREATE INDEX "recruitment_vacancies_tenantId_status_idx" ON "recruitment_vacancies"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_vacancies_tenantId_recruiterId_idx" ON "recruitment_vacancies"("tenantId", "recruiterId");

-- CreateIndex
CREATE INDEX "recruitment_vacancies_tenantId_departmentId_idx" ON "recruitment_vacancies"("tenantId", "departmentId");

-- CreateIndex
CREATE INDEX "recruitment_vacancies_requisitionId_idx" ON "recruitment_vacancies"("requisitionId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_vacancies_tenantId_code_key" ON "recruitment_vacancies"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_vacancies_tenantId_slug_key" ON "recruitment_vacancies"("tenantId", "slug");

-- CreateIndex
CREATE INDEX "recruitment_vacancy_channels_tenantId_vacancyId_idx" ON "recruitment_vacancy_channels"("tenantId", "vacancyId");

-- CreateIndex
CREATE INDEX "recruitment_candidates_tenantId_documentNumberHash_idx" ON "recruitment_candidates"("tenantId", "documentNumberHash");

-- CreateIndex
CREATE INDEX "recruitment_candidates_tenantId_source_idx" ON "recruitment_candidates"("tenantId", "source");

-- CreateIndex
CREATE INDEX "recruitment_candidates_tenantId_userId_idx" ON "recruitment_candidates"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_candidates_tenantId_email_key" ON "recruitment_candidates"("tenantId", "email");

-- CreateIndex
CREATE INDEX "recruitment_candidate_documents_tenantId_candidateId_idx" ON "recruitment_candidate_documents"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_candidate_consents_tenantId_candidateId_idx" ON "recruitment_candidate_consents"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_candidate_consents_tenantId_retentionUntil_idx" ON "recruitment_candidate_consents"("tenantId", "retentionUntil");

-- CreateIndex
CREATE INDEX "recruitment_application_stages_tenantId_vacancyId_order_idx" ON "recruitment_application_stages"("tenantId", "vacancyId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_application_stages_tenantId_vacancyId_key_key" ON "recruitment_application_stages"("tenantId", "vacancyId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_accessTokenHash_key" ON "recruitment_applications"("accessTokenHash");

-- CreateIndex
CREATE INDEX "recruitment_applications_tenantId_status_idx" ON "recruitment_applications"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_applications_tenantId_vacancyId_stageId_idx" ON "recruitment_applications"("tenantId", "vacancyId", "stageId");

-- CreateIndex
CREATE INDEX "recruitment_applications_tenantId_candidateId_idx" ON "recruitment_applications"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_applications_tenantId_lastActivityAt_idx" ON "recruitment_applications"("tenantId", "lastActivityAt");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_applications_vacancyId_candidateId_key" ON "recruitment_applications"("vacancyId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_application_stage_history_tenantId_applicationI_idx" ON "recruitment_application_stage_history"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_application_notes_tenantId_applicationId_idx" ON "recruitment_application_notes"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_cv_screenings_tenantId_applicationId_idx" ON "recruitment_cv_screenings"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_cv_screenings_tenantId_status_idx" ON "recruitment_cv_screenings"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_interviews_tenantId_scheduledAt_idx" ON "recruitment_interviews"("tenantId", "scheduledAt");

-- CreateIndex
CREATE INDEX "recruitment_interviews_tenantId_applicationId_idx" ON "recruitment_interviews"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_interview_participants_tenantId_userId_idx" ON "recruitment_interview_participants"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_interview_participants_interviewId_userId_key" ON "recruitment_interview_participants"("interviewId", "userId");

-- CreateIndex
CREATE INDEX "recruitment_interview_scorecards_tenantId_evaluatorId_idx" ON "recruitment_interview_scorecards"("tenantId", "evaluatorId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_interview_scorecards_interviewId_evaluatorId_key" ON "recruitment_interview_scorecards"("interviewId", "evaluatorId");

-- CreateIndex
CREATE INDEX "recruitment_assessments_tenantId_status_idx" ON "recruitment_assessments"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_assessment_invites_tokenHash_key" ON "recruitment_assessment_invites"("tokenHash");

-- CreateIndex
CREATE INDEX "recruitment_assessment_invites_tenantId_applicationId_idx" ON "recruitment_assessment_invites"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_assessment_invites_tenantId_status_idx" ON "recruitment_assessment_invites"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_assessment_results_inviteId_key" ON "recruitment_assessment_results"("inviteId");

-- CreateIndex
CREATE INDEX "recruitment_assessment_results_tenantId_idx" ON "recruitment_assessment_results"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_talent_pools_tenantId_name_key" ON "recruitment_talent_pools"("tenantId", "name");

-- CreateIndex
CREATE INDEX "recruitment_talent_pool_members_tenantId_candidateId_idx" ON "recruitment_talent_pool_members"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_talent_pool_members_tenantId_retentionUntil_idx" ON "recruitment_talent_pool_members"("tenantId", "retentionUntil");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_talent_pool_members_poolId_candidateId_key" ON "recruitment_talent_pool_members"("poolId", "candidateId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_offers_accessTokenHash_key" ON "recruitment_offers"("accessTokenHash");

-- CreateIndex
CREATE INDEX "recruitment_offers_tenantId_status_idx" ON "recruitment_offers"("tenantId", "status");

-- CreateIndex
CREATE INDEX "recruitment_offers_tenantId_applicationId_idx" ON "recruitment_offers"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_offers_tenantId_validUntil_idx" ON "recruitment_offers"("tenantId", "validUntil");

-- CreateIndex
CREATE INDEX "recruitment_offer_approvals_tenantId_status_idx" ON "recruitment_offer_approvals"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_offer_approvals_offerId_step_key" ON "recruitment_offer_approvals"("offerId", "step");

-- CreateIndex
CREATE INDEX "recruitment_offer_negotiations_tenantId_offerId_idx" ON "recruitment_offer_negotiations"("tenantId", "offerId");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_reference_checks_tokenHash_key" ON "recruitment_reference_checks"("tokenHash");

-- CreateIndex
CREATE INDEX "recruitment_reference_checks_tenantId_applicationId_idx" ON "recruitment_reference_checks"("tenantId", "applicationId");

-- CreateIndex
CREATE INDEX "recruitment_reference_checks_tenantId_status_idx" ON "recruitment_reference_checks"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "recruitment_message_templates_tenantId_key_channel_locale_key" ON "recruitment_message_templates"("tenantId", "key", "channel", "locale");

-- CreateIndex
CREATE INDEX "recruitment_communications_tenantId_candidateId_idx" ON "recruitment_communications"("tenantId", "candidateId");

-- CreateIndex
CREATE INDEX "recruitment_communications_tenantId_applicationId_idx" ON "recruitment_communications"("tenantId", "applicationId");

-- AddForeignKey
ALTER TABLE "recruitment_settings" ADD CONSTRAINT "recruitment_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenant_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_requisitions" ADD CONSTRAINT "recruitment_requisitions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenant_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_requisition_approvals" ADD CONSTRAINT "recruitment_requisition_approvals_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "recruitment_requisitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_vacancies" ADD CONSTRAINT "recruitment_vacancies_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenant_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_vacancies" ADD CONSTRAINT "recruitment_vacancies_requisitionId_fkey" FOREIGN KEY ("requisitionId") REFERENCES "recruitment_requisitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_vacancy_channels" ADD CONSTRAINT "recruitment_vacancy_channels_vacancyId_fkey" FOREIGN KEY ("vacancyId") REFERENCES "recruitment_vacancies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_candidates" ADD CONSTRAINT "recruitment_candidates_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenant_configs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_candidate_documents" ADD CONSTRAINT "recruitment_candidate_documents_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "recruitment_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_candidate_consents" ADD CONSTRAINT "recruitment_candidate_consents_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "recruitment_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_stages" ADD CONSTRAINT "recruitment_application_stages_vacancyId_fkey" FOREIGN KEY ("vacancyId") REFERENCES "recruitment_vacancies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_stages" ADD CONSTRAINT "recruitment_application_stages_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "recruitment_assessments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_vacancyId_fkey" FOREIGN KEY ("vacancyId") REFERENCES "recruitment_vacancies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "recruitment_candidates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_applications" ADD CONSTRAINT "recruitment_applications_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "recruitment_application_stages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_stage_history" ADD CONSTRAINT "recruitment_application_stage_history_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_application_notes" ADD CONSTRAINT "recruitment_application_notes_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_cv_screenings" ADD CONSTRAINT "recruitment_cv_screenings_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interviews" ADD CONSTRAINT "recruitment_interviews_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_participants" ADD CONSTRAINT "recruitment_interview_participants_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "recruitment_interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_interview_scorecards" ADD CONSTRAINT "recruitment_interview_scorecards_interviewId_fkey" FOREIGN KEY ("interviewId") REFERENCES "recruitment_interviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_assessment_invites" ADD CONSTRAINT "recruitment_assessment_invites_assessmentId_fkey" FOREIGN KEY ("assessmentId") REFERENCES "recruitment_assessments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_assessment_invites" ADD CONSTRAINT "recruitment_assessment_invites_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_assessment_results" ADD CONSTRAINT "recruitment_assessment_results_inviteId_fkey" FOREIGN KEY ("inviteId") REFERENCES "recruitment_assessment_invites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_talent_pool_members" ADD CONSTRAINT "recruitment_talent_pool_members_poolId_fkey" FOREIGN KEY ("poolId") REFERENCES "recruitment_talent_pools"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_talent_pool_members" ADD CONSTRAINT "recruitment_talent_pool_members_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "recruitment_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_offers" ADD CONSTRAINT "recruitment_offers_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_offer_approvals" ADD CONSTRAINT "recruitment_offer_approvals_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "recruitment_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_offer_negotiations" ADD CONSTRAINT "recruitment_offer_negotiations_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "recruitment_offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_reference_checks" ADD CONSTRAINT "recruitment_reference_checks_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_communications" ADD CONSTRAINT "recruitment_communications_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "recruitment_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recruitment_communications" ADD CONSTRAINT "recruitment_communications_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "recruitment_applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

