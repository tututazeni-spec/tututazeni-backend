-- Meta do PDI herda progresso de uma meta de carreira (opcional)
ALTER TABLE "PdiGoal" ADD COLUMN "careerGoalId" INTEGER;
CREATE INDEX "PdiGoal_careerGoalId_idx" ON "PdiGoal"("careerGoalId");
ALTER TABLE "PdiGoal" ADD CONSTRAINT "PdiGoal_careerGoalId_fkey" FOREIGN KEY ("careerGoalId") REFERENCES "CareerGoal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
