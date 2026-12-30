import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { envValidationSchema } from './config/env.validation';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppThrottlerGuard } from './common/security/upload-throttle';
import { buildThrottlerOptions } from './common/config/throttler.config';
import { LoggerModule } from 'nestjs-pino';
import { sanitizeLogObject } from './common/logging/sanitize';
import { randomUUID } from 'node:crypto';
import { getRequestContext } from './common/logging/request-context';

// MÓDULOS ORIGINAIS
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { InstructorInvitesModule } from './instructor-invites/instructor-invites.module';
import { DepartmentsModule } from './departments/departments.module';
import { CoursesModule } from './courses/courses.module';
import { CourseModulesModule } from './course-modules/course-modules.module';
import { EnrollmentsModule } from './enrollments/enrollments.module';
import { AssessmentsModule } from './assessments/assessments.module';
// CompetenciesModule único junta CompetenciesController (/competencies) e
// CompetencyMapController (/competency-map) — ex-CompetencyMapModule,
// fundido lá como "Competências".
import { CompetenciesModule } from './competencies/competencies.module';
import { DevelopmentPlansModule } from './development-plans/development-plans.module';
// SuccessionModule — módulo Career, secção 7 (Sucessão): cargos críticos,
// planos de sucessão, matriz e dashboard. Removido por engano na limpeza de
// "módulos legados" (#295) junto com módulos efectivamente mortos
// (leadership, engagement, avatar-training…); restaurado porque é o motor
// real por trás do separador "Sucessão" da spec docs/04-modulo-career.md.
import { SuccessionModule } from './succession/succession.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { LiveClassesModule } from './live-classes/live-classes.module';
import { MobileModule } from './mobile/mobile.module';
import { ScalabilityModule } from './scalability/scalability.module';
import { SettingsModule } from './settings/settings.module';
import { MonitoringModule } from './monitoring/monitoring.module';
import { TrainingModule } from './trainings/trainings.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { ExecutiveReportsModule } from './executive-reports/executive-reports.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AuditModule } from './audit/audit.module';
import { ComplianceModule } from './compliance/compliance.module';
import { AiHrModule } from './ai-hr/ai-hr.module';
import { LabourRelationsModule } from './labour-relations/labour-relations.module';
import { HealthSafetyModule } from './health-safety/health-safety.module';
import { WorkforcePlanningModule } from './workforce-planning/workforce-planning.module';
import { AdministrationModule } from './administration/administration.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { UploadsModule } from './uploads/uploads.module';
import { FilesModule } from './common/files/files.module';
import { AiTutorModule } from './ai-tutor/ai-tutor.module';
import { AvatarTrainingModule } from './avatar-training/avatar-training.module';
import { RecycleBinModule } from './recycle-bin/recycle-bin.module';
import { EventsModule } from './events/events.module';
import { CertificatesModule } from './certificates/certificates.module';
// UsersModule único junta UsersController (/users), EmployeesController
// (/employees) e RolesPermissionsController (/roles-permissions) — ex-
// EmployeesModule e ex-RolesPermissionsModule, fundidos lá como "Utilizadores".

// MÓDULOS NOVOS — RH
import { AttendanceModule } from './attendance/attendance.module';
import { LeaveManagementModule } from './leave-management/leave-management.module';
import { PayslipsModule } from './payroll/payroll.module';
import { WorkDeclarationModule } from './work-declaration/work-declaration.module';
import { RecruitmentModule } from './recruitment/recruitment.module';
import { DeclarationsModule } from './declarations/declarations.module';
import { DocumentRepositoryModule } from './document-repository/document-repository.module';

// MÓDULOS NOVOS — TALENTO E CARREIRA
// CareerModule único junta CareerController (/career) e CareerPlansController
// (/career-plans) — ex-CareerPlansModule, fundido aqui.
import { CareerModule } from './career/career.module';
import { EvaluationModule } from './evaluation/evaluation.module';
import { Evaluation360Module } from './evaluation360/evaluation360.module';

// MÓDULOS NOVOS — DASHBOARD E RELATÓRIOS
import { DashboardModule } from './dashboard/dashboard.module';
import { DashboardRhModule } from './dashboard-rh/dashboard-rh.module';
import { ReportsModule } from './reports/reports.module';
import { ReportCatalogModule } from './reports/catalog/report-catalog.module';
import { RoiImpactModule } from './roi-impact/roi-impact.module';
import { HistoryModule } from './history/history.module';

// MÓDULOS NOVOS — ORGANIZAÇÃO E ACESSOS
import { AclModule } from './acl/acl.module';

// MÓDULOS NOVOS — PROCESSOS E INTEGRAÇÃO
import { ProcessStandardModule } from './process-standard/process-standard.module';
import { ApiIntegrationModule } from './api-integration/api-integration.module';
import { AutomationModule } from './automation/automation.module';
import { SearchModule } from './search/search.module';
import { PdfModule } from './pdf/pdf.module';
// LibraryModule único junta LibraryController (/library — repositório
// documental), ContentLibraryController (/content-library — catálogo
// multimédia) e KnowledgeController (/knowledge — base de conhecimento) —
// ex-ContentLibraryModule e ex-KnowledgeModule, fundidos aqui.
import { LibraryModule } from './library/library.module';
import { DashboardInstitutionalModule } from './dashboard-institutional/dashboard-institutional.module';
import { HealthModule } from './health/health.module';
import { MetricsModule } from './metrics/metrics.module';
import { FeatureFlagsModule } from './common/feature-flags/feature-flags.module';
import { BillingModule } from './billing/billing.module';
import { PublicApiModule } from './public-api/public-api.module';
import { SupportModule } from './support/support.module';
import { LegalModule } from './legal/legal.module';
import { ProductExperienceModule } from './product-experience/product-experience.module';

