// src/reports/reports.module.ts
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';
import { MetricsAggregationModule } from '../metrics-aggregation/metrics-aggregation.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MailModule } from '../mail/mail.module';
import { ReportScheduleRunner } from './report-schedule.runner';

@Module({
  imports: [PrismaModule, MetricsAggregationModule, NotificationsModule, MailModule],
  providers: [ReportsService, ReportScheduleRunner],
  controllers: [ReportsController],
  exports: [ReportsService],
})
export class ReportsModule {}
