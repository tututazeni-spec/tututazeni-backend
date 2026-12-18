import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { LeaveManagementModule } from '../leave-management/leave-management.module';
import { TaAuditService } from './core/ta-audit.service';
import { TaContextService } from './core/ta-context.service';
import { TaSettingsController } from './settings/ta-settings.controller';
import { TaSettingsService } from './settings/ta-settings.service';
import { SchedulesController } from './schedules/schedules.controller';
import { SchedulesService } from './schedules/schedules.service';
import { TaNotifyService } from './core/ta-notify.service';
import { DevicePunchController, TimeClockController } from './time-clock/time-clock.controller';
import { TimeClockService } from './time-clock/time-clock.service';
import { ABSENCE_PROVIDER, LeaveAbsenceProvider } from './core/absence-provider';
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

// Módulo Time & Attendance (docs/assiduidade-horarios.md): as abas novas entram uma a uma,
// cada uma como controller/service/dto na sua pasta, sob a rota `time-attendance/*`
// (a rota legada `attendance/:id` apanharia qualquer sub-rota nova — ver route shadowing).
@Module({
  imports: [PrismaModule, AuditModule, NotificationsModule, LeaveManagementModule],
  providers: [
    AttendanceService,
    TaAuditService,
    TaContextService,
    TaSettingsService,
    TaNotifyService,
    SchedulesService,
    TimeClockService,
    AttendanceRecordsService,
    ShiftsService,
    TimeBankService,
    OvertimeService,
    AbsenceCalendarService,
    RostersService,
    { provide: ABSENCE_PROVIDER, useClass: LeaveAbsenceProvider },
  ],
  controllers: [
    AttendanceController,
    TaSettingsController,
    SchedulesController,
    TimeClockController,
    DevicePunchController,
    AttendanceRecordsController,
    ShiftsController,
    TimeBankController,
    OvertimeController,
    AbsenceCalendarController,
    RostersController,
  ],
  exports: [AttendanceService, TaContextService, SchedulesService, TimeClockService, AttendanceRecordsService],
})
export class AttendanceModule {}
