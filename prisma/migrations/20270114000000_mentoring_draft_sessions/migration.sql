-- Mentoria: rascunho/publicação, nº de sessões e confirmação por sessão
ALTER TABLE "Mentoring" ADD COLUMN "totalSessions" INTEGER;
ALTER TABLE "MentoringSession" ADD COLUMN "number" INTEGER;
ALTER TABLE "MentoringSession" ADD COLUMN "status" TEXT NOT NULL DEFAULT 'DONE';
ALTER TABLE "MentoringSession" ADD COLUMN "completedAt" TIMESTAMP(3);
ALTER TABLE "MentoringSession" ADD COLUMN "markedById" INTEGER;
