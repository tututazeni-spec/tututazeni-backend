-- CreateTable
CREATE TABLE "ai_career_preferences" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "optedIn" BOOLEAN NOT NULL DEFAULT false,
    "optedInAt" TIMESTAMP(3),
    "shareWithManager" BOOLEAN NOT NULL DEFAULT false,
    "sharedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_career_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_career_preferences_tenantId_optedIn_idx" ON "ai_career_preferences"("tenantId", "optedIn");

-- CreateIndex
CREATE UNIQUE INDEX "ai_career_preferences_tenantId_userId_key" ON "ai_career_preferences"("tenantId", "userId");
