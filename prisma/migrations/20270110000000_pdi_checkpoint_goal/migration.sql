-- Liga checkpoints do PDI a uma meta (opcional)
ALTER TABLE "PdiCheckpoint" ADD COLUMN "goalId" INTEGER;
CREATE INDEX "PdiCheckpoint_goalId_idx" ON "PdiCheckpoint"("goalId");
ALTER TABLE "PdiCheckpoint" ADD CONSTRAINT "PdiCheckpoint_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "PdiGoal"("id") ON DELETE SET NULL ON UPDATE CASCADE;
