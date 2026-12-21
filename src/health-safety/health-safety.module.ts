// src/health-safety/health-safety.module.ts
// Módulo 10 — Saúde, Segurança e Bem-estar no Trabalho (docs/saude-seguranca-bem-estar.md).
// Só acrescenta. Auditoria pela cadeia SHA-256 partilhada (regra 12). Reutiliza Cursos/Matrículas
// (formação), Automação (alertas), Uploads (anexos), Compliance (consentimentos) e PDF.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AutomationModule } from '../automation/automation.module';
import { PdfModule } from '../pdf/pdf.module';
import { EnrollmentsModule } from '../enrollments/enrollments.module';
import { EventsModule } from '../events/events.module';
import { ProcessStandardModule } from '../process-standard/process-standard.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { HsAccessService } from './hs-access.service';
import { HsAuditService } from './hs-audit.service';
import { HsConsentService } from './hs-consent.service';
import { HsRemindersService } from './hs-reminders.service';
import { HsOnboardingController } from './hs-onboarding.controller';
import { HsOnboardingService } from './hs-onboarding.service';
import { HsMeService } from './hs-me.service';
import { HsMeController } from './hs-me.controller';
import { HsSettingsController } from './settings/hs-settings.controller';
import { HsSettingsService } from './settings/hs-settings.service';
import { HsRisksController } from './risk-management/hs-risks.controller';
import { HsRisksService } from './risk-management/hs-risks.service';
import { HsOccupationalController } from './occupational-health/hs-occupational.controller';
import { HsOccupationalService } from './occupational-health/hs-occupational.service';
import { HsExamsController } from './medical-exams/hs-exams.controller';
import { HsExamsService } from './medical-exams/hs-exams.service';
import { HsPpeController } from './ppe/hs-ppe.controller';
import { HsPpeService } from './ppe/hs-ppe.service';
import { HsTrainingController } from './safety-training/hs-training.controller';
import { HsTrainingService } from './safety-training/hs-training.service';
import { HsIncidentsController } from './incidents/hs-incidents.controller';
import { HsIncidentsService } from './incidents/hs-incidents.service';
import { HsActionsService } from './incidents/hs-actions.service';
import {
  HsInspectionsController,
  HsPoliciesController,
} from './safety-policies/hs-policies.controller';
import { HsPoliciesService } from './safety-policies/hs-policies.service';
import { HsEmergencyController } from './safety-policies/hs-emergency.controller';
import { HsEmergencyService } from './safety-policies/hs-emergency.service';
import { HsInspectionsService } from './safety-policies/hs-inspections.service';
import { HsWellbeingController } from './wellbeing/hs-wellbeing.controller';
import { HsWellbeingService } from './wellbeing/hs-wellbeing.service';
import { HsIndicatorsController } from './safety-indicators/hs-indicators.controller';
import { HsIndicatorsService } from './safety-indicators/hs-indicators.service';

@Module({
  imports: [
    PrismaModule,
    CommonAuditModule,
    UploadsModule,
    AutomationModule,
    PdfModule,
    EnrollmentsModule,
    ComplianceModule,
    EventsModule,
    ProcessStandardModule,
  ],
  controllers: [
    HsSettingsController,
    HsRisksController,
    HsOccupationalController,
    HsExamsController,
    HsPpeController,
    HsTrainingController,
    HsIncidentsController,
    HsPoliciesController,
    HsInspectionsController,
    HsEmergencyController,
    HsWellbeingController,
    HsIndicatorsController,
    HsOnboardingController,
    HsMeController,
  ],
  providers: [
    HsAuditService,
    HsSettingsService,
    HsAccessService,
    HsConsentService,
    HsRisksService,
    HsOccupationalService,
    HsExamsService,
    HsPpeService,
    HsTrainingService,
    HsActionsService,
    HsIncidentsService,
    HsPoliciesService,
    HsInspectionsService,
    HsEmergencyService,
    HsWellbeingService,
    HsIndicatorsService,
    HsRemindersService,
    HsOnboardingService,
    HsMeService,
  ],
  exports: [
    HsIncidentsService,
    HsSettingsService,
    HsAccessService,
    HsAuditService,
    HsTrainingService,
    HsIndicatorsService,
  ],
})
export class HealthSafetyModule {}
