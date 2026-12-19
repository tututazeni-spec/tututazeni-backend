-- Módulo 11 — Fase 3b: modelos de documentos (PDF), upload genérico (stored_files), lembretes e vigência de propostas. Aditiva.

-- CreateEnum
CREATE TYPE "LrDocumentKind" AS ENUM ('CHARGE', 'MINUTES', 'DECISION');

-- AlterTable
ALTER TABLE "lr_disciplinary_evidences" ADD COLUMN     "fileId" TEXT,
ALTER COLUMN "fileUrl" DROP NOT NULL;

-- AlterTable
ALTER TABLE "lr_disciplinary_deadlines" ADD COLUMN     "overdueNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "reminderSentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "lr_disciplinary_proposals" ADD COLUMN     "effectiveFrom" DATE,
ADD COLUMN     "effectiveTo" DATE;

-- CreateTable
CREATE TABLE "lr_document_templates" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "kind" "LrDocumentKind" NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lr_document_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lr_disciplinary_documents" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "kind" "LrDocumentKind" NOT NULL,
    "templateId" TEXT,
    "hearingId" TEXT,
    "fileId" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "generatedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lr_disciplinary_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stored_files" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "purpose" TEXT NOT NULL,
    "uploadedById" INTEGER NOT NULL,
    "claimedAt" TIMESTAMP(3),
    "claimedByType" TEXT,
    "claimedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stored_files_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "lr_document_templates_tenantId_kind_isActive_idx" ON "lr_document_templates"("tenantId", "kind", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "lr_document_templates_tenantId_kind_name_key" ON "lr_document_templates"("tenantId", "kind", "name");

-- CreateIndex
CREATE INDEX "lr_disciplinary_documents_caseId_kind_idx" ON "lr_disciplinary_documents"("caseId", "kind");

-- CreateIndex
CREATE INDEX "stored_files_tenantId_uploadedById_claimedAt_idx" ON "stored_files"("tenantId", "uploadedById", "claimedAt");

-- CreateIndex
CREATE INDEX "stored_files_claimedByType_claimedById_idx" ON "stored_files"("claimedByType", "claimedById");

-- AddForeignKey
ALTER TABLE "lr_disciplinary_documents" ADD CONSTRAINT "lr_disciplinary_documents_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "lr_disciplinary_cases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

