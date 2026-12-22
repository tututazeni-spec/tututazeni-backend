// src/assessments/assessments.module.ts
import { Module } from '@nestjs/common';
import { AssessmentsService } from './assessments.service';
import { AssessmentsController } from './assessments.controller';
import { AssessmentsExportService } from './assessments-export.service';
import { PrismaModule } from '../prisma/prisma.module';
import { AdmConfigModule } from '../administration/adm-config.module';

@Module({
  imports: [PrismaModule, AdmConfigModule],
  providers: [AssessmentsService, AssessmentsExportService],
  controllers: [AssessmentsController],
  exports: [AssessmentsService],
})
export class AssessmentsModule {}
