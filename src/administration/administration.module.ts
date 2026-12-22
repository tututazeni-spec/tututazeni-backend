// src/administration/administration.module.ts
// Módulo 20 — Administração da Plataforma Empresarial
// (docs/modulo-20-administracao-plataforma-empresarial.md). Só acrescenta: estende TenantConfig
// (empresa), Unit (unidades) e reutiliza Department, Licença e Módulos, Monitorização, Users e a
// cadeia de auditoria partilhada (regra 12). Cada aba é uma sub-pasta.
import { Module } from '@nestjs/common';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { MonitoringModule } from '../monitoring/monitoring.module';
import { ADM_FEATURE_FLAG_RESOLVER } from '../common/feature-flags/feature-flag.tokens';
import { PrismaModule } from '../prisma/prisma.module';
import { SettingsModule } from '../settings/settings.module';
import { UsersModule } from '../users/users.module';
import {
  AdmAppVersionController,
  AdmCompaniesController,
  AdmCustomFieldsController,
  AdmDashboardController,
  AdmDataTransferController,
  AdmFormsController,
  AdmGlobalSettingsController,
  AdmLocationsController,
  AdmModuleSettingsController,
  AdmMonitoringController,
  AdmOrgUnitsController,
  AdmReleasesController,
  AdmTemplatesController,
} from './adm.controllers';
import { AdmAuditService } from './adm-audit.service';
import { AdmConfigModule } from './adm-config.module';
import { AdmCompaniesService } from './companies/adm-companies.service';
import { AdmCustomFieldsService } from './custom-fields/adm-custom-fields.service';
import { AdmDashboardService } from './dashboard/adm-dashboard.service';
import { AdmDataTransferService } from './data-transfer/adm-data-transfer.service';
import { AdmTransferPurgeCron } from './data-transfer/adm-transfer-purge.cron';
import { AdmFormsService } from './forms/adm-forms.service';
import { AdmLocationsService } from './locations/adm-locations.service';
import { AdmMonitoringService } from './monitoring/adm-monitoring.service';
import { AdmOrgUnitsService } from './org-units/adm-org-units.service';
import { AdmReleasesService } from './releases/adm-releases.service';
import { AdmSettingsService } from './settings/adm-settings.service';
import { AdmTemplatesService } from './templates/adm-templates.service';

@Module({
  imports: [
    PrismaModule,
    AdmConfigModule,
    CommonAuditModule,
    SettingsModule,
    MonitoringModule,
    UsersModule,
  ],
  controllers: [
    AdmDashboardController,
    AdmCompaniesController,
    AdmOrgUnitsController,
    AdmLocationsController,
    AdmGlobalSettingsController,
    AdmModuleSettingsController,
    AdmFormsController,
    AdmCustomFieldsController,
    AdmTemplatesController,
    AdmDataTransferController,
    AdmReleasesController,
    AdmAppVersionController,
    AdmMonitoringController,
  ],
  providers: [
    AdmAuditService,
    AdmCompaniesService,
    AdmOrgUnitsService,
    AdmLocationsService,
    AdmSettingsService,
    AdmFormsService,
    AdmCustomFieldsService,
    AdmTemplatesService,
    AdmDataTransferService,
    AdmTransferPurgeCron,
    AdmReleasesService,
    { provide: ADM_FEATURE_FLAG_RESOLVER, useExisting: AdmReleasesService },
    AdmMonitoringService,
    AdmDashboardService,
  ],
  // O AdmConfigService é o ponto de entrada para outros módulos adotarem (migração gradual).
  exports: [
    AdmConfigModule,
    AdmReleasesService,
    ADM_FEATURE_FLAG_RESOLVER,
    AdmFormsService,
    AdmCustomFieldsService,
  ],
})
export class AdministrationModule {}
