// src/executive-reports/executive-reports.service.ts
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ExecutiveReportsMetricsService } from './executive-reports.metrics.service';
import { ExecutiveReportsChartsService } from './executive-reports.charts.service';
import { ExecutiveReportsAuditService } from './executive-reports.audit.service';
import { UpdateKpiDefinitionDto } from './dto/executive-audit.dto';
import { EXECUTIVE_TABS, KPI_CATALOG, PRIMARY_KPI_CODES } from './executive-reports.kpi-catalog';
import type { KpiCode } from './executive-reports.kpi-catalog';
import { EXECUTIVE_KPI_STATES, type ExecutiveFiltersDto } from './dto/executive-filters.dto';
import type { CurrentUserData } from '../common/decorators';
import { ApprovalDecision, ContractType, Prisma } from '@prisma/client';
import {
  CreateExecutiveReportDto,
  UpdateExecutiveReportDto,
  ExecutiveReportsReportFilterDto,
  ApproveReportDto,
  ReportType,
  KpiStatus,
} from './executive-reports.dto';

@Injectable()
export class ExecutiveReportsService {
  private readonly logger = new Logger(ExecutiveReportsService.name);

  constructor(
    private prisma: PrismaService,
    private metrics: ExecutiveReportsMetricsService,
    private charts: ExecutiveReportsChartsService,
    private audit: ExecutiveReportsAuditService,
  ) {}

  // ─── DASHBOARD EXECUTIVO (docs/Executive_Reports.md §1-3) ─────────────────

  /** Separadores visíveis para o papel do utilizador (§2: visibilidade por permissões). */
  getTabs(user: CurrentUserData) {
    const role = user.role?.name ?? '';
    return EXECUTIVE_TABS.filter(t => t.roles.includes(role)).map(({ roles: _roles, ...t }) => t);
  }

  /**
   * Gestores/líderes só vêem o seu departamento — o filtro não pode ser usado
   * para contornar as permissões (§5).
   */
  async scopeFilters(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const role = user.role?.name ?? '';
    const resolved = this.metrics.resolveFilters(filters);
    if (role === 'GESTOR' || role === 'LIDER') {
      const me = await this.prisma.read.user.findUnique({
        where: { id: user.id },
        select: { departmentId: true },
      });
      if (!me?.departmentId) {
        throw new ForbiddenException(
          'Sem departamento associado para consultar relatórios executivos',
        );
      }
      resolved.departmentId = me.departmentId;
      resolved.unitId = undefined;
    }
    return resolved;
  }

  contextOf(f: Awaited<ReturnType<ExecutiveReportsService['scopeFilters']>>) {
    return {
      period: f.period,
      compareWith: f.compareWith,
      unitId: f.unitId ?? null,
      departmentId: f.departmentId ?? null,
      positionId: f.positionId ?? null,
      contractType: f.contractType ?? null,
      courseId: f.courseId ?? null,
      kpiState: f.kpiState ?? null,
      current: { start: f.current.start.toISOString(), end: f.current.end.toISOString() },
      comparison: f.comparison
        ? { start: f.comparison.start.toISOString(), end: f.comparison.end.toISOString() }
        : null,
    };
  }

  /** KPIs com valor, comparação, meta, variação, fonte e data de actualização (§3.1). */
  async getKpis(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    const all = await this.metrics.computeKpis(f, PRIMARY_KPI_CODES, { withTrend: true });
    const kpis = f.kpiState ? all.filter(k => k.state === f.kpiState) : all;
    return { context: this.contextOf(f), kpis };
  }

  /** Definições (fórmula, fonte, meta e limiares) — definição única por KPI, com metas configuradas. */
  async getKpiDefinitions() {
    const defs = await this.metrics.effectiveDefinitions();
    const rows = await this.prisma.read.executiveKPIDefinition.findMany({
      select: { code: true, ownerId: true, updatedAt: true },
    });
    const meta = new Map(rows.map(r => [r.code, r]));
    return Object.values(defs).map(d => ({
      ...d,
      ownerId: meta.get(d.code)?.ownerId ?? null,
      configuredAt: meta.get(d.code)?.updatedAt ?? null,
    }));
  }

