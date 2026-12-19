-- Matriz 9 Box: configuração versionada (pesos/limiares) e histórico de classificação.
-- Aditiva: só cria tabelas novas.

-- CreateTable
CREATE TABLE "NineBoxConfig" (
    "id" SERIAL NOT NULL,
    "version" INTEGER NOT NULL,
    "performanceWeights" JSONB NOT NULL,
    "potentialWeights" JSONB NOT NULL,
    "thresholdMid" INTEGER NOT NULL DEFAULT 60,
    "thresholdHigh" INTEGER NOT NULL DEFAULT 80,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NineBoxConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NineBoxClassification" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "cycleId" INTEGER NOT NULL,
    "configVersion" INTEGER NOT NULL,
    "performanceScore" DOUBLE PRECISION NOT NULL,
    "potentialScore" DOUBLE PRECISION NOT NULL,
    "box" TEXT NOT NULL,
    "performanceSources" JSONB NOT NULL,
    "potentialSources" JSONB NOT NULL,
    "calculatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NineBoxClassification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NineBoxConfig_version_key" ON "NineBoxConfig"("version");

-- CreateIndex
CREATE INDEX "NineBoxConfig_isActive_idx" ON "NineBoxConfig"("isActive");

-- CreateIndex
CREATE INDEX "NineBoxClassification_userId_cycleId_calculatedAt_idx" ON "NineBoxClassification"("userId", "cycleId", "calculatedAt");

-- CreateIndex
CREATE INDEX "NineBoxClassification_cycleId_idx" ON "NineBoxClassification"("cycleId");
