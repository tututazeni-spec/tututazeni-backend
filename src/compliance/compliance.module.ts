// src/compliance/compliance.module.ts
// Módulo 17 — Conformidade, Auditoria e Governação (docs/modulo-17-conformidade-auditoria-governacao.md).
// Só acrescenta. Audit Trail, auditorias de RH, incidentes e pedidos de titulares reutilizam os
// serviços/modelos de Auditoria e Definições (uma só fonte de verdade, uma só cadeia SHA-256).
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../audit/audit.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ComplianceAuditService } from './compliance-audit.service';
import { ComplianceSettingsController } from './settings/compliance-settings.controller';
import { ComplianceSettingsService } from './settings/compliance-settings.service';
import { ObligationsController } from './obligations/obligations.controller';
import { ObligationsService } from './obligations/obligations.service';
import { PoliciesController } from './policies/policies.controller';
import { PoliciesService } from './policies/policies.service';
import { LaborLawController } from './labor-law/labor-law.controller';
import { LaborLawService } from './labor-law/labor-law.service';
import { PrivacyController } from './privacy/privacy.controller';
import { PrivacyService } from './privacy/privacy.service';
import { ConsentsController } from './consents/consents.controller';
import { ConsentsService } from './consents/consents.service';
import { RisksController } from './risks/risks.controller';
import { RisksService } from './risks/risks.service';
import { RetentionController } from './retention/retention.controller';
import { RetentionService } from './retention/retention.service';
import { IncidentsController } from './incidents/incidents.controller';
import { IncidentsService } from './incidents/incidents.service';
import { HrAuditsController } from './hr-audits/hr-audits.controller';
import { HrAuditsService } from './hr-audits/hr-audits.service';
import { ComplianceDashboardController } from './dashboard/compliance-dashboard.controller';
import { ComplianceDashboardService } from './dashboard/compliance-dashboard.service';

@Module({
  imports: [PrismaModule, CommonAuditModule, AuditModule, NotificationsModule],
  controllers: [
    ComplianceSettingsController,
    ObligationsController,
    PoliciesController,
    LaborLawController,
    PrivacyController,
    ConsentsController,
    RisksController,
    RetentionController,
    IncidentsController,
    HrAuditsController,
    ComplianceDashboardController,
  ],
  providers: [
    ComplianceAuditService,
    ComplianceSettingsService,
    ObligationsService,
    PoliciesService,
    LaborLawService,
    PrivacyService,
    ConsentsService,
    RisksService,
    RetentionService,
    IncidentsService,
    HrAuditsService,
    ComplianceDashboardService,
  ],
  // ConsentsService fica exportado para outros módulos (ex.: Isis) exigirem consentimento.
  exports: [ConsentsService, ComplianceSettingsService],
})
export class ComplianceModule {}
