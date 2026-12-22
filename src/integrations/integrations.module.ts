// src/integrations/integrations.module.ts
// Módulo 19 — Integrações e Gestão de API (docs/modulo-19-integracoes-gestao-api.md). Só acrescenta:
// reutiliza chaves/webhooks (ApiIntegrationModule), Assiduidade (TimeClockService), Folha (Prisma),
// Notificações e a cadeia de auditoria partilhada (regra 12). @Global porque exporta o canal de
// e-mail (MailService), o registo de uso (ApiKeyGuard) e os serviços de BI/LMS (API pública).
import { Global, Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { MAIL_CHANNEL } from '../mail/mail-channel';
import { NotificationsModule } from '../notifications/notifications.module';
import { PrismaModule } from '../prisma/prisma.module';
import { IntApiUsageService } from './api-management/int-api-usage.service';
import { IntApiService } from './api-management/int-api.service';
import { IntBankService } from './bank/int-bank.service';
import { IntBiService } from './bi/int-bi.service';
import { IntBiometricService } from './biometric/int-biometric.service';
import { IntCalendarService } from './calendar/int-calendar.service';
import { IntConnectorTester } from './connectors/int-connector.tester';
import { IntConnectorsService } from './connectors/int-connectors.service';
import { IntDashboardService } from './dashboard/int-dashboard.service';
import { IntEmailService } from './email/int-email.service';
import { IntFinanceService } from './finance/int-finance.service';
import { IntAuditService } from './int-audit.service';
import { IntContextService } from './int-context.service';
import { IntNotifyService } from './int-notify.service';
import {
  IntApiController,
  IntBankController,
  IntBiController,
  IntBiometricController,
  IntBiometricIngestController,
  IntCalendarController,
  IntCalendarPublicController,
  IntConnectorsController,
  IntDashboardController,
  IntEmailController,
  IntFinanceController,
  IntLmsController,
  IntSyncController,
} from './int.controllers';
import { IntLmsService } from './lms/int-lms.service';
import { IntSyncService } from './sync/int-sync.service';

@Global()
@Module({
  imports: [PrismaModule, CommonAuditModule, NotificationsModule, AttendanceModule],
  controllers: [
    IntDashboardController,
    IntApiController,
    IntConnectorsController,
    IntSyncController,
    IntFinanceController,
    IntBankController,
    IntEmailController,
    IntCalendarController,
    IntCalendarPublicController,
    IntLmsController,
    IntBiController,
    IntBiometricController,
    IntBiometricIngestController,
  ],
  providers: [
    IntContextService,
    IntAuditService,
    IntNotifyService,
    IntConnectorTester,
    IntConnectorsService,
    IntSyncService,
    IntApiUsageService,
    IntApiService,
    IntEmailService,
    { provide: MAIL_CHANNEL, useExisting: IntEmailService },
    IntBankService,
    IntFinanceService,
    IntBiometricService,
    IntCalendarService,
    IntLmsService,
    IntBiService,
    IntDashboardService,
  ],
  exports: [MAIL_CHANNEL, IntApiUsageService, IntBiService, IntLmsService],
})
export class IntegrationsModule {}
