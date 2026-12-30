// src/reports/reports.controller.ts
import {
  Controller,
  Get,
  Post,
  Delete,
  Body,
  Param,
  Query,
  ParseIntPipe,
  UseGuards,
  Header,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ReportsService } from './reports.service';
import { reportScope } from './report-scope';
import { cell } from './catalog/tabular';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CurrentUser, Roles, CurrentUserData } from '../common/decorators';
import { ReportFilterDto, SaveReportDto, CreateScheduleDto } from './reports.dto';
import { ReportCategory } from '@prisma/client';

import { ADMIN_RH_LEADERSHIP_ROLES, ADMIN_RH_ROLES } from '../auth/enums/role-groups';

// ALL_MGMT hand-rolava ['ADMIN','RH','LIDER','DIRECTOR'] e omitia GESTOR — o
// papel canónico de "gestor de equipa" (ver Role em role.enum.ts) — trancando
// qualquer gestor de linha real fora de todos os relatórios deste módulo.
// Mesmo padrão já encontrado em dashboard/dashboard-rh/engagement.
const ALL_MGMT = ADMIN_RH_LEADERSHIP_ROLES;
const ADMIN = ADMIN_RH_ROLES;

const TURNOVER_HEADERS = [
  'Total',
  'Inativos',
  'Admissões no período',
  'Saídas no período',
  'Rotatividade (%)',
  'Retenção (%)',
];

