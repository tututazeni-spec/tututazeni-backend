// src/recruitment/recruitment.module.ts
// Módulo Recrutamento e Aquisição de Talentos (docs/recrutamento.md).
// As abas entram uma a uma, cada uma como controller/service/dto dentro da sua pasta.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RecruitmentAuditService } from './recruitment-audit.service';
import { RecruitmentSettingsController } from './settings/recruitment-settings.controller';
import { RecruitmentSettingsService } from './settings/recruitment-settings.service';
import { RequisitionsController } from './requisitions/requisitions.controller';
import { RequisitionsService } from './requisitions/requisitions.service';
import { VacanciesController } from './vacancies/vacancies.controller';
import { VacanciesService } from './vacancies/vacancies.service';

@Module({
  imports: [PrismaModule, AuditModule, NotificationsModule],
  controllers: [RecruitmentSettingsController, RequisitionsController, VacanciesController],
  providers: [
    RecruitmentAuditService,
    RecruitmentSettingsService,
    RequisitionsService,
    VacanciesService,
  ],
  exports: [
    RecruitmentAuditService,
    RecruitmentSettingsService,
    RequisitionsService,
    VacanciesService,
  ],
})
export class RecruitmentModule {}
