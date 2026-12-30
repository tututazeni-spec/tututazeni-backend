// src/recruitment/recruitment.module.ts
// Módulo Recrutamento e Aquisição de Talentos (docs/recrutamento.md).
// As abas entram uma a uma, cada uma como controller/service/dto dentro da sua pasta.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MailModule } from '../mail/mail.module';
import { RecruitmentAuditService } from './recruitment-audit.service';
import { RecruitmentSettingsController } from './settings/recruitment-settings.controller';
import { RecruitmentSettingsService } from './settings/recruitment-settings.service';
import { RequisitionsController } from './requisitions/requisitions.controller';
import { RequisitionsService } from './requisitions/requisitions.service';
import { VacanciesController } from './vacancies/vacancies.controller';
import { VacanciesService } from './vacancies/vacancies.service';
import { CandidatesController } from './candidates/candidates.controller';
import { CandidatesService } from './candidates/candidates.service';
import { ApplicationsController } from './applications/applications.controller';
import { ApplicationsService } from './applications/applications.service';
import { InterviewsController } from './interviews/interviews.controller';
import { InterviewsService } from './interviews/interviews.service';
import { AssessmentsController } from './assessments/assessments.controller';
import { AssessmentsPublicController } from './assessments/assessments-public.controller';
import { AssessmentsService } from './assessments/assessments.service';
import { AiHrModule } from '../ai-hr/ai-hr.module';
import { CvScreeningController } from './cv-screening/cv-screening.controller';
import { CvScreeningService } from './cv-screening/cv-screening.service';
import { PdfModule } from '../pdf/pdf.module';
import { UsersModule } from '../users/users.module';
import { ReferencesController } from './references/references.controller';
import { ReferencesPublicController } from './references/references-public.controller';
import { ReferencesService } from './references/references.service';
import { OffersController } from './offers/offers.controller';
import { OffersPublicController } from './offers/offers-public.controller';
import { OffersService } from './offers/offers.service';
import { TalentPoolController } from './talent-pool/talent-pool.controller';
import { TalentPoolService } from './talent-pool/talent-pool.service';
import { AnalyticsController } from './analytics/analytics.controller';
import { AnalyticsService } from './analytics/analytics.service';
import { CareersPortalController } from './careers-portal/careers-portal.controller';
import { CareersPortalService } from './careers-portal/careers-portal.service';

@Module({
  imports: [
    PrismaModule,
    AuditModule,
    NotificationsModule,
    MailModule,
    AiHrModule,
    PdfModule,
    UsersModule,
  ],
  controllers: [
    RecruitmentSettingsController,
    RequisitionsController,
    VacanciesController,
    CandidatesController,
    ApplicationsController,
    CareersPortalController,
    InterviewsController,
    AssessmentsController,
    AssessmentsPublicController,
    CvScreeningController,
    ReferencesController,
    ReferencesPublicController,
    OffersController,
    OffersPublicController,
    TalentPoolController,
    AnalyticsController,
  ],
  providers: [
    RecruitmentAuditService,
    RecruitmentSettingsService,
    RequisitionsService,
    VacanciesService,
    CandidatesService,
    ApplicationsService,
    CareersPortalService,
    InterviewsService,
    AssessmentsService,
    CvScreeningService,
    ReferencesService,
    OffersService,
    TalentPoolService,
    AnalyticsService,
  ],
  exports: [
    AnalyticsService,
    RecruitmentAuditService,
    RecruitmentSettingsService,
    RequisitionsService,
    VacanciesService,
    CandidatesService,
    ApplicationsService,
  ],
})
export class RecruitmentModule {}
