import { Module } from '@nestjs/common';
import { AttendanceModule } from '../../attendance/attendance.module';
import { CompetenciesModule } from '../../competencies/competencies.module';
import { CoursesModule } from '../../courses/courses.module';
import { DepartmentsModule } from '../../departments/departments.module';
import { Evaluation360Module } from '../../evaluation360/evaluation360.module';
import { EventsModule } from '../../events/events.module';
import { HealthSafetyModule } from '../../health-safety/health-safety.module';
import { LeaveManagementModule } from '../../leave-management/leave-management.module';
import { LiveClassesModule } from '../../live-classes/live-classes.module';
import { OnboardingModule } from '../../onboarding/onboarding.module';
import { PayslipsModule } from '../../payroll/payroll.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { RecruitmentModule } from '../../recruitment/recruitment.module';
import { RoiImpactModule } from '../../roi-impact/roi-impact.module';
import { TrainingModule } from '../../trainings/trainings.module';
import { WorkforcePlanningModule } from '../../workforce-planning/workforce-planning.module';
import { ReportsModule } from '../reports.module';
import { AggregateReportsService } from './aggregate-reports.service';
import { ReportCatalogController } from './report-catalog.controller';
import { ReportCatalogService } from './report-catalog.service';

@Module({
  imports: [
    PrismaModule,
    ReportsModule,
    AttendanceModule,
    CompetenciesModule,
    CoursesModule,
    DepartmentsModule,
    Evaluation360Module,
    EventsModule,
    HealthSafetyModule,
    LeaveManagementModule,
    LiveClassesModule,
    OnboardingModule,
    PayslipsModule,
    RecruitmentModule,
    RoiImpactModule,
    TrainingModule,
    WorkforcePlanningModule,
  ],
  providers: [ReportCatalogService, AggregateReportsService],
  controllers: [ReportCatalogController],
})
export class ReportCatalogModule {}
