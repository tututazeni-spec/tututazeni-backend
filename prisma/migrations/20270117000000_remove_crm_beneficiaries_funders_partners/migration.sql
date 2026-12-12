-- Remove os módulos CRM Beneficiários, Financiadores e Parceiros.
-- DESTRUTIVO: apaga as tabelas e os dados. Faz backup antes de aplicar.
-- DropForeignKey
ALTER TABLE "Beneficiary" DROP CONSTRAINT "Beneficiary_createdById_fkey";

-- DropForeignKey
ALTER TABLE "Beneficiary" DROP CONSTRAINT "Beneficiary_assignedToId_fkey";

-- DropForeignKey
ALTER TABLE "Beneficiary" DROP CONSTRAINT "Beneficiary_accountManagerId_fkey";

-- DropForeignKey
ALTER TABLE "Beneficiary" DROP CONSTRAINT "Beneficiary_updatedById_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryInteraction" DROP CONSTRAINT "BeneficiaryInteraction_beneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryInteraction" DROP CONSTRAINT "BeneficiaryInteraction_userId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryInteraction" DROP CONSTRAINT "BeneficiaryInteraction_relatedBeneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryDocument" DROP CONSTRAINT "BeneficiaryDocument_beneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryDocument" DROP CONSTRAINT "BeneficiaryDocument_uploadedById_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryDocument" DROP CONSTRAINT "BeneficiaryDocument_validatedById_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryNeed" DROP CONSTRAINT "BeneficiaryNeed_beneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryBenefit" DROP CONSTRAINT "BeneficiaryBenefit_beneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryBenefit" DROP CONSTRAINT "BeneficiaryBenefit_createdById_fkey";

-- DropForeignKey
ALTER TABLE "BeneficiaryParticipation" DROP CONSTRAINT "BeneficiaryParticipation_beneficiaryId_fkey";

-- DropForeignKey
ALTER TABLE "Partner" DROP CONSTRAINT "Partner_createdById_fkey";

-- DropForeignKey
ALTER TABLE "Partner" DROP CONSTRAINT "Partner_assignedToId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerContact" DROP CONSTRAINT "PartnerContact_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerProgram" DROP CONSTRAINT "PartnerProgram_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerProgram" DROP CONSTRAINT "PartnerProgram_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerAgreement" DROP CONSTRAINT "PartnerAgreement_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerAgreement" DROP CONSTRAINT "PartnerAgreement_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerAgreementVersion" DROP CONSTRAINT "PartnerAgreementVersion_agreementId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerAgreementVersion" DROP CONSTRAINT "PartnerAgreementVersion_uploadedById_fkey";

-- DropForeignKey
ALTER TABLE "PartnerInteraction" DROP CONSTRAINT "PartnerInteraction_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerInteraction" DROP CONSTRAINT "PartnerInteraction_userId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerMilestone" DROP CONSTRAINT "PartnerMilestone_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerMilestone" DROP CONSTRAINT "PartnerMilestone_createdById_fkey";

-- DropForeignKey
ALTER TABLE "PartnerContribution" DROP CONSTRAINT "PartnerContribution_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerContribution" DROP CONSTRAINT "PartnerContribution_programId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerFunderLink" DROP CONSTRAINT "PartnerFunderLink_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerFunderLink" DROP CONSTRAINT "PartnerFunderLink_funderId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerFunderLink" DROP CONSTRAINT "PartnerFunderLink_programId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerOpportunity" DROP CONSTRAINT "PartnerOpportunity_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerOpportunity" DROP CONSTRAINT "PartnerOpportunity_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerImpactIndicator" DROP CONSTRAINT "PartnerImpactIndicator_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerDocument" DROP CONSTRAINT "PartnerDocument_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerDocument" DROP CONSTRAINT "PartnerDocument_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerDocument" DROP CONSTRAINT "PartnerDocument_uploadedById_fkey";

-- DropForeignKey
ALTER TABLE "PartnerLocation" DROP CONSTRAINT "PartnerLocation_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "PartnerConsent" DROP CONSTRAINT "PartnerConsent_partnerId_fkey";

-- DropForeignKey
ALTER TABLE "Funder" DROP CONSTRAINT "Funder_createdById_fkey";

-- DropForeignKey
ALTER TABLE "Funder" DROP CONSTRAINT "Funder_assignedToId_fkey";

-- DropForeignKey
ALTER TABLE "Funder" DROP CONSTRAINT "Funder_financialManagerId_fkey";

