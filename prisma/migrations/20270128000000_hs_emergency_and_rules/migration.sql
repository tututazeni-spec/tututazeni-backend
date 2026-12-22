-- Módulo 10 — planos de emergência (brigadas, pontos de encontro, contactos, simulacros)
-- e aprovação de políticas pelo motor de Processos.

-- CreateEnum
CREATE TYPE "HsBrigadeRole" AS ENUM ('COORDINATOR', 'FIRE', 'FIRST_AID', 'EVACUATION');
CREATE TYPE "HsDrillStatus" AS ENUM ('PLANNED', 'DONE', 'CANCELLED');

-- AlterTable
ALTER TABLE "hs_safety_policies" ADD COLUMN "approvalInstanceId" INTEGER;
ALTER TABLE "hs_settings" ADD COLUMN "policyApprovalProcessId" INTEGER;

-- CreateTable
CREATE TABLE "hs_brigade_members" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "role" "HsBrigadeRole" NOT NULL,
    "isDeputy" BOOLEAN NOT NULL DEFAULT false,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_brigade_members_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_assembly_points" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "capacity" INTEGER,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_assembly_points_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_emergency_contacts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "kind" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "hs_emergency_contacts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "hs_emergency_drills" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "scenario" TEXT,
    "location" TEXT,
    "plannedAt" TIMESTAMP(3) NOT NULL,
    "durationMin" INTEGER NOT NULL DEFAULT 60,
    "status" "HsDrillStatus" NOT NULL DEFAULT 'PLANNED',
    "eventId" INTEGER,
    "performedAt" TIMESTAMP(3),
    "evacuationSeconds" INTEGER,
    "expectedCount" INTEGER,
    "presentCount" INTEGER,
    "observations" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "hs_emergency_drills_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "hs_brigade_members_planId_userId_role_key" ON "hs_brigade_members"("planId", "userId", "role");
CREATE INDEX "hs_brigade_members_tenantId_userId_idx" ON "hs_brigade_members"("tenantId", "userId");
CREATE INDEX "hs_assembly_points_planId_idx" ON "hs_assembly_points"("planId");
CREATE INDEX "hs_emergency_contacts_planId_idx" ON "hs_emergency_contacts"("planId");
CREATE INDEX "hs_emergency_drills_tenantId_status_plannedAt_idx" ON "hs_emergency_drills"("tenantId", "status", "plannedAt");
CREATE INDEX "hs_emergency_drills_planId_idx" ON "hs_emergency_drills"("planId");

-- AddForeignKey
ALTER TABLE "hs_brigade_members" ADD CONSTRAINT "hs_brigade_members_planId_fkey" FOREIGN KEY ("planId") REFERENCES "hs_safety_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_assembly_points" ADD CONSTRAINT "hs_assembly_points_planId_fkey" FOREIGN KEY ("planId") REFERENCES "hs_safety_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_emergency_contacts" ADD CONSTRAINT "hs_emergency_contacts_planId_fkey" FOREIGN KEY ("planId") REFERENCES "hs_safety_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "hs_emergency_drills" ADD CONSTRAINT "hs_emergency_drills_planId_fkey" FOREIGN KEY ("planId") REFERENCES "hs_safety_policies"("id") ON DELETE CASCADE ON UPDATE CASCADE;