  /**
   * Meta, limiares e responsável de um KPI (§11). A fórmula não é editável:
   * é uma só em todos os relatórios (§12.1).
   */
  async updateKpiDefinition(code: string, dto: UpdateKpiDefinitionDto, user: CurrentUserData) {
    const base = KPI_CATALOG[code as KpiCode];
    if (!base) throw new NotFoundException(`KPI "${code}" não existe no catálogo`);
    if (base.direction === 'NEUTRAL') {
      throw new BadRequestException('Este KPI não tem meta (indicador neutro)');
    }

    const current = (await this.metrics.effectiveDefinitions())[base.code];
    const target = dto.target !== undefined ? dto.target : current.target;
    const warning =
      dto.warningThreshold !== undefined ? dto.warningThreshold : current.warningThreshold;
    const critical =
      dto.criticalThreshold !== undefined ? dto.criticalThreshold : current.criticalThreshold;

    // Ordem coerente com o sentido do KPI: crítico ≤ alerta ≤ meta (ou o inverso).
    const seq = (
      base.direction === 'HIGHER_IS_BETTER'
        ? [critical, warning, target]
        : [target, warning, critical]
    ).filter((v): v is number => v !== null);
    if (seq.some((v, i) => i > 0 && v < seq[i - 1])) {
      throw new BadRequestException(
        base.direction === 'HIGHER_IS_BETTER'
          ? 'Limiares incoerentes: crítico ≤ alerta ≤ meta'
          : 'Limiares incoerentes: meta ≤ alerta ≤ crítico',
      );
    }
    if (dto.ownerId) {
      const owner = await this.prisma.read.user.count({ where: { id: dto.ownerId } });
      if (!owner) throw new BadRequestException('Responsável inexistente');
    }

    const data = {
      target,
      warningThreshold: warning,
      criticalThreshold: critical,
      ...(dto.ownerId !== undefined ? { ownerId: dto.ownerId } : {}),
      active: true,
    };
    await this.prisma.executiveKPIDefinition.upsert({
      where: { code: base.code },
      create: { code: base.code, ...data },
      update: data,
    });
    this.metrics.invalidateDefinitions();
    await this.audit.record({
      userId: user.id,
      action: 'KPI_DEFINITION_UPDATE',
      filters: { code: base.code, target, warningThreshold: warning, criticalThreshold: critical },
    });
    return (await this.getKpiDefinitions()).find(d => d.code === base.code);
  }

  /** Visão Executiva: KPIs + indicadores complementares + alertas derivados dos KPIs. */
  async getOverview(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    const [allKpis, supplementary] = await Promise.all([
      this.metrics.computeKpis(f, PRIMARY_KPI_CODES, { withTrend: true }),
      this.metrics.computeSupplementary(f),
    ]);
    // Os alertas derivam sempre de todos os KPIs; o filtro de estado só afecta os cartões.
    const kpis = f.kpiState ? allKpis.filter(k => k.state === f.kpiState) : allKpis;

    const alerts = allKpis
      .filter(k => k.state === 'WARNING' || k.state === 'CRITICAL')
      .map(k => ({
        code: k.code,
        severity: k.state === 'CRITICAL' ? ('HIGH' as const) : ('MEDIUM' as const),
        message: `${k.name}: ${k.value}${k.unit === '%' ? '%' : ''} (meta ${k.target}${k.unit === '%' ? '%' : ''})`,
        sourceModules: k.sourceModules,
      }));
    if (supplementary.pending.overdueMandatoryTraining > 0) {
      alerts.push({
        code: 'MANDATORY_TRAINING_OVERDUE' as KpiCode,
        severity: 'HIGH',
        message: `${supplementary.pending.overdueMandatoryTraining} formações obrigatórias com prazo ultrapassado`,
        sourceModules: ['enrollments'],
      });
    }

    return { context: this.contextOf(f), kpis, ...supplementary, alerts };
  }

  // ─── GRÁFICOS (§6) E INTEGRAÇÃO (§4) ──────────────────────────────────────