-- DropForeignKey
ALTER TABLE "Funder" DROP CONSTRAINT "Funder_technicalManagerId_fkey";

-- DropForeignKey
ALTER TABLE "FunderContact" DROP CONSTRAINT "FunderContact_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderProgram" DROP CONSTRAINT "FunderProgram_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderProgram" DROP CONSTRAINT "FunderProgram_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FundingGrant" DROP CONSTRAINT "FundingGrant_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FundingGrant" DROP CONSTRAINT "FundingGrant_programId_fkey";

-- DropForeignKey
ALTER TABLE "GrantDisbursement" DROP CONSTRAINT "GrantDisbursement_grantId_fkey";

-- DropForeignKey
ALTER TABLE "GrantDisbursement" DROP CONSTRAINT "GrantDisbursement_createdById_fkey";

-- DropForeignKey
ALTER TABLE "FunderOpportunity" DROP CONSTRAINT "FunderOpportunity_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderOpportunity" DROP CONSTRAINT "FunderOpportunity_programId_fkey";

-- DropForeignKey
ALTER TABLE "FunderOpportunity" DROP CONSTRAINT "FunderOpportunity_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FunderOpportunityDocument" DROP CONSTRAINT "FunderOpportunityDocument_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "FunderInteraction" DROP CONSTRAINT "FunderInteraction_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderInteraction" DROP CONSTRAINT "FunderInteraction_userId_fkey";

-- DropForeignKey
ALTER TABLE "FunderInteraction" DROP CONSTRAINT "FunderInteraction_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FunderInteraction" DROP CONSTRAINT "FunderInteraction_grantId_fkey";

-- DropForeignKey
ALTER TABLE "FunderReport" DROP CONSTRAINT "FunderReport_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderReport" DROP CONSTRAINT "FunderReport_grantId_fkey";

-- DropForeignKey
ALTER TABLE "FunderReport" DROP CONSTRAINT "FunderReport_createdById_fkey";

-- DropForeignKey
ALTER TABLE "FunderReport" DROP CONSTRAINT "FunderReport_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FunderContract" DROP CONSTRAINT "FunderContract_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderContract" DROP CONSTRAINT "FunderContract_grantId_fkey";

-- DropForeignKey
ALTER TABLE "FunderContract" DROP CONSTRAINT "FunderContract_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FunderContract" DROP CONSTRAINT "FunderContract_funderContactId_fkey";

-- DropForeignKey
ALTER TABLE "FunderIndicator" DROP CONSTRAINT "FunderIndicator_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderIndicator" DROP CONSTRAINT "FunderIndicator_programId_fkey";

-- DropForeignKey
ALTER TABLE "FunderIndicator" DROP CONSTRAINT "FunderIndicator_grantId_fkey";

-- DropForeignKey
ALTER TABLE "FunderDocument" DROP CONSTRAINT "FunderDocument_funderId_fkey";

-- DropForeignKey
ALTER TABLE "FunderDocument" DROP CONSTRAINT "FunderDocument_responsibleId_fkey";

-- DropForeignKey
ALTER TABLE "FunderDocument" DROP CONSTRAINT "FunderDocument_uploadedById_fkey";

-- DropForeignKey
ALTER TABLE "FunderConsent" DROP CONSTRAINT "FunderConsent_funderId_fkey";

-- DropTable
DROP TABLE "Beneficiary";

-- DropTable
DROP TABLE "BeneficiaryInteraction";

-- DropTable
DROP TABLE "BeneficiaryDocument";

-- DropTable
DROP TABLE "BeneficiaryNeed";

-- DropTable
DROP TABLE "BeneficiaryBenefit";

-- DropTable
DROP TABLE "BeneficiaryParticipation";

-- DropTable
DROP TABLE "Partner";

-- DropTable
DROP TABLE "PartnerContact";

-- DropTable
DROP TABLE "PartnerProgram";

-- DropTable
DROP TABLE "PartnerAgreement";

-- DropTable
DROP TABLE "PartnerAgreementVersion";

-- DropTable
DROP TABLE "PartnerInteraction";

-- DropTable
DROP TABLE "PartnerMilestone";

-- DropTable
DROP TABLE "PartnerContribution";

-- DropTable
DROP TABLE "PartnerFunderLink";

-- DropTable
DROP TABLE "PartnerOpportunity";

-- DropTable
DROP TABLE "PartnerImpactIndicator";

