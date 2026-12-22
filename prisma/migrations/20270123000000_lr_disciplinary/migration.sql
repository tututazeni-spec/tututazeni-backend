-- Módulo 11 — Relações Laborais (Fase 3): processos disciplinares (11.2). Aditiva (13 tabelas, 0 alterações a existentes).

-- CreateEnum
CREATE TYPE "LrDisciplinaryStatus" AS ENUM ('OPEN', 'PRELIMINARY', 'INSTRUCTION', 'CHARGE_ISSUED', 'DEFENSE', 'DECISION', 'DECIDED', 'APPEAL', 'CLOSED', 'ARCHIVED', 'VOIDED');

-- CreateEnum
CREATE TYPE "LrDisciplinaryOrigin" AS ENUM ('MANAGER', 'HR', 'OCCURRENCE', 'COMPLAINT');

-- CreateEnum
CREATE TYPE "LrPreliminaryOutcome" AS ENUM ('INSTRUCT', 'ARCHIVE');

-- CreateEnum
CREATE TYPE "LrChargeDeliveryMethod" AS ENUM ('IN_PERSON', 'EMAIL', 'REGISTERED_MAIL', 'PLATFORM');

-- CreateEnum
CREATE TYPE "LrEvidenceSource" AS ENUM ('INSTRUCTION', 'DEFENSE');

-- CreateEnum
CREATE TYPE "LrDiligenceKind" AS ENUM ('INTERVIEW', 'WITNESS', 'INSPECTION', 'OTHER');

