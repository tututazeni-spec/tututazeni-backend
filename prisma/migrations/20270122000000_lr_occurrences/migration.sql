-- Módulo 11 — Relações Laborais (Fase 2): gestão de ocorrências (11.3). Aditiva.

-- CreateEnum
CREATE TYPE "LrOccurrenceStatus" AS ENUM ('REPORTED', 'TRIAGE', 'MONITORING', 'FORWARDED', 'RESOLVED', 'CLOSED', 'VOIDED');
CREATE TYPE "LrTriageDecision" AS ENUM ('RECORD_ONLY', 'FOLLOW_UP', 'CONFLICT', 'DISCIPLINARY', 'COMPLAINT', 'SAFETY');
CREATE TYPE "LrParticipantKind" AS ENUM ('INVOLVED', 'WITNESS', 'AFFECTED');

-- CreateTable
CREATE TABLE "lr_occurrence_types" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_occurrence_types_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_occurrences" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "typeId" TEXT NOT NULL,
    "status" "LrOccurrenceStatus" NOT NULL DEFAULT 'REPORTED',
    "severity" "LrSeverity" NOT NULL DEFAULT 'LIGHT',
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "departmentId" INTEGER,
    "description" TEXT NOT NULL,
    "reportedById" INTEGER NOT NULL,
    "triageDecision" "LrTriageDecision",
    "triageNotes" TEXT,
    "triagedById" INTEGER,
    "triagedAt" TIMESTAMP(3),
    "forwardedToType" "LrCaseType",
    "forwardedToId" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNotes" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedById" INTEGER,
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_occurrences_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_occurrence_participants" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "kind" "LrParticipantKind" NOT NULL,
    "userId" INTEGER,
    "externalName" TEXT,
    "statement" TEXT,
    "informedAt" TIMESTAMP(3),
    "informedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lr_occurrence_participants_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_occurrence_follow_ups" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "responsibleId" INTEGER,
    "dueDate" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "lr_occurrence_follow_ups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "lr_occurrence_links" (
    "id" TEXT NOT NULL,
    "occurrenceId" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "note" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "lr_occurrence_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lr_occurrence_types_tenantId_code_key" ON "lr_occurrence_types"("tenantId", "code");
CREATE INDEX "lr_occurrence_types_tenantId_isActive_idx" ON "lr_occurrence_types"("tenantId", "isActive");
CREATE UNIQUE INDEX "lr_occurrences_tenantId_seq_key" ON "lr_occurrences"("tenantId", "seq");
CREATE INDEX "lr_occurrences_tenantId_status_idx" ON "lr_occurrences"("tenantId", "status");
CREATE INDEX "lr_occurrences_tenantId_departmentId_idx" ON "lr_occurrences"("tenantId", "departmentId");
CREATE INDEX "lr_occurrences_tenantId_occurredAt_idx" ON "lr_occurrences"("tenantId", "occurredAt");
CREATE INDEX "lr_occurrences_tenantId_reportedById_idx" ON "lr_occurrences"("tenantId", "reportedById");
CREATE INDEX "lr_occurrence_participants_occurrenceId_idx" ON "lr_occurrence_participants"("occurrenceId");
CREATE INDEX "lr_occurrence_participants_userId_idx" ON "lr_occurrence_participants"("userId");
CREATE INDEX "lr_occurrence_follow_ups_occurrenceId_idx" ON "lr_occurrence_follow_ups"("occurrenceId");
CREATE INDEX "lr_occurrence_follow_ups_responsibleId_doneAt_idx" ON "lr_occurrence_follow_ups"("responsibleId", "doneAt");
CREATE UNIQUE INDEX "lr_occurrence_links_occurrenceId_targetType_targetId_key" ON "lr_occurrence_links"("occurrenceId", "targetType", "targetId");

-- AddForeignKey
ALTER TABLE "lr_occurrences" ADD CONSTRAINT "lr_occurrences_typeId_fkey" FOREIGN KEY ("typeId") REFERENCES "lr_occurrence_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "lr_occurrence_participants" ADD CONSTRAINT "lr_occurrence_participants_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "lr_occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lr_occurrence_follow_ups" ADD CONSTRAINT "lr_occurrence_follow_ups_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "lr_occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "lr_occurrence_links" ADD CONSTRAINT "lr_occurrence_links_occurrenceId_fkey" FOREIGN KEY ("occurrenceId") REFERENCES "lr_occurrences"("id") ON DELETE CASCADE ON UPDATE CASCADE;
