// Catálogo da Central de Relatórios para os relatórios que vivem noutros
// módulos. Cada entrada chama o serviço do próprio módulo (mesmas fórmulas e
// mesmo âmbito) e converte o resultado para o formato tabular comum.
import { formatAmount, formatMoney } from '../../common/utils/money-format.util';
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ReportCategory } from '@prisma/client';
import { Role } from '../../auth/enums/role.enum';
import {
  ADMIN_RH_AUDITOR_ROLES,
  ADMIN_RH_DIRECTOR_ROLES,
  ADMIN_RH_ROLES,
} from '../../auth/enums/role-groups';
import { isPrivileged } from '../../common/authz/ownership';
import type { CurrentUserData } from '../../common/types/current-user';
import { buildCsvString } from '../../common/utils/csv-export.util';
import { buildXlsxBuffer } from '../../common/utils/xlsx-export.util';
import { TA_READ_ROLES } from '../../attendance/core/ta.constants';
import { ReportsService as AttendanceReportsService } from '../../attendance/attendance-control/reports.service';
import { CompetenciesService } from '../../competencies/competencies.service';
import { CoursesService } from '../../courses/courses.service';
import { DepartmentsService } from '../../departments/departments.service';
import { Evaluation360Service } from '../../evaluation360/evaluation360.service';
import { EventsService } from '../../events/events.service';
import { HsIndicatorsService } from '../../health-safety/safety-indicators/hs-indicators.service';
import { LeaveReportKind } from '../../leave-management/leave-management.dto';
import { LeaveReportsService, REPORT_CATALOG } from '../../leave-management/leave-reports.service';
import { LiveClassesService } from '../../live-classes/live-classes.service';
import { OnboardingService } from '../../onboarding/onboarding.service';
import { PayrollInsightsService } from '../../payroll/reports/payroll-insights.service';
import { AnalyticsService as RecruitmentAnalyticsService } from '../../recruitment/analytics/analytics.service';
import { RECRUITMENT_ADMIN_ROLES } from '../../recruitment/recruitment.constants';
import { RoiReportsService } from '../../roi-impact/roi-reports.service';
import { TrainingService } from '../../trainings/trainings.service';
import { WfpReportService } from '../../workforce-planning/reports/wfp-report.service';
import { WFP_READ_ROLES } from '../../workforce-planning/wfp.constants';
import { AggregateReportsService } from './aggregate-reports.service';
import type { CatalogCategory, CatalogEntry, CatalogFilters } from './catalog.types';
import { TabularReport, cell, toRows, toTabular } from './tabular';

const day = (d: Date): string => d.toISOString().slice(0, 10);

@Injectable()
export class ReportCatalogService {
  private readonly entries: CatalogEntry[];

  constructor(
    private readonly payroll: PayrollInsightsService,
    private readonly attendance: AttendanceReportsService,
    private readonly leave: LeaveReportsService,
    private readonly recruitment: RecruitmentAnalyticsService,
    private readonly hs: HsIndicatorsService,
    private readonly wfp: WfpReportService,
    private readonly roi: RoiReportsService,
    private readonly courses: CoursesService,
    private readonly trainings: TrainingService,
    private readonly liveClasses: LiveClassesService,
    private readonly events: EventsService,
    private readonly onboarding: OnboardingService,
    private readonly competencies: CompetenciesService,
    private readonly evaluation360: Evaluation360Service,
    private readonly departments: DepartmentsService,
    private readonly aggregate: AggregateReportsService,
  ) {
    this.entries = [
      ...this.payrollEntries(),
      ...this.attendanceEntries(),
      ...this.leaveEntries(),
      ...this.moduleEntries(),
      ...this.aggregateEntries(),
    ];
  }

  private allowed(user: CurrentUserData): CatalogEntry[] {
    return this.entries.filter(e => isPrivileged(user, [...e.roles]));
  }

  list(user: CurrentUserData) {
    return this.allowed(user).map(e => ({
      id: `CAT_${e.key}`,
      key: e.key,
      reportKey: e.key,
      name: e.name,
      description: e.description,
      category: e.category,
      saveCategory: e.saveCategory,
      byDepartment: e.byDepartment ?? false,
      source: 'catalog' as const,
    }));
  }

