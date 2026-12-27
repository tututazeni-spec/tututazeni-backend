-- CreateEnum
CREATE TYPE "RecruitmentExperienceLevel" AS ENUM ('NONE', 'INTERNSHIP', 'JUNIOR', 'MID', 'SENIOR', 'SPECIALIST', 'EXECUTIVE');

-- AlterTable: ficha de registo manual do candidato
ALTER TABLE "recruitment_candidates"
  ADD COLUMN "photoUrl" TEXT,
  ADD COLUMN "country" TEXT,
  ADD COLUMN "linkedinUrl" TEXT,
  ADD COLUMN "portfolioUrl" TEXT,
  ADD COLUMN "currentCompany" TEXT,
  ADD COLUMN "professionalArea" TEXT,
  ADD COLUMN "experienceLevel" "RecruitmentExperienceLevel",
  ADD COLUMN "yearsOfExperience" INTEGER,
  ADD COLUMN "academicLevel" TEXT,
  ADD COLUMN "academicBackground" TEXT,
  ADD COLUMN "initialRating" INTEGER;

-- AlterTable: recrutador responsável e prioridade da candidatura
ALTER TABLE "recruitment_applications"
  ADD COLUMN "recruiterId" INTEGER,
  ADD COLUMN "priority" "RecruitmentPriority";
