// src/labour-relations/labour-relations.module.ts
// Módulo 11 — Relações Laborais e Gestão Disciplinar (docs/relacoes-laborais-disciplinar.md).
// Só acrescenta. Auditoria pela cadeia SHA-256 partilhada (regra 12). Cada aba entra como
// sub-pasta própria, na ordem do plano de execução.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { UploadsModule } from '../uploads/uploads.module';
import { AutomationModule } from '../automation/automation.module';
import { HealthSafetyModule } from '../health-safety/health-safety.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { LrAuditService } from './lr-audit.service';
import { LrSettingsController } from './settings/lr-settings.controller';
import { LrSettingsService } from './settings/lr-settings.service';
import { LrCatalogsController } from './catalogs/lr-catalogs.controller';
import { LrCatalogsService } from './catalogs/lr-catalogs.service';
import { LrCaseAccessController } from './case-access/lr-case-access.controller';
import { LrCaseAccessService } from './case-access/lr-case-access.service';
import { LrOccurrencesController } from './occurrences/lr-occurrences.controller';
import { LrOccurrencesService } from './occurrences/lr-occurrences.service';
import { LrDisciplinaryController } from './disciplinary/lr-disciplinary.controller';
import { LrDisciplinaryService } from './disciplinary/lr-disciplinary.service';
import { LrCalendarService } from './disciplinary/lr-calendar.service';
import { LrDisciplinaryDocumentsController } from './disciplinary/lr-disciplinary-documents.controller';
import { LrDisciplinaryDocumentsService } from './disciplinary/lr-disciplinary-documents.service';
import { LrDeadlineRemindersService } from './disciplinary/lr-deadline-reminders.service';

@Module({
  imports: [PrismaModule, CommonAuditModule, UploadsModule, AutomationModule, HealthSafetyModule],
  controllers: [
    LrSettingsController,
    LrCatalogsController,
    LrCaseAccessController,
    LrOccurrencesController,
    LrDisciplinaryController,
    LrDisciplinaryDocumentsController,
  ],
  providers: [
    LrAuditService,
    LrSettingsService,
    LrCatalogsService,
    LrCaseAccessService,
    LrOccurrencesService,
    LrDisciplinaryService,
    LrCalendarService,
    LrDisciplinaryDocumentsService,
    LrDeadlineRemindersService,
  ],
  exports: [LrSettingsService, LrCaseAccessService, LrAuditService],
})
export class LabourRelationsModule {}
