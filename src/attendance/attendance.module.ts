import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LeaveManagementModule } from '../leave-management/leave-management.module';
import { ABSENCE_PROVIDER, LeaveAbsenceProvider } from './core/absence-provider';
import { HealthSafetyAbsenceProvider } from './core/health-safety-absence-provider';
import {
  CompositeAbsenceProvider,
  DisciplinarySuspensionAbsenceProvider,
} from './core/suspension-absence-provider';
import { TaAuditService } from './core/ta-audit.service';
import { TaContextService } from './core/ta-context.service';
import { TaNotifyService } from './core/ta-notify.service';
import { TaSettingsController } from './settings/ta-settings.controller';
import { TaSettingsService } from './settings/ta-settings.service';
import { TaPrivacyController } from './settings/ta-privacy.controller';
import { TaPrivacyService } from './settings/ta-privacy.service';
import { SchedulesController } from './schedules/schedules.controller';
import { SchedulesService } from './schedules/schedules.service';
import { DevicePunchController, TimeClockController } from './time-clock/time-clock.controller';
import { TimeClockService } from './time-clock/time-clock.service';
import { AttendanceRecordsController } from './attendance-records/attendance-records.controller';
import { AttendanceRecordsService } from './attendance-records/attendance-records.service';
import { ShiftsController } from './shifts/shifts.controller';
import { ShiftsService } from './shifts/shifts.service';
import { TimeBankController } from './time-bank/time-bank.controller';
import { TimeBankService } from './time-bank/time-bank.service';
import { OvertimeController } from './overtime/overtime.controller';
import { OvertimeService } from './overtime/overtime.service';
import { AbsenceCalendarController } from './absence-calendar/absence-calendar.controller';
import { AbsenceCalendarService } from './absence-calendar/absence-calendar.service';
import { RostersController } from './rosters/rosters.controller';
import { RostersService } from './rosters/rosters.service';
import { AttendanceControlController } from './attendance-control/attendance-control.controller';
import { AlertsService } from './attendance-control/alerts.service';
import { ReportsService } from './attendance-control/reports.service';

// Módulo Time & Attendance (docs/assiduidade-horarios.md): cada aba é um controller/service/dto na
// sua pasta, sob a rota `time-attendance/*` (a rota legada `attendance/:id` apanharia qualquer
// sub-rota nova — ver route shadowing). Férias/licenças vêm do módulo Leave via `AbsenceProvider`.
@Module({
  imports: [PrismaModule, AuditModule, NotificationsModule, LeaveManagementModule],
  providers: [
    AttendanceService,
    TaAuditService,
    TaContextService,
    TaNotifyService,
    TaSettingsService,
    TaPrivacyService,
    SchedulesService,
    TimeClockService,
    AttendanceRecordsService,
    ShiftsService,
    TimeBankService,
    OvertimeService,
    AbsenceCalendarService,
    RostersService,
    AlertsService,
    ReportsService,
    LeaveAbsenceProvider,
    // Suspensões do módulo 11 (só leitura) somadas às licenças/faltas validadas.
    DisciplinarySuspensionAbsenceProvider,
    // Módulo 10: baixas por acidente e exames ocupacionais como ausência justificada (só leitura).
    HealthSafetyAbsenceProvider,
    { provide: ABSENCE_PROVIDER, useClass: CompositeAbsenceProvider },
  ],
  controllers: [
    AttendanceController,
    TaSettingsController,
    TaPrivacyController,
    SchedulesController,
    TimeClockController,
    DevicePunchController,
    AttendanceRecordsController,
    ShiftsController,
    TimeBankController,
    OvertimeController,
    AbsenceCalendarController,
    RostersController,
    AttendanceControlController,
  ],
  exports: [
    ReportsService,
    AttendanceService,
    TaContextService,
    SchedulesService,
    TimeClockService,
    AttendanceRecordsService,
    AlertsService,
  ],
})
export class AttendanceModule {}