  async run(
    user: CurrentUserData,
    key: string,
    query: { from?: string; to?: string; departmentId?: number },
  ): Promise<TabularReport> {
    const entry = this.entries.find(e => e.key === key);
    if (!entry) throw new NotFoundException('Relatório não encontrado');
    if (!isPrivileged(user, [...entry.roles]))
      throw new ForbiddenException('Sem acesso a este relatório.');
    const to = query.to ? new Date(query.to) : new Date();
    // Retenção precisa de coortes antigas; os restantes começam no início do ano.
    const years = key === 'retention' ? 3 : 0;
    const from = query.from
      ? new Date(query.from)
      : new Date(Date.UTC(to.getUTCFullYear() - years, 0, 1));
    const body = await entry.run(user, { from, to, departmentId: query.departmentId });
    return { title: entry.name, ...body, generatedAt: new Date() };
  }

  /** Nome do ficheiro exportado: o título do relatório, sem acentos. */
  fileName(key: string): string {
    const name = this.entries.find(e => e.key === key)?.name ?? 'relatorio';
    return name
      .normalize('NFD')
      .replace(/\p{Diacritic}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  async export(
    user: CurrentUserData,
    key: string,
    query: { from?: string; to?: string; departmentId?: number },
    format: 'csv' | 'xlsx',
  ): Promise<string | Buffer> {
    const report = await this.run(user, key, query);
    const { headers, rows, money } = toRows(report, key.startsWith('payroll-'));
    if (format === 'xlsx')
      return buildXlsxBuffer(rows, headers, 'Relatório', (i, h) => money[i].has(h));
    const text = rows.map((r, i) =>
      Object.fromEntries(
        Object.entries(r).map(([h, v]) => [h, money[i].has(h) ? formatMoney(v as number) : v]),
      ),
    );
    return buildCsvString(text, headers);
  }

  // ─── Entradas ────────────────────────────────────────────────

  private entry(
    key: string,
    name: string,
    description: string,
    category: CatalogCategory,
    saveCategory: ReportCategory,
    roles: readonly Role[],
    run: CatalogEntry['run'],
    byDepartment = true,
  ): CatalogEntry {
    return { key, name, description, category, saveCategory, roles, run, byDepartment };
  }

  private payrollEntries(): CatalogEntry[] {
    const types: Array<[string, string, string]> = [
      ['monthly-payroll', 'Folha salarial mensal', 'Totais por período de processamento.'],
      ['earnings', 'Proventos', 'Salário base, subsídios, horas extra e bónus.'],
      ['deductions', 'Descontos', 'INSS, IRT e outros descontos.'],
      ['by-department', 'Custos salariais por departamento', 'Massa salarial por departamento.'],
      ['by-unit', 'Custos salariais por unidade', 'Massa salarial por unidade.'],
      ['by-position', 'Custos salariais por cargo', 'Massa salarial por cargo.'],
      ['evolution', 'Evolução salarial', 'Variação da massa salarial entre períodos.'],
      ['receipts', 'Recibos de vencimento', 'Emitidos, confirmados, contestados e pendentes.'],
      ['payments', 'Pagamentos salariais', 'Estado dos pagamentos.'],
    ];
    return types.map(([type, name, description]) =>
      this.entry(
        `payroll-${type}`,
        name,
        description,
        'PAYROLL',
        ReportCategory.FINANCIAL,
        ADMIN_RH_ROLES,
        async (_user, f) => {
          const r = await this.payroll.report(type, {
            year: f.to.getUTCFullYear(),
            departmentId: f.departmentId,
          });
          return toTabular({ totals: 'totals' in r ? r.totals : undefined, rows: r.rows });
        },
      ),
    );
  }

  private attendanceEntries(): CatalogEntry[] {
    const types = [
      ['ABSENTEEISM', 'absenteeism', 'Absentismo', 'Faltas justificadas e injustificadas.'],
      ['LATENESS', 'lateness', 'Atrasos', 'Atrasos por colaborador.'],
      ['OVERTIME', 'overtime', 'Horas extra', 'Horas extra por colaborador.'],
      ['TIMEBANK', 'timebank', 'Banco de horas', 'Saldos do banco de horas.'],
    ] as const;
    return types.map(([type, slug, name, description]) =>
      this.entry(
        `attendance-${slug}`,
        name,
        description,
        'ATTENDANCE',
        ReportCategory.OPERATIONAL,
        TA_READ_ROLES,
        async (user, f) => {
          const t = await this.attendance.table(user, {
            type,
            from: day(f.from),
            to: day(f.to),
            departmentId: f.departmentId,
          });
          return { summary: [], sections: [t] };
        },
      ),
    );
  }

  private leaveEntries(): CatalogEntry[] {
    return REPORT_CATALOG.map(meta =>
      this.entry(
        `leave-${meta.kind.toLowerCase().replace(/_/g, '-')}`,
        meta.title,
        meta.description,
        'LEAVE',
        ReportCategory.OPERATIONAL,
        ADMIN_RH_ROLES,
        async (user, f) => {
          const r = await this.leave.run(
            meta.kind as LeaveReportKind,
            { from: day(f.from), to: day(f.to), departmentId: f.departmentId },
            user,
          );
          const rows = r.totals ? [...r.rows, r.totals] : r.rows;
          return {
            summary: [],
            sections: [{ title: r.title, columns: r.columns, rows }],
            notes: r.truncated ? ['Resultado truncado: aperte o período ou o departamento.'] : [],
          };
        },
      ),
    );
  }

  private moduleEntries(): CatalogEntry[] {
    const year = (f: CatalogFilters) => f.to.getUTCFullYear();
    const range = (f: CatalogFilters) => ({ from: day(f.from), to: day(f.to) });
    const hr = ADMIN_RH_ROLES;
    const L = ReportCategory.LEARNING;
    return [
      this.entry(
        'recruitment',
        'Análise do recrutamento',
        'Tempos, custos, funil e fontes.',
        'RECRUITMENT',
        ReportCategory.HR,
        [...RECRUITMENT_ADMIN_ROLES, Role.DIRECTOR, Role.AUDITOR],
        async (user, f) =>
          toTabular(
            await this.recruitment.overview(user, {
              ...range(f),
              departmentId: f.departmentId,
            }),
          ),
      ),
      this.entry(
        'hs-indicators',
        'Indicadores de Saúde e Segurança',
        'Indicadores reativos e preventivos do período.',
        'HEALTH_SAFETY',
        ReportCategory.COMPLIANCE,
        hr,
        async (user, f) =>
          toTabular(await this.hs.dashboard(user, f.from, f.to, { departmentId: f.departmentId })),
      ),
      this.entry(
        'workforce-headcount',
        'Planeamento da força de trabalho',
        'Efetivo aprovado vs. real, vagas e movimentos.',
        'PLANNING',
        ReportCategory.HR,
        WFP_READ_ROLES,
        async user => {
          const d = await this.wfp.build(user, 'headcount');
          return {
            summary: d.kpis.map(k => ({ label: k.label, value: k.value })),
            sections: d.tables.map(t => ({
              title: t.title,
              columns: t.headers.map((h, i) => ({ key: `c${i}`, label: h })),
              rows: t.rows.map(r => Object.fromEntries(r.map((v, i) => [`c${i}`, cell(v)]))),
            })),
          };
        },
        false,
      ),
      this.entry(
        'roi-by-dimension',
        'ROI por dimensão',
        'ROI por departamento, unidade e tipo de iniciativa.',
        'ROI',
        ReportCategory.FINANCIAL,
        ADMIN_RH_DIRECTOR_ROLES,
        async (_u, f) =>
          toTabular(await this.roi.roiByDimension({ ...range(f), departmentId: f.departmentId })),
      ),
      this.entry(
        'roi-budget-execution',
        'Execução orçamental da Academia',
        'Orçamento previsto vs. realizado.',
        'ROI',
        ReportCategory.FINANCIAL,
        ADMIN_RH_DIRECTOR_ROLES,
        async (_u, f) =>
          toTabular(await this.roi.budgetExecution({ ...range(f), departmentId: f.departmentId })),
      ),
      this.entry(
        'roi-top-initiatives',
        'Melhores iniciativas por ROI',
        'Iniciativas com maior retorno.',
        'ROI',
        ReportCategory.FINANCIAL,
        ADMIN_RH_DIRECTOR_ROLES,
        async (_u, f) =>
          toTabular(
            await this.roi.topInitiativesByRoi({ ...range(f), departmentId: f.departmentId }),
          ),
      ),
      this.entry(
        'roi-executive-summary',
        'Resumo executivo de ROI e impacto',
        'Síntese para a Administração.',
        'ROI',
        ReportCategory.FINANCIAL,
        ADMIN_RH_DIRECTOR_ROLES,
        async (_u, f) =>
          toTabular(await this.roi.executiveSummary({ ...range(f), departmentId: f.departmentId })),
      ),
      this.entry(
        'courses',
        'Cursos',
        'Inscrições, conclusão, progresso e avaliações dos cursos.',
        'LEARNING',
        L,
        hr,
        async () => toTabular(await this.courses.getCourseReports()),
        false,
      ),
      this.entry(
        'trainings',
        'Formações',
        'Execução, participantes, horas, custos e satisfação.',
        'LEARNING',
        L,
        hr,
        async (_u, f) =>
          toTabular(
            await this.trainings.getReports({ year: year(f), departmentId: f.departmentId }),
          ),
      ),
      this.entry(
        'live-classes',
        'Aulas ao vivo',
        'Aulas realizadas, presenças e desempenho por formador.',
        'LEARNING',
        L,
        [...hr, Role.LIDER],
        async (user, f) =>
          toTabular(
            await this.liveClasses.getReports(
              { year: year(f), departmentId: f.departmentId },
              await this.liveClasses.ownerScope(user),
            ),
          ),
      ),
      this.entry(
        'events',
        'Eventos corporativos',
        'Participação, check-ins, custos, satisfação e NPS.',
        'ENGAGEMENT',
        ReportCategory.ENGAGEMENT,
        hr,
        async (_u, f) =>
          toTabular(await this.events.getReports({ year: year(f), departmentId: f.departmentId })),
      ),
      this.entry(
        'onboarding',
        'Onboarding',
        'Planos de integração, tarefas e documentos.',
        'HR',
        ReportCategory.HR,
        hr,
        async (_u, f) =>
          toTabular(
            await this.onboarding.getReportsOverview({
              ...range(f),
              departmentId: f.departmentId,
            }),
          ),
      ),
      this.entry(
        'competencies',
        'Mapa de competências',
        'Proficiência, lacunas e competências críticas.',
        'TALENT',
        ReportCategory.TALENT,
        hr,
        async (_u, f) =>
          toTabular(await this.competencies.getReports({ departmentId: f.departmentId })),
      ),
      this.entry(
        'evaluation360',
        'Avaliação 360°',
        'Médias globais e por competência (agregado).',
        'PERFORMANCE',
        ReportCategory.PERFORMANCE,
        hr,
        async () => toTabular(await this.evaluation360.getOrganizationalAnalytics({})),
        false,
      ),
      this.entry(
        'departments',
        'Estrutura organizacional',
        'Efetivo, posições, admissões, saídas e antiguidade.',
        'HR',
        ReportCategory.HR,
        hr,
        async (_u, f) =>
          toTabular(
            await this.departments.getReports({ ...range(f), departmentId: f.departmentId }),
          ),
      ),
    ];
  }

  private aggregateEntries(): CatalogEntry[] {
    return [
      this.entry(
        'labour-relations',
        'Relações laborais (agregado)',
        'Contagens anónimas de ocorrências e processos.',
        'LABOUR',
        ReportCategory.COMPLIANCE,
        ADMIN_RH_ROLES,
        (_u, f) => this.aggregate.labourRelations(f.from, f.to, f.departmentId),
      ),
      this.entry(
        'service-desk',
        'Atendimento e suporte',
        'Volume, SLA de primeira resposta e tempo de resolução.',
        'SERVICE_DESK',
        ReportCategory.OPERATIONAL,
        ADMIN_RH_ROLES,
        (_u, f) => this.aggregate.serviceDesk(f.from, f.to),
        false,
      ),
      this.entry(
        'regulatory-obligations',
        'Obrigações regulamentares',
        'Calendário de prazos, estado e comprovativos.',
        'REGULATORY',
        ReportCategory.COMPLIANCE,
        ADMIN_RH_AUDITOR_ROLES,
        (_u, f) => this.aggregate.regulatory(f.from, f.to),
        false,
      ),
      this.entry(
        'retention',
        'Retenção por corte',
        'Retenção aos 6, 12 e 24 meses por trimestre de admissão.',
        'HR',
        ReportCategory.HR,
        ADMIN_RH_DIRECTOR_ROLES,
        (_u, f) => this.aggregate.retention(f.from, f.to, f.departmentId),
      ),
    ];
  }
}
