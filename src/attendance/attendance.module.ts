import { Module } from '@nestjs/common';
import { AttendanceService } from './attendance.service';
import { AttendanceController } from './attendance.controller';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule } from '../common/modules/audit.module';
import { LeaveManagementModule } from '../leave-management/leave-management.module';
import { TaAuditService } from './core/ta-audit.service';
import { TaContextService } from './core/ta-context.service';
import { TaSettingsController } from './settings/ta-settings.controller';
import { TaSettingsService } from './settings/ta-settings.service';
import { SchedulesController } from './schedules/schedules.controller';
import { SchedulesService } from './schedules/schedules.service';

// Módulo Time & Attendance (docs/assiduidade-horarios.md): as abas novas entram uma a uma,
// cada uma como controller/service/dto na sua pasta, sob a rota `time-attendance/*`
// (a rota legada `attendance/:id` apanharia qualquer sub-rota nova — ver route shadowing).
@Module({
  imports: [PrismaModule, AuditModule, LeaveManagementModule],
  providers: [AttendanceService, TaAuditService, TaContextService, TaSettingsService, SchedulesService],
  controllers: [AttendanceController, TaSettingsController, SchedulesController],
  exports: [AttendanceService, TaContextService, SchedulesService],
})
export class AttendanceModule {}