  async getDepartmentCharts(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    const role = user.role?.name ?? '';
    const restricted = role === 'ADMIN' || role === 'DIRECTOR';
    return { context: this.contextOf(f), ...(await this.charts.departments(f, restricted)) };
  }

  async getGoalCharts(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    return { context: this.contextOf(f), ...(await this.charts.goals(f)) };
  }

  async getRiskCharts(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    return { context: this.contextOf(f), ...(await this.charts.risks(f)) };
  }

  /** Matriz de integração; dados sensíveis só para ADMIN/DIRECTOR (§4.1). */
  async getSources(user: CurrentUserData, filters: ExecutiveFiltersDto) {
    const f = await this.scopeFilters(user, filters);
    const role = user.role?.name ?? '';
    return this.charts.sources(f, role === 'ADMIN' || role === 'DIRECTOR');
  }

  /** Opções dos filtros adicionais (§5): cargos, vínculos e cursos. */
  async getFilterOptions() {
    const [positions, courses] = await Promise.all([
      this.prisma.read.position.findMany({
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 300,
      }),
      this.prisma.read.course.findMany({
        select: { id: true, title: true },
        orderBy: { title: 'asc' },
        take: 300,
      }),
    ]);
    return {
      positions,
      courses,
      contractTypes: Object.values(ContractType),
      kpiStates: EXECUTIVE_KPI_STATES,
    };
  }

  // ─── LISTAGEM ─────────────────────────────────────────────────────────────