-- DropTable
DROP TABLE "PartnerDocument";

-- DropTable
DROP TABLE "PartnerLocation";

-- DropTable
DROP TABLE "PartnerConsent";

-- DropTable
DROP TABLE "PartnerCustomFieldDefinition";

-- DropTable
DROP TABLE "Funder";

-- DropTable
DROP TABLE "FunderContact";

-- DropTable
DROP TABLE "FunderProgram";

-- DropTable
DROP TABLE "FundingGrant";

-- DropTable
DROP TABLE "GrantDisbursement";

-- DropTable
DROP TABLE "FunderOpportunity";

-- DropTable
DROP TABLE "FunderOpportunityDocument";

-- DropTable
DROP TABLE "FunderInteraction";

-- DropTable
DROP TABLE "FunderReport";

-- DropTable
DROP TABLE "FunderContract";

-- DropTable
DROP TABLE "FunderIndicator";

-- DropTable
DROP TABLE "FunderDocument";

-- DropTable
DROP TABLE "FunderConsent";

-- DropTable
DROP TABLE "FunderCustomFieldDefinition";

-- DropEnum
DROP TYPE "FollowUpStatus";

-- DropEnum
DROP TYPE "ConsentStatus";

-- DropEnum
DROP TYPE "DocumentValidationStatus";

-- DropEnum
DROP TYPE "BenefitKind";

-- DropEnum
DROP TYPE "BenefitStatus";

-- DropEnum
DROP TYPE "ParticipationStatus";

-- DropEnum
DROP TYPE "BeneficiaryType";

-- DropEnum
DROP TYPE "BeneficiaryStatus";

-- DropEnum
DROP TYPE "InteractionType";

-- DropEnum
DROP TYPE "NeedStatus";

-- DropEnum
DROP TYPE "PartnerLocationType";

-- DropEnum
DROP TYPE "PartnerRelationshipStatus";

-- DropEnum
DROP TYPE "PartnerCustomFieldType";

-- DropEnum
DROP TYPE "PartnerOpportunityStatus";

-- DropEnum
DROP TYPE "PartnerDocumentType";

-- DropEnum
DROP TYPE "PartnerDocumentStatus";

-- DropEnum
DROP TYPE "PartnerContributionType";

-- DropEnum
DROP TYPE "PartnerContributionPeriodicity";

-- DropEnum
DROP TYPE "PartnerType";

-- DropEnum
DROP TYPE "PartnershipKind";

-- DropEnum
DROP TYPE "PartnerProgramStatus";

-- DropEnum
DROP TYPE "PartnerAgreementType";

-- DropEnum
DROP TYPE "PartnerAgreementStatus";

-- DropEnum
DROP TYPE "PartnershipLevel";

-- DropEnum
DROP TYPE "PartnerOrganizationSize";

-- DropEnum
DROP TYPE "PartnerTier";

-- DropEnum
DROP TYPE "PartnerStatus";

-- DropEnum
DROP TYPE "PartnerInteractionType";

-- DropEnum
DROP TYPE "MilestoneStatus";

-- DropEnum
DROP TYPE "FunderType";

-- DropEnum
DROP TYPE "FunderStatus";

-- DropEnum
DROP TYPE "FunderContactRole";

-- DropEnum
DROP TYPE "FunderFundingType";

-- DropEnum
DROP TYPE "FunderTargetGroup";

-- DropEnum
DROP TYPE "FunderThematicArea";

-- DropEnum
DROP TYPE "GrantStatus";

-- DropEnum
DROP TYPE "DisbursementStatus";

-- DropEnum
DROP TYPE "FunderOpportunityStatus";

-- DropEnum
DROP TYPE "FunderOpportunityDocumentType";

-- DropEnum
DROP TYPE "FunderInteractionType";

-- DropEnum
DROP TYPE "FunderPartnerRelationType";

-- DropEnum
DROP TYPE "FunderReportType";

-- DropEnum
DROP TYPE "FunderReportPeriodicity";

-- DropEnum
DROP TYPE "FunderContractType";

-- DropEnum
DROP TYPE "FunderContractStatus";

-- DropEnum
DROP TYPE "FunderContractRenewal";

-- DropEnum
DROP TYPE "FunderIndicatorKey";

-- DropEnum
DROP TYPE "FunderDocumentType";

-- DropEnum
DROP TYPE "FunderDocumentStatus";

-- DropEnum
DROP TYPE "FunderCustomFieldType";

