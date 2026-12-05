-- Liga acções do PDI a uma meta (opcional)
ALTER TABLE "DevelopmentPlanAction" ADD COLUMN "goalId" INTEGER;
CREATE INDEX "DevelopmentPlanAction_goalId_idx" ON "DevelopmentPlanAction"("goalId");
ALTER TABLE "DevelopmentPlanAction" ADD CONSTRAINT "DevelopmentPlanAction_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "PdiGoal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