  async findAll(filters: ExecutiveReportsReportFilterDto, role?: string) {
    const { page = 1, limit = 20, type, status, departmentId, period } = filters;
    const skip = (page - 1) * limit;
    const where: Prisma.ExecutiveReportWhereInput = {};
    if (type) where.type = type;
    if (status) where.status = status;
    if (departmentId) where.departmentId = departmentId;
    if (period) where.period = period;
    // Relatórios restritos só são listados a ADMIN/DIRECTOR (§12.5).
    if (role && !['ADMIN', 'DIRECTOR'].includes(role))
      where.confidentiality = { not: 'RESTRICTED' };

    const [data, total] = await Promise.all([
      this.prisma.read.executiveReport.findMany({
        where,
        skip,
        take: limit,
        omit: { content: true },
        include: {
          generatedBy: { select: { id: true, fullName: true, avatarUrl: true } },
          department: { select: { id: true, name: true } },
          metrics: { orderBy: { sortOrder: 'asc' } },
          approvals: { orderBy: { createdAt: 'desc' }, take: 1 },
          _count: { select: { accessLogs: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.read.executiveReport.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: number, userId?: number, role?: string) {
    // `content` (conteúdo gerado, pode incluir secções restritas) só sai pelo
    // endpoint dedicado, que filtra pelas permissões do utilizador.
    const r = await this.prisma.read.executiveReport.findUnique({
      where: { id },
      omit: { content: true },
      include: {
        generatedBy: { select: { id: true, fullName: true, avatarUrl: true } },
        department: { select: { id: true, name: true } },
        metrics: { orderBy: { sortOrder: 'asc' } },
        approvals: {
          include: { approver: { select: { id: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
        accessLogs: { orderBy: { accessedAt: 'desc' }, take: 10 },
      },
    });
    if (!r) throw new NotFoundException('Relatório não encontrado');
    if (role && r.confidentiality === 'RESTRICTED' && !['ADMIN', 'DIRECTOR'].includes(role)) {
      throw new ForbiddenException('Relatório de acesso restrito (ADMIN/DIRECTOR)');
    }

    // Registar acesso
    if (userId) {
      await this.prisma.reportAccessLog
        .create({
          data: { reportId: id, userId },
        })
        .catch((e: unknown) => {
          this.logger.warn({
            userId,
            action: 'EXECUTIVE_REPORT_ACCESS_LOG',
            entityId: id,
            err: { message: e instanceof Error ? e.message : String(e) },
            msg: 'Falha ao registar acesso ao relatório executivo',
          });
        });
    }

    return r;
  }

  // ─── CRIAÇÃO ──────────────────────────────────────────────────────────────

  async create(generatedById: number, dto: CreateExecutiveReportDto) {
    const filePath = `/reports/executive-${Date.now()}.pdf`;

    // Narrativa automática se pedida
    let narrative = dto.narrative;
    if (dto.autoGenerateNarrative && !narrative) {
      narrative = this.generateNarrative(dto);
    }

    const report = await this.prisma.executiveReport.create({
      data: {
        title: dto.title,
        subtitle: dto.subtitle,
        type: dto.type ?? 'MONTHLY',
        status: 'DRAFT',
        confidentiality: dto.confidentiality ?? 'CONFIDENTIAL',
        generatedById,
        departmentId: dto.departmentId,
        period: dto.period,
        periodStart: dto.periodStart ? new Date(dto.periodStart) : null,
        periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : null,
        achievements: dto.achievements ?? [],
        risks: dto.risks ?? [],
        recommendations: dto.recommendations ?? [],
        nextSteps: dto.nextSteps ?? [],
        narrative,
        filePath,
        format: 'PDF',
        metrics: {
          create: dto.metrics.map((m, i) => ({
            label: m.label,
            value: m.value,
            unit: m.unit,
            previousValue: m.previousValue,
            target: m.target,
            status: m.status ?? this.calcKpiStatus(m.value, m.target),
            comment: m.comment,
            sortOrder: m.sortOrder ?? i,
          })),
        },
      },
      include: {
        metrics: { orderBy: { sortOrder: 'asc' } },
        generatedBy: { select: { id: true, fullName: true } },
      },
    });

    // Log de geração
    await this.prisma.reportLog
      .create({
        data: { type: 'EXECUTIVE', generatedBy: generatedById, fileUrl: filePath },
      })
      .catch((e: unknown) => {
        this.logger.warn({
          userId: generatedById,
          action: 'EXECUTIVE_REPORT_LOG_CREATE',
          entityId: report.id,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha ao registar log de geração do relatório executivo',
        });
      });

    return report;
  }

  async update(id: number, dto: UpdateExecutiveReportDto) {
    const report = await this.findOne(id);
    if (report.status === 'PUBLISHED' || report.status === 'APPROVED') {
      throw new BadRequestException('Relatório publicado não pode ser editado');
    }

    const { metrics, ...data } = dto;

    if (metrics) {
      await this.prisma.executiveMetric.deleteMany({ where: { reportId: id } });
      await this.prisma.executiveMetric.createMany({
        data: metrics.map((m, i) => ({
          reportId: id,
          label: m.label,
          value: m.value,
          unit: m.unit,
          previousValue: m.previousValue,
          target: m.target,
          status: m.status ?? this.calcKpiStatus(m.value, m.target),
          comment: m.comment,
          sortOrder: m.sortOrder ?? i,
        })),
      });
    }

    return this.prisma.executiveReport.update({
      where: { id },
      data: {
        ...data,
        periodStart: data.periodStart ? new Date(data.periodStart) : undefined,
        periodEnd: data.periodEnd ? new Date(data.periodEnd) : undefined,
      },
    });
  }

  // ─── WORKFLOW ─────────────────────────────────────────────────────────────

  async submitForReview(id: number) {
    const r = await this.findOne(id);
    if (r.status !== 'DRAFT')
      throw new BadRequestException('Apenas relatórios DRAFT podem ser submetidos');
    return this.prisma.executiveReport.update({ where: { id }, data: { status: 'IN_REVIEW' } });
  }

  async approveReport(dto: ApproveReportDto, approverId: number) {
    const r = await this.findOne(dto.reportId);
    if (r.status !== 'IN_REVIEW') throw new BadRequestException('Relatório não está em revisão');

    const newStatus = dto.decision === 'approve' ? 'APPROVED' : 'DRAFT';

    await this.prisma.reportApproval.create({
      data: {
        reportId: dto.reportId,
        approverId,
        decision: dto.decision === 'approve' ? ApprovalDecision.APPROVE : ApprovalDecision.REJECT,
        comment: dto.comment,
      },
    });

    return this.prisma.executiveReport.update({
      where: { id: dto.reportId },
      data: { status: newStatus, approvedAt: dto.decision === 'approve' ? new Date() : undefined },
    });
  }

  async publishReport(id: number) {
    const r = await this.findOne(id);
    if (r.status !== 'APPROVED')
      throw new BadRequestException('Apenas relatórios aprovados podem ser publicados');
    return this.prisma.executiveReport.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
  }

  async archiveReport(id: number) {
    await this.findOne(id);
    return this.prisma.executiveReport.update({ where: { id }, data: { status: 'ARCHIVED' } });
  }

  async remove(id: number) {
    const r = await this.findOne(id);
    if (r.status === 'PUBLISHED')
      throw new ForbiddenException('Relatório publicado não pode ser eliminado');
    await this.prisma.executiveReport.delete({ where: { id } });
    return { message: 'Relatório eliminado' };
  }

  // ─── AUTO-GENERATE ────────────────────────────────────────────────────────

  async generateAutoReport(
    generatedById: number,
    type: ReportType = ReportType.MONTHLY,
    departmentId?: number,
  ) {
    const userWhere: Prisma.UserWhereInput = { active: true };
    if (departmentId) userWhere.departmentId = departmentId;

    const now = new Date();
    const monthAgo = new Date(now.getTime() - 30 * 24 * 3600 * 1000);

    const [
      totalUsers,
      hired,
      terminated,
      totalEnrollments,
      completed,
      completedMonth,
      avgPerf,
      activePDIs,
      completedPDIs,
      totalCerts,
      totalXp,
      overdueActions,
    ] = await Promise.all([
      this.prisma.user.count({ where: userWhere }),
      this.prisma.user.count({ where: { ...userWhere, hireDate: { gte: monthAgo } } }),
      this.prisma.user.count({ where: { active: false, exitDate: { gte: monthAgo } } }),
      this.prisma.enrollment.count({ where: { user: userWhere } }),
      this.prisma.enrollment.count({ where: { user: userWhere, status: 'COMPLETED' } }),
      this.prisma.enrollment.count({
        where: { user: userWhere, status: 'COMPLETED', completedAt: { gte: monthAgo } },
      }),
      this.prisma.performanceReview.aggregate({
        where: { user: userWhere },
        _avg: { score: true },
      }),
      this.prisma.developmentPlan.count({ where: { status: 'ACTIVE', user: userWhere } }),
      this.prisma.developmentPlan.count({
        where: { status: 'COMPLETED', user: userWhere, completedAt: { gte: monthAgo } },
      }),
      this.prisma.certificate.count({ where: { issuedAt: { gte: monthAgo } } }),
      this.prisma.userPoints.aggregate({ _sum: { points: true } }),
      this.prisma.developmentPlanAction.count({
        where: {
          plan: { user: userWhere, status: 'ACTIVE' },
          status: { not: 'COMPLETED' },
          dueDate: { lt: now },
        },
      }),
    ]);

    const completionRate =
      totalEnrollments > 0 ? Math.round((completed / totalEnrollments) * 100) : 0;
    const turnoverRate = totalUsers > 0 ? Math.round((terminated / totalUsers) * 100 * 10) / 10 : 0;
    const pdiAdoption = totalUsers > 0 ? Math.round((activePDIs / totalUsers) * 100) : 0;
    const avgScore = Math.round((avgPerf._avg.score ?? 0) * 10) / 10;

    // Montar KPIs com semáforo automático
    const metrics = [
      { label: 'Efectivos activos', value: totalUsers, unit: 'pessoas', status: KpiStatus.GREEN },
      { label: 'Novos colaboradores', value: hired, unit: 'pessoas', status: KpiStatus.GREEN },
      {
        label: 'Saídas no período',
        value: terminated,
        unit: 'pessoas',
        status: terminated > 5 ? KpiStatus.RED : KpiStatus.GREEN,
        target: 3,
      },
      {
        label: 'Taxa de Rotatividade',
        value: turnoverRate,
        unit: '%',
        status:
          turnoverRate > 10 ? KpiStatus.RED : turnoverRate > 5 ? KpiStatus.YELLOW : KpiStatus.GREEN,
        target: 5,
      },
      {
        label: 'Conclusão de cursos',
        value: completionRate,
        unit: '%',
        status:
          completionRate < 30
            ? KpiStatus.RED
            : completionRate < 60
              ? KpiStatus.YELLOW
              : KpiStatus.GREEN,
        target: 70,
      },
      { label: 'Conclusões este mês', value: completedMonth, unit: '', status: KpiStatus.GREEN },
      {
        label: 'Pontuação Média de Desempenho',
        value: avgScore,
        unit: '/5',
        status:
          avgScore < 2.5 ? KpiStatus.RED : avgScore < 3.5 ? KpiStatus.YELLOW : KpiStatus.GREEN,
        target: 4,
      },
      {
        label: 'Adopção de PDI',
        value: pdiAdoption,
        unit: '%',
        status:
          pdiAdoption < 30 ? KpiStatus.RED : pdiAdoption < 60 ? KpiStatus.YELLOW : KpiStatus.GREEN,
        target: 80,
      },
      { label: 'PDIs concluídos (mês)', value: completedPDIs, unit: '', status: KpiStatus.GREEN },
      { label: 'Certificados emitidos', value: totalCerts, unit: '', status: KpiStatus.GREEN },
      {
        label: 'Acções PDI atrasadas',
        value: overdueActions,
        unit: '',
        status:
          overdueActions > 20
            ? KpiStatus.RED
            : overdueActions > 5
              ? KpiStatus.YELLOW
              : KpiStatus.GREEN,
        target: 0,
      },
      {
        label: 'Pontuação Total da Plataforma',
        value: totalXp._sum.points ?? 0,
        unit: 'xp',
        status: KpiStatus.GREEN,
      },
    ];

    // Riscos automáticos
    const risks: string[] = [];
    if (turnoverRate > 10)
      risks.push(`Taxa de Rotatividade elevada: ${turnoverRate}% (target: ≤5%)`);
    if (completionRate < 30) risks.push(`Taxa de conclusão de cursos crítica: ${completionRate}%`);
    if (overdueActions > 10)
      risks.push(`${overdueActions} acções de PDI atrasadas — risco de abandono`);
    if (pdiAdoption < 30) risks.push(`Baixa adopção de PDI: ${pdiAdoption}% dos colaboradores`);

    const achievements: string[] = [];
    if (completedMonth > 10) achievements.push(`${completedMonth} cursos concluídos no período`);
    if (completedPDIs > 0)
      achievements.push(`${completedPDIs} Planos de Desenvolvimento concluídos`);
    if (totalCerts > 0) achievements.push(`${totalCerts} certificados emitidos`);

    const recommendations: string[] = [];
    if (completionRate < 50)
      recommendations.push('Lançar campanha de reactivação para matrículas inactivas');
    if (pdiAdoption < 60)
      recommendations.push('Tornar PDI obrigatório para todos os colaboradores activos');
    if (overdueActions > 0)
      recommendations.push('Enviar lembretes automáticos para gestores com acções atrasadas');

    const tipoLabel: Record<string, string> = {
      FLASH: 'Semanal',
      MONTHLY: 'Mensal',
      QUARTERLY: 'Trimestral',
      ANNUAL: 'Anual',
      CUSTOM: 'Personalizado',
      AUDIT: 'Auditoria',
    };

    const rawPeriod = now.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
    const periodLabel = rawPeriod.charAt(0).toUpperCase() + rawPeriod.slice(1);

    return this.create(generatedById, {
      title: `Relatório Executivo ${tipoLabel[type] ?? type} — ${periodLabel}`,
      subtitle: departmentId ? `Filtrado por departamento` : undefined,
      type,
      departmentId,
      period: periodLabel,
      periodStart: monthAgo.toISOString().split('T')[0],
      periodEnd: now.toISOString().split('T')[0],
      achievements,
      risks,
      recommendations,
      nextSteps: [
        'Reunião de Avaliação com equipa de RH',
        'Partilhar com Administração de Topo até final do mês',
      ],
      metrics,
      autoGenerateNarrative: true,
    });
  }

  // ─── NARRATIVA ────────────────────────────────────────────────────────────

  private generateNarrative(dto: CreateExecutiveReportDto): string {
    const redKpis = dto.metrics.filter(m => m.status === 'RED');
    const greenKpis = dto.metrics.filter(m => m.status === 'GREEN');
    const total = dto.metrics.length;

    let text = `Este relatório cobre o período ${dto.period ?? 'indicado'} e consolida ${total} indicadores estratégicos de RH e Aprendizagem. `;

    if (greenKpis.length > 0) {
      text += `${greenKpis.length} KPIs encontram-se dentro do target, destacando-se uma evolução positiva nos indicadores de aprendizagem e desenvolvimento. `;
    }

    if (redKpis.length > 0) {
      text += `⚠️ ${redKpis.length} KPI(s) em estado crítico requerem atenção imediata: ${redKpis.map(k => k.label).join(', ')}. `;
    }

    if (dto.achievements && dto.achievements.length > 0) {
      text += `\n\nPrincipais conquistas do período: ${dto.achievements.join('; ')}. `;
    }

    if (dto.risks && dto.risks.length > 0) {
      text += `\n\nRiscos identificados: ${dto.risks.join('; ')}. `;
    }

    if (dto.recommendations && dto.recommendations.length > 0) {
      text += `\n\nRecomendações: ${dto.recommendations.join('; ')}.`;
    }

    return text;
  }

  private calcKpiStatus(value: number, target?: number): KpiStatus {
    if (!target) return KpiStatus.GREEN;
    const ratio = value / target;
    if (ratio >= 0.9) return KpiStatus.GREEN;
    if (ratio >= 0.7) return KpiStatus.YELLOW;
    return KpiStatus.RED;
  }

  // ─── TEMPLATES ────────────────────────────────────────────────────────────

  async getTemplates() {
    return [
      {
        id: 'flash',
        name: 'Flash Report (Semanal)',
        type: ReportType.FLASH,
        description: 'KPIs rápidos de monitorização semanal',
        sections: ['headcount', 'learning_week', 'alerts'],
      },
      {
        id: 'monthly',
        name: 'Status Report (Mensal)',
        type: ReportType.MONTHLY,
        description: 'Evolução mensal vs metas',
        sections: ['people', 'learning', 'pdi', 'performance'],
      },
      {
        id: 'quarterly',
        name: 'Executive Summary (Trimestral)',
        type: ReportType.QUARTERLY,
        description: 'Relatório estratégico completo para Administração de Topo',
        sections: [
          'executive_summary',
          'people',
          'learning',
          'pdi',
          'performance',
          'roi',
          'succession',
        ],
      },
      {
        id: 'annual',
        name: 'Annual People Report',
        type: ReportType.ANNUAL,
        description: 'Consolidado anual com ROI e tendências',
        sections: [
          'executive_summary',
          'people',
          'learning',
          'roi',
          'succession',
          'diversity',
          'benchmark',
        ],
      },
    ];
  }

  // ─── SNAPSHOTS ────────────────────────────────────────────────────────────

  async getExecutiveSnapshot(organizationId: number) {
    return this.prisma.read.executiveSnapshot.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
  }

  // ─── STATS ────────────────────────────────────────────────────────────────

  async getReportStats() {
    const [total, byStatus, byType] = await Promise.all([
      this.prisma.read.executiveReport.count(),
      this.prisma.read.executiveReport.groupBy({ by: ['status'], _count: true }),
      this.prisma.read.executiveReport.groupBy({ by: ['type'], _count: true }),
    ]);

    const recentReports = await this.prisma.read.executiveReport.findMany({
      where: { status: 'PUBLISHED' },
      include: { generatedBy: { select: { fullName: true } }, metrics: { take: 3 } },
      orderBy: { publishedAt: 'desc' },
      take: 5,
    });

    return {
      total,
      byStatus: Object.fromEntries(byStatus.map(s => [s.status, s._count])),
      byType: Object.fromEntries(byType.map(t => [t.type, t._count])),
      recentReports,
    };
  }
}