// INFRA
import { QueueModule } from './queue/queue.module';
import { CacheModule } from './cache/cache.module';
import { SessionRevocationModule } from './auth/session-revocation.module';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { ClusterCronLockService } from './common/scheduling/cluster-cron-lock.service';

const accessPath = (url = ''): string => url.split('?')[0];

@Module({
  imports: [
    // Único registo: chamar forRoot() em mais módulos duplica todos os @Cron da app.
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
      validationOptions: { abortEarly: false },
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? 'info',
        // Uma linha de acesso por pedido, emitida no `finish` da resposta — cobre também
        // 401/403/404 rejeitados antes do handler. Health e métricas ficam de fora (ruído).
        autoLogging: { ignore: req => /^\/(health|metrics)(\/|\?|$)/.test(req.url ?? '') },
        customLogLevel: (_req, res, err) =>
          err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
        customSuccessMessage: (req, res) =>
          `${req.method} ${accessPath(req.url)} ${res.statusCode}`,
        customErrorMessage: (req, res) => `${req.method} ${accessPath(req.url)} ${res.statusCode}`,
        customSuccessObject: (req, _res, val) => ({
          ...val,
          route: (req as { route?: { path?: string } }).route?.path ?? null,
        }),
        customErrorObject: (req, _res, _err, val) => ({
          ...val,
          route: (req as { route?: { path?: string } }).route?.path ?? null,
        }),
        // Sem headers/query/body no log de acesso: a query pode trazer tokens (reset, convite).
        serializers: {
          req: (r: { method: string; url: string }) => ({
            method: r.method,
            path: accessPath(r.url),
          }),
          res: (r: { statusCode: number }) => ({ statusCode: r.statusCode }),
        },
        genReqId: (req, res) => {
          const incoming = req.headers['x-request-id'];
          const id = (Array.isArray(incoming) ? incoming[0] : incoming) || randomUUID();
          res.setHeader('x-request-id', id);
          return id;
        },
        customProps: req => ({ reqId: (req as { id?: string }).id }),
        // Injecta reqId/userId (via AsyncLocalStorage) em TODO log emitido durante o
        // pedido — inclusive nos `new Logger()` dos services, que passam pela mesma
        // instância pino sob o capô. Resolve a ausência de contexto sem obrigar a
        // reescrever a assinatura de cada chamada de log existente.
        mixin: () => getRequestContext(),
        formatters: { log: sanitizeLogObject },
        redact: {
          paths: [
            'req.headers.authorization',
            'req.headers.cookie',
            'req.body.password',
            'req.body.newPassword',
            'req.body.currentPassword',
            'req.body.oldPassword',
            'req.body.token',
            'req.body.nif',
            'req.body.nib',
            'res.headers["set-cookie"]',
          ],
          remove: true,
        },
        transport:
          process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test'
            ? { target: 'pino-pretty', options: { singleLine: true } }
            : undefined,
      },
    }),
    QueueModule,
    CacheModule,
    SessionRevocationModule,
    ThrottlerModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: buildThrottlerOptions,
    }),
    PrismaModule,
    AuthModule,
    UsersModule,
    InstructorInvitesModule,
    DepartmentsModule,
    CoursesModule,
    CourseModulesModule,
    EnrollmentsModule,
    AssessmentsModule,
    CompetenciesModule,
    DevelopmentPlansModule,
    SuccessionModule,
    OnboardingModule,
    LiveClassesModule,
    MobileModule,
    ScalabilityModule,
    SettingsModule,
    MonitoringModule,
    TrainingModule,
    AnalyticsModule,
    ExecutiveReportsModule,
    NotificationsModule,
    AuditModule,
    FilesModule,
    AiTutorModule,
    AvatarTrainingModule,
    RecycleBinModule,
    EventsModule,
    CertificatesModule,
    AttendanceModule,
    LeaveManagementModule,
    PayslipsModule,
    PdfModule,
    WorkDeclarationModule,
    RecruitmentModule,
    ComplianceModule,
    AiHrModule,
    LabourRelationsModule,
    HealthSafetyModule,
    WorkforcePlanningModule,
    AdministrationModule,
    IntegrationsModule,
    UploadsModule,
    DeclarationsModule,
    DocumentRepositoryModule,
    CareerModule,
    EvaluationModule,
    Evaluation360Module,
    DashboardModule,
    DashboardRhModule,
    ReportsModule,
    ReportCatalogModule,
    RoiImpactModule,
    HistoryModule,
    AclModule,
    ProcessStandardModule,
    ApiIntegrationModule,
    AutomationModule,
    SearchModule,
    LibraryModule,
    DashboardInstitutionalModule,
    HealthModule,
    MetricsModule,
    FeatureFlagsModule,
    BillingModule,
    PublicApiModule,
    SupportModule,
    LegalModule,
    ProductExperienceModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    ClusterCronLockService,
  ],
})
export class AppModule {}
