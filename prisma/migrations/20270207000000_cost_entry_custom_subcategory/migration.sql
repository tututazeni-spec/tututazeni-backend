ALTER TYPE "CostSubCategory" ADD VALUE 'OUTRA';

ALTER TABLE "CostEntry" ADD COLUMN "customSubCategory" TEXT;