function turnoverRow(s: {
  total: number;
  inactive: number;
  newInPeriod: number;
  leftInPeriod: number;
  turnoverRate: number;
  retentionRate: number;
}): Record<string, number> {
  const values = [
    s.total,
    s.inactive,
    s.newInPeriod,
    s.leftInPeriod,
    s.turnoverRate,
    s.retentionRate,
  ];
  return Object.fromEntries(TURNOVER_HEADERS.map((h, i) => [h, values[i]]));
}

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly svc: ReportsService) {}

  // ─── HR Reports ──────────────────────────────────────────────

  @Get('hr/headcount')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Headcount por período, departamento e cargo' })
  headcount(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.headcountReport(filter, reportScope(user));
  }

  @Get('hr/turnover')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Turnover, retenção e admissões/saídas' })
  turnover(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.turnoverReport(filter, reportScope(user));
  }

  @Get('hr/attendance')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Relatório de presenças' })
  attendance(
    @Query('from') from: string,
    @Query('to') to: string,
    @CurrentUser() user: CurrentUserData,
    @Query('departmentId') deptId?: string,
  ) {
    return this.svc.attendanceReport(from, to, deptId ? +deptId : undefined, reportScope(user));
  }

  @Get('hr/payroll')
  @Roles(...ADMIN)
  @ApiOperation({ summary: 'Resumo da folha salarial por período' })
  payroll(@Query('period') period: string) {
    return this.svc.payrollSummary(period);
  }

  // ─── Learning Reports ─────────────────────────────────────────

  @Get('learning/training')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Relatório de formação — conclusões, abandono, top cursos' })
  training(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.trainingReportFull(filter, reportScope(user));
  }

  @Get('learning/skill-gap')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Gaps de competências por departamento e skill' })
  skillGap(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.skillGapReport(filter, reportScope(user));
  }

  // ─── Performance Reports ──────────────────────────────────────

  @Get('performance')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Performance — avaliações, distribuição, top performers, em risco' })
  performance(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.performanceReportFull(filter, reportScope(user));
  }

  // Legacy endpoint compatibility
  @Get('performance/by-period')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: '[Legacy] Performance por período' })
  performanceLegacy(
    @Query('period') period: string,
    @CurrentUser() user: CurrentUserData,
    @Query('departmentId') deptId?: string,
  ) {
    return this.svc.performanceReport(period, deptId ? +deptId : undefined, reportScope(user));
  }

  @Get('evaluations')
  @Roles(...ALL_MGMT)
  @ApiOperation({
    summary: 'Relatório de avaliações formais (EXAM) — notas, aprovação, departamento',
  })
  evaluations(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.evaluationsReportFull(filter, reportScope(user));
  }

  // ─── Engagement Reports ───────────────────────────────────────

  @Get('engagement')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Engagement — surveys, eNPS, reconhecimento, humor' })
  engagement(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.engagementReport(filter, reportScope(user));
  }

  // ─── Talent Reports ───────────────────────────────────────────

  @Get('talent')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Talent intelligence — HiPos, PDI, sucessão, competências' })
  talent(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.talentReport(filter, reportScope(user));
  }

  // ─── Compliance ───────────────────────────────────────────────

  @Get('compliance')
  @Roles(...ADMIN)
  @ApiOperation({ summary: 'Compliance — formações obrigatórias, certificações, auditoria' })
  compliance(@Query() filter: ReportFilterDto) {
    return this.svc.complianceReport(filter);
  }

  // ─── Competency gap (legacy compat) ──────────────────────────

  @Get('competency-gap')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Gaps de competências (legacy)' })
  competencyGap(@CurrentUser() user: CurrentUserData, @Query('departmentId') deptId?: string) {
    return this.svc.competencyGapReport(deptId ? +deptId : undefined, reportScope(user));
  }

  // ─── Platform Usage ───────────────────────────────────────────

  @Get('operational/usage')
  @Roles(...ADMIN)
  @ApiOperation({ summary: 'Uso da plataforma — conteúdos, sessões, utilizadores activos' })
  usage(@Query() filter: ReportFilterDto) {
    return this.svc.platformUsageReport(filter);
  }

  // ─── AI Insights ─────────────────────────────────────────────

  @Get('insights')
  @Roles(...ALL_MGMT)
  @ApiOperation({
    summary: 'Insights inteligentes — padrões, riscos e recomendações de toda a plataforma',
  })
  insights(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    return this.svc.getInsights(filter, reportScope(user));
  }

  // ─── Saved Reports ────────────────────────────────────────────

  @Get('saved')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Listar relatórios guardados do utilizador' })
  listSaved(@CurrentUser() user: CurrentUserData, @Query('category') category?: ReportCategory) {
    return this.svc.listSavedReports(user.id, category);
  }

  @Post('saved')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Guardar relatório personalizado' })
  saveReport(@CurrentUser() user: CurrentUserData, @Body() dto: SaveReportDto) {
    return this.svc.saveReport(user.id, dto);
  }

  @Delete('saved/:id')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Remover relatório guardado' })
  deleteReport(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.deleteReport(id, user);
  }

  // ─── Schedules ────────────────────────────────────────────────

  @Post('schedules')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Agendar relatório recorrente com distribuição por email' })
  createSchedule(@CurrentUser() user: CurrentUserData, @Body() dto: CreateScheduleDto) {
    return this.svc.createSchedule(user.id, dto);
  }

  @Get('schedules')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Listar agendamentos activos' })
  listSchedules(@CurrentUser() user: CurrentUserData) {
    return this.svc.listSchedules(user.id);
  }

  @Delete('schedules/:id')
  @Roles(...ALL_MGMT)
  @ApiOperation({ summary: 'Cancelar agendamento' })
  deleteSchedule(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: CurrentUserData) {
    return this.svc.deleteSchedule(id, user);
  }

  // ─── CSV Export ───────────────────────────────────────────────

  @Get('export/headcount-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="colaboradores.csv"')
  @ApiOperation({ summary: 'Exportar headcount como CSV' })
  async exportHeadcountCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.headcountReport(filter, reportScope(user));
    const rows = [
      ...data.byDepartment.map(d => ({ Grupo: 'Departamento', Nome: d.name, Quantidade: d.count })),
      ...data.byPosition.map(p => ({ Grupo: 'Cargo', Nome: p.name, Quantidade: p.count })),
    ];
    return this.svc.exportToCsv(rows, ['Grupo', 'Nome', 'Quantidade']);
  }

  @Get('export/turnover-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="rotatividade.csv"')
  @ApiOperation({ summary: 'Exportar turnover como CSV' })
  async exportTurnoverCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.turnoverReport(filter, reportScope(user));
    return this.svc.exportToCsv([turnoverRow(data.summary)], TURNOVER_HEADERS);
  }

  @Get('export/training-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="formacao.csv"')
  @ApiOperation({ summary: 'Exportar relatório de formação como CSV' })
  async exportTrainingCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.trainingReportFull(filter, reportScope(user));
    const rows = data.topCourses.map(c => ({
      Curso: c.course?.title,
      Categoria: cell(c.course?.category),
      Inscrições: c.enrollments,
      Conclusões: c.completions,
      'Taxa de conclusão (%)': c.completionRate,
    }));
    return this.svc.exportToCsv(rows, [
      'Curso',
      'Categoria',
      'Inscrições',
      'Conclusões',
      'Taxa de conclusão (%)',
    ]);
  }

  @Get('export/engagement-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="envolvimento.csv"')
  @ApiOperation({ summary: 'Exportar relatório de envolvimento como CSV' })
  async exportEngagementCsv(
    @Query() filter: ReportFilterDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const data = await this.svc.engagementReport(filter, reportScope(user));
    const rows = data.surveys.map(s => ({
      Título: s.title,
      Tipo: cell(s.type),
      Respostas: s.responses,
      'Pontuação média': s.avgScore,
    }));
    return this.svc.exportToCsv(rows, ['Título', 'Tipo', 'Respostas', 'Pontuação média']);
  }

  @Get('export/talent-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="talento.csv"')
  @ApiOperation({ summary: 'Exportar relatório de talento como CSV' })
  async exportTalentCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.talentReport(filter, reportScope(user));
    const rows = data.successionPlans.map(sp => ({
      Cargo: sp.position?.name,
      Nível: cell(sp.position?.level),
      Candidato: sp.candidate?.fullName,
      Preparação: cell(sp.readiness),
    }));
    return this.svc.exportToCsv(rows, ['Cargo', 'Nível', 'Candidato', 'Preparação']);
  }

  @Get('export/compliance-csv')
  @Roles(...ADMIN)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="conformidade.csv"')
  @ApiOperation({ summary: 'Exportar relatório de compliance como CSV' })
  async exportComplianceCsv(@Query() filter: ReportFilterDto) {
    const data = await this.svc.complianceReport(filter);
    const rows = data.recentCertifications.map(c => ({
      Colaborador: c.user?.fullName,
      Departamento: c.user?.department?.name,
      Tipo: cell(c.type),
      Código: c.code,
      'Emitido em': cell(c.issuedAt),
    }));
    return this.svc.exportToCsv(rows, [
      'Colaborador',
      'Departamento',
      'Tipo',
      'Código',
      'Emitido em',
    ]);
  }

  @Get('export/usage-csv')
  @Roles(...ADMIN)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="utilizacao.csv"')
  @ApiOperation({ summary: 'Exportar relatório de uso da plataforma como CSV' })
  async exportUsageCsv(@Query() filter: ReportFilterDto) {
    const data = await this.svc.platformUsageReport(filter);
    const rows = data.topContent.map(tc => ({
      Conteúdo: tc.content?.title,
      Tipo: cell(tc.content?.type),
      Visualizações: tc.views,
    }));
    return this.svc.exportToCsv(rows, ['Conteúdo', 'Tipo', 'Visualizações']);
  }

  @Get('export/skill-gap-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="lacunas-competencias.csv"')
  @ApiOperation({ summary: 'Exportar gaps de competências como CSV' })
  async exportSkillGapCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.skillGapReport(filter, reportScope(user));
    const rows = data.skills.map(s => ({
      Competência: s.competency?.name,
      Tipo: cell(s.competency?.type),
      Colaboradores: s.count,
      'Colaboradores com lacuna': s.usersWithGap,
      'Lacuna média': s.avgGap,
    }));
    return this.svc.exportToCsv(rows, [
      'Competência',
      'Tipo',
      'Colaboradores',
      'Colaboradores com lacuna',
      'Lacuna média',
    ]);
  }

  @Get('export/performance-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="desempenho.csv"')
  @ApiOperation({ summary: 'Exportar relatório de performance como CSV' })
  async exportPerfCsv(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.performanceReportFull(filter, reportScope(user));
    const rows = data.topPerformers.map(r => ({
      Nome: r.user?.fullName,
      Departamento: r.user?.department?.name,
      Cargo: r.user?.position?.name,
      Pontuação: r.score,
      Tipo: cell(r.type),
    }));
    return this.svc.exportToCsv(rows, ['Nome', 'Departamento', 'Cargo', 'Pontuação', 'Tipo']);
  }

  @Get('export/evaluations-csv')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="avaliacoes.csv"')
  @ApiOperation({ summary: 'Exportar relatório de avaliações como CSV' })
  async exportEvaluationsCsv(
    @Query() filter: ReportFilterDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const rows = await this.evaluationRows(filter, user);
    return this.svc.exportToCsv(rows, ['Colaborador', 'Departamento', 'Nota']);
  }

  @Get('export/evaluations-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="avaliacoes.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de avaliações como XLSX' })
  async exportEvaluationsXlsx(
    @Query() filter: ReportFilterDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const rows = await this.evaluationRows(filter, user);
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Colaborador', 'Departamento', 'Nota'],
      'Avaliações',
    );
    return new StreamableFile(buffer);
  }

  private async evaluationRows(filter: ReportFilterDto, user: CurrentUserData) {
    const data = await this.svc.evaluationsReportFull(filter, reportScope(user));
    return data.topPerformers.map(r => ({
      Colaborador: r.user?.fullName,
      Departamento: r.user?.department?.name,
      Nota: r.score,
    }));
  }

  // ─── XLSX Export ──────────────────────────────────────────────

  @Get('export/headcount-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="colaboradores.xlsx"')
  @ApiOperation({ summary: 'Exportar headcount como XLSX' })
  async exportHeadcountXlsx(
    @Query() filter: ReportFilterDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const data = await this.svc.headcountReport(filter, reportScope(user));
    const rows = [
      ...data.byDepartment.map(d => ({ Grupo: 'Departamento', Nome: d.name, Quantidade: d.count })),
      ...data.byPosition.map(p => ({ Grupo: 'Cargo', Nome: p.name, Quantidade: p.count })),
    ];
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Grupo', 'Nome', 'Quantidade'],
      'Colaboradores',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/turnover-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="rotatividade.xlsx"')
  @ApiOperation({ summary: 'Exportar turnover como XLSX' })
  async exportTurnoverXlsx(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.turnoverReport(filter, reportScope(user));
    const buffer = await this.svc.exportToXlsx(
      [turnoverRow(data.summary)],
      TURNOVER_HEADERS,
      'Rotatividade',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/training-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="formacao.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de formação como XLSX' })
  async exportTrainingXlsx(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.trainingReportFull(filter, reportScope(user));
    const rows = data.topCourses.map(c => ({
      Curso: c.course?.title,
      Categoria: cell(c.course?.category),
      Inscrições: c.enrollments,
      Conclusões: c.completions,
      'Taxa de conclusão (%)': c.completionRate,
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Curso', 'Categoria', 'Inscrições', 'Conclusões', 'Taxa de conclusão (%)'],
      'Formação',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/engagement-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="envolvimento.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de envolvimento como XLSX' })
  async exportEngagementXlsx(
    @Query() filter: ReportFilterDto,
    @CurrentUser() user: CurrentUserData,
  ) {
    const data = await this.svc.engagementReport(filter, reportScope(user));
    const rows = data.surveys.map(s => ({
      Título: s.title,
      Tipo: cell(s.type),
      Respostas: s.responses,
      'Pontuação média': s.avgScore,
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Título', 'Tipo', 'Respostas', 'Pontuação média'],
      'Envolvimento',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/talent-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="talento.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de talento como XLSX' })
  async exportTalentXlsx(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.talentReport(filter, reportScope(user));
    const rows = data.successionPlans.map(sp => ({
      Cargo: sp.position?.name,
      Nível: cell(sp.position?.level),
      Candidato: sp.candidate?.fullName,
      Preparação: cell(sp.readiness),
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Cargo', 'Nível', 'Candidato', 'Preparação'],
      'Talento',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/compliance-xlsx')
  @Roles(...ADMIN)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="conformidade.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de compliance como XLSX' })
  async exportComplianceXlsx(@Query() filter: ReportFilterDto) {
    const data = await this.svc.complianceReport(filter);
    const rows = data.recentCertifications.map(c => ({
      Colaborador: c.user?.fullName,
      Departamento: c.user?.department?.name,
      Tipo: cell(c.type),
      Código: c.code,
      'Emitido em': cell(c.issuedAt),
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Colaborador', 'Departamento', 'Tipo', 'Código', 'Emitido em'],
      'Conformidade',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/usage-xlsx')
  @Roles(...ADMIN)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="utilizacao.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de uso da plataforma como XLSX' })
  async exportUsageXlsx(@Query() filter: ReportFilterDto) {
    const data = await this.svc.platformUsageReport(filter);
    const rows = data.topContent.map(tc => ({
      Conteúdo: tc.content?.title,
      Tipo: cell(tc.content?.type),
      Visualizações: tc.views,
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Conteúdo', 'Tipo', 'Visualizações'],
      'Uso da Plataforma',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/skill-gap-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="lacunas-competencias.xlsx"')
  @ApiOperation({ summary: 'Exportar gaps de competências como XLSX' })
  async exportSkillGapXlsx(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.skillGapReport(filter, reportScope(user));
    const rows = data.skills.map(s => ({
      Competência: s.competency?.name,
      Tipo: cell(s.competency?.type),
      Colaboradores: s.count,
      'Colaboradores com lacuna': s.usersWithGap,
      'Lacuna média': s.avgGap,
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Competência', 'Tipo', 'Colaboradores', 'Colaboradores com lacuna', 'Lacuna média'],
      'Lacunas de Competências',
    );
    return new StreamableFile(buffer);
  }

  @Get('export/performance-xlsx')
  @Roles(...ALL_MGMT)
  @Header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @Header('Content-Disposition', 'attachment; filename="desempenho.xlsx"')
  @ApiOperation({ summary: 'Exportar relatório de performance como XLSX' })
  async exportPerfXlsx(@Query() filter: ReportFilterDto, @CurrentUser() user: CurrentUserData) {
    const data = await this.svc.performanceReportFull(filter, reportScope(user));
    const rows = data.topPerformers.map(r => ({
      Nome: r.user?.fullName,
      Departamento: r.user?.department?.name,
      Cargo: r.user?.position?.name,
      Pontuação: r.score,
      Tipo: cell(r.type),
    }));
    const buffer = await this.svc.exportToXlsx(
      rows,
      ['Nome', 'Departamento', 'Cargo', 'Pontuação', 'Tipo'],
      'Desempenho',
    );
    return new StreamableFile(buffer);
  }
}
