-- AlterTable: motivo/prioridade, conhecimentos específicos, localização detalhada, condições de trabalho e remuneração da vaga
ALTER TABLE "recruitment_vacancies"
  ADD COLUMN "hiringReason" "RecruitmentRequisitionReason",
  ADD COLUMN "priority" "RecruitmentPriority" NOT NULL DEFAULT 'MEDIUM',
  ADD COLUMN "specificKnowledge" JSONB,
  ADD COLUMN "country" TEXT,
  ADD COLUMN "province" TEXT,
  ADD COLUMN "municipality" TEXT,
  ADD COLUMN "workAddress" TEXT,
  ADD COLUMN "workSchedule" TEXT,
  ADD COLUMN "workRegime" TEXT,
  ADD COLUMN "travelAvailability" BOOLEAN,
  ADD COLUMN "commuteAvailability" BOOLEAN,
  ADD COLUMN "relocationAvailability" BOOLEAN,
  ADD COLUMN "salaryPeriod" TEXT,
  ADD COLUMN "salaryNegotiable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "compensationRegime" TEXT;

-- AlterTable: competências pretendidas na requisição (herdadas pela vaga)
ALTER TABLE "recruitment_requisitions" ADD COLUMN "desiredSkills" JSONB;