-- CreateEnum
CREATE TYPE "LrHearingStatus" AS ENUM ('SCHEDULED', 'HELD', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LrDecisionOutcome" AS ENUM ('ARCHIVE', 'SANCTION');

-- CreateEnum
CREATE TYPE "LrAppealStatus" AS ENUM ('FILED', 'UPHELD', 'REVERSED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "LrDeadlineKind" AS ENUM ('PRELIMINARY', 'CHARGE_RESPONSE', 'DECISION', 'APPEAL', 'PRESCRIPTION');

-- CreateEnum
CREATE TYPE "LrProposalStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "LrProposalTarget" AS ENUM ('PAYROLL', 'ATTENDANCE');

-- CreateTable
CREATE TABLE "lr_disciplinary_cases" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "status" "LrDisciplinaryStatus" NOT NULL DEFAULT 'OPEN',
    "origin" "LrDisciplinaryOrigin" NOT NULL,
    "originOccurrenceId" TEXT,
    "employeeId" INTEGER NOT NULL,
    "departmentId" INTEGER,
    "infractionTypeId" TEXT,
    "severity" "LrSeverity" NOT NULL DEFAULT 'LIGHT',
    "factsSummary" TEXT NOT NULL,
    "requestedById" INTEGER NOT NULL,
    "instructorId" INTEGER,
    "decisionMakerId" INTEGER,
    "knowledgeAt" TIMESTAMP(3) NOT NULL,
    "prescriptionDate" TIMESTAMP(3),
    "preliminaryOutcome" "LrPreliminaryOutcome",
    "preliminaryNotes" TEXT,
    "preliminaryById" INTEGER,
    "preliminaryAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "archiveReason" TEXT,
    "closedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidedById" INTEGER,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lr_disciplinary_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_charges" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "factsText" TEXT NOT NULL,
    "violatedRules" TEXT NOT NULL,
    "issuedById" INTEGER NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deliveryMethod" "LrChargeDeliveryMethod",
    "deliveredAt" TIMESTAMP(3),
    "deliveredById" INTEGER,
    "receiptProof" TEXT,
    "acknowledgedAt" TIMESTAMP(3),
    "responseDueAt" TIMESTAMP(3),

    CONSTRAINT "lr_disciplinary_charges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_responses" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "requestedEvidence" TEXT,
    "submittedById" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_responses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_evidences" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "source" "LrEvidenceSource" NOT NULL DEFAULT 'INSTRUCTION',
    "name" TEXT NOT NULL,
    "description" TEXT,
    "fileUrl" TEXT NOT NULL,
    "mimeType" TEXT,
    "sha256" TEXT,
    "sharedWithParty" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" INTEGER,
    "voidReason" TEXT,

    CONSTRAINT "lr_disciplinary_evidences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_diligences" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "LrDiligenceKind" NOT NULL,
    "description" TEXT NOT NULL,
    "personName" TEXT,
    "performedAt" TIMESTAMP(3) NOT NULL,
    "performedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_diligences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_hearings" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "scheduledAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "status" "LrHearingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "minutes" TEXT,
    "participants" JSONB,
    "heldAt" TIMESTAMP(3),
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lr_disciplinary_hearings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_reports" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "findings" TEXT NOT NULL,
    "proposedOutcome" "LrDecisionOutcome" NOT NULL,
    "proposedSanctionTypeId" TEXT,
    "authorId" INTEGER NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_decisions" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "outcome" "LrDecisionOutcome" NOT NULL,
    "sanctionTypeId" TEXT,
    "durationDays" INTEGER,
    "justification" TEXT NOT NULL,
    "decidedById" INTEGER NOT NULL,
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "communicatedAt" TIMESTAMP(3),
    "communicatedById" INTEGER,
    "appealDueAt" TIMESTAMP(3),

    CONSTRAINT "lr_disciplinary_decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_appeals" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "grounds" TEXT NOT NULL,
    "status" "LrAppealStatus" NOT NULL DEFAULT 'FILED',
    "filedById" INTEGER NOT NULL,
    "filedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolution" TEXT,
    "resolvedById" INTEGER,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "lr_disciplinary_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_deadlines" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "LrDeadlineKind" NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "originalDueAt" TIMESTAMP(3) NOT NULL,
    "pausedAt" TIMESTAMP(3),
    "pauseReason" TEXT,
    "extensionReason" TEXT,
    "extendedById" INTEGER,
    "doneAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_deadlines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_opinions" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "fileUrl" TEXT,
    "authorId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_opinions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_suspensions" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3),
    "status" "LrProposalStatus" NOT NULL DEFAULT 'PENDING',
    "proposedById" INTEGER NOT NULL,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_suspensions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_proposals" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "target" "LrProposalTarget" NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "LrProposalStatus" NOT NULL DEFAULT 'PENDING',
    "resolvedById" INTEGER,
    "resolvedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lr_disciplinary_cases_tenantId_status_idx" ON "lr_disciplinary_cases"("tenantId", "status");

-- CreateIndex
CREATE INDEX "lr_disciplinary_cases_tenantId_employeeId_idx" ON "lr_disciplinary_cases"("tenantId", "employeeId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_cases_tenantId_instructorId_idx" ON "lr_disciplinary_cases"("tenantId", "instructorId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_cases_originOccurrenceId_idx" ON "lr_disciplinary_cases"("originOccurrenceId");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_cases_tenantId_seq_key" ON "lr_disciplinary_cases"("tenantId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_charges_caseId_key" ON "lr_disciplinary_charges"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_responses_caseId_key" ON "lr_disciplinary_responses"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_responses_chargeId_key" ON "lr_disciplinary_responses"("chargeId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_evidences_caseId_idx" ON "lr_disciplinary_evidences"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_diligences_caseId_idx" ON "lr_disciplinary_diligences"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_hearings_caseId_idx" ON "lr_disciplinary_hearings"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_hearings_scheduledAt_idx" ON "lr_disciplinary_hearings"("scheduledAt");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_reports_caseId_key" ON "lr_disciplinary_reports"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_decisions_caseId_key" ON "lr_disciplinary_decisions"("caseId");

-- CreateIndex
CREATE UNIQUE INDEX "lr_disciplinary_appeals_caseId_key" ON "lr_disciplinary_appeals"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_deadlines_caseId_idx" ON "lr_disciplinary_deadlines"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_deadlines_dueAt_doneAt_idx" ON "lr_disciplinary_deadlines"("dueAt", "doneAt");

-- CreateIndex
CREATE INDEX "lr_disciplinary_opinions_caseId_idx" ON "lr_disciplinary_opinions"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_suspensions_caseId_idx" ON "lr_disciplinary_suspensions"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_proposals_caseId_idx" ON "lr_disciplinary_proposals"("caseId");

-- CreateIndex
CREATE INDEX "lr_disciplinary_proposals_status_target_idx" ON "lr_disciplinary_proposals"("status", "target");

-- AddForeignKey
ALTER TABLE "lr_disciplinary_charges" ADD CONSTRAINT "lr_disciplinary_charges_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_responses" ADD CONSTRAINT "lr_disciplinary_responses_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_responses" ADD CONSTRAINT "lr_disciplinary_responses_chargeId_fkey" FOREIGN KEY ("chargeId") REFERENCES "lr_disciplinary_charges"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_evidences" ADD CONSTRAINT "lr_disciplinary_evidences_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_diligences" ADD CONSTRAINT "lr_disciplinary_diligences_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_hearings" ADD CONSTRAINT "lr_disciplinary_hearings_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_reports" ADD CONSTRAINT "lr_disciplinary_reports_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_decisions" ADD CONSTRAINT "lr_disciplinary_decisions_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_appeals" ADD CONSTRAINT "lr_disciplinary_appeals_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_deadlines" ADD CONSTRAINT "lr_disciplinary_deadlines_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_opinions" ADD CONSTRAINT "lr_disciplinary_opinions_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_suspensions" ADD CONSTRAINT "lr_disciplinary_suspensions_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_proposals" ADD CONSTRAINT "lr_disciplinary_proposals_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lr_disciplinary_proposals" ADD CONSTRAINT "lr_disciplinary_proposals_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "lr_disciplinary_decisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

