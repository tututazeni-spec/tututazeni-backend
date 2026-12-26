// src/workforce-planning/workforce-planning.module.ts
// Módulo 12 — Planeamento Estratégico da Força de Trabalho (docs/planeamento-forca-de-trabalho.md).
// Só acrescenta: lê Users/Organization/Competências/Payroll/Recrutamento/Assiduidade e nunca os
// altera. Auditoria pela cadeia SHA-256 partilhada (regra 12). Cada aba é uma sub-pasta.
import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuditModule as CommonAuditModule } from '../common/modules/audit.module';
import { AutomationModule } from '../automation/automation.module';
import { RecruitmentModule } from '../recruitment/recruitment.module';
import { AiHrModule } from '../ai-hr/ai-hr.module';
import { WfpReportController } from './reports/wfp-report.controller';
import { WfpReportService } from './reports/wfp-report.service';
import { WfpAccessService } from './wfp-access.service';
import { WfpApprovalService } from './wfp-approval.service';
import { WfpAuditService } from './wfp-audit.service';
import { WfpDataService } from './wfp-data.service';
import { WfpOverviewController } from './wfp-overview.controller';
import { WfpOverviewService } from './wfp-overview.service';
import { WfpRemindersService } from './wfp-reminders.service';
import { WfpSettingsController } from './settings/wfp-settings.controller';
import { WfpSettingsService } from './settings/wfp-settings.service';
import { WfpHeadcountController } from './headcount/wfp-headcount.controller';
import { WfpHeadcountService } from './headcount/wfp-headcount.service';
import { WfpSnapshotCron } from './headcount/wfp-snapshot.cron';
import { WfpPlansController } from './staffing-forecast/wfp-plans.controller';
import { WfpPlansService } from './staffing-forecast/wfp-plans.service';
import { WfpNeedsController } from './hiring-needs/wfp-needs.controller';
import { WfpNeedsService } from './hiring-needs/wfp-needs.service';
import { WfpSkillsController } from './skills-planning/wfp-skills.controller';
import { WfpSkillsService } from './skills-planning/wfp-skills.service';
import { WfpGapController } from './skills-gap/wfp-gap.controller';
import { WfpGapService } from './skills-gap/wfp-gap.service';
import { WfpBudgetController } from './hr-budget/wfp-budget.controller';
import { WfpBudgetService } from './hr-budget/wfp-budget.service';
import { WfpSuccessionController } from './succession/wfp-succession.controller';
import { WfpSuccessionService } from './succession/wfp-succession.service';
import { WfpScenariosController } from './scenarios/wfp-scenarios.controller';
import { WfpScenariosService } from './scenarios/wfp-scenarios.service';
import { WfpProductivityController } from './productivity/wfp-productivity.controller';
import { WfpProductivityService } from './productivity/wfp-productivity.service';

@Module({
  imports: [PrismaModule, CommonAuditModule, AutomationModule, RecruitmentModule, AiHrModule],
  controllers: [
    WfpOverviewController,
    WfpSettingsController,
    WfpHeadcountController,
    WfpPlansController,
    WfpNeedsController,
    WfpSkillsController,
    WfpGapController,
    WfpBudgetController,
    WfpSuccessionController,
    WfpScenariosController,
    WfpReportController,
    WfpProductivityController,
  ],
  providers: [
    WfpAccessService,
    WfpApprovalService,
    WfpAuditService,
    WfpDataService,
    WfpSettingsService,
    WfpHeadcountService,
    WfpSnapshotCron,
    WfpPlansService,
    WfpNeedsService,
    WfpSkillsService,
    WfpGapService,
    WfpBudgetService,
    WfpSuccessionService,
    WfpScenariosService,
    WfpReportService,
    WfpProductivityService,
    WfpOverviewService,
    WfpRemindersService,
  ],
  exports: [WfpReportService, WfpOverviewService, WfpSettingsService, WfpDataService],
})
export class WorkforcePlanningModule {}
