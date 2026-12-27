// src/workforce-planning/reports/wfp-report.service.ts
// Exportação PDF/Excel e resumos com IA do módulo 12. O conteúdo é construído a partir dos MESMOS
// serviços das abas, por isso herda o âmbito e as restrições de cada perfil (chefias só a sua área;
// orçamentos e cenários só a quem tem acesso). A IA só recebe agregados (sem nomes de pessoas),
// passa pelo AI Gateway (consentimento, quota, privacidade, auditoria) e é desativável por tenant.
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AiDataClass } from '@prisma/client';
import ExcelJS from 'exceljs';
import { AiGatewayService, aiFailed } from '../../ai-hr/core/ai-gateway.service';
import { AiPromptsService } from '../../ai-hr/core/ai-prompts.service';
import { CurrentUserData } from '../../common/types/current-user';
import { PdfService } from '../../pdf/pdf.service';
import { WfpHeadcountService } from '../headcount/wfp-headcount.service';
import { WfpBudgetService } from '../hr-budget/wfp-budget.service';
import { WfpScenariosService } from '../scenarios/wfp-scenarios.service';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WfpGapService } from '../skills-gap/wfp-gap.service';
import { WfpPlansService } from '../staffing-forecast/wfp-plans.service';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { WFP_AUDIT } from '../wfp.constants';
import { WfpReportKind } from '../wfp.dto';
import {
  WFP_SUMMARY_PROMPT_KEY,
  WFP_SUMMARY_SCHEMA,
  WFP_SUMMARY_SEED,
} from './wfp-report.constants';
import { AiSummary, ReportData } from './wfp-report.types';

const money = (v: string | number | null | undefined, cur = 'AOA'): string => {
  const n = Number(v ?? 0);
  try {
    return new Intl.NumberFormat('pt-PT', {
      style: 'currency',
      currency: cur,
      maximumFractionDigits: 0,
    }).format(n);
  } catch {
    return `${n.toLocaleString('pt-PT')} ${cur}`;
  }
};
const int = (v: number | null | undefined): string => (v == null ? '—' : v.toLocaleString('pt-PT'));
const pct = (v: number | null | undefined): string =>
  v == null ? '—' : `${v.toFixed(1).replace('.', ',')} %`;
const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);

const STATUS: Record<string, string> = {
  DRAFT: 'Rascunho',
  IN_REVIEW: 'Em revisão',
  VALIDATED: 'Validado',
  APPROVED: 'Aprovado',
  ACTIVE: 'Vigente',
  ARCHIVED: 'Arquivado',
  REJECTED: 'Rejeitado',
  COMPUTED: 'Calculado',
  CHOSEN: 'Escolhido',
  PROMOTED: 'Promovido',
};
const CATEGORY: Record<string, string> = {
  BASE_SALARY: 'Salários base',
  ALLOWANCES: 'Subsídios',
  OVERTIME: 'Horas extra',
  BONUS: 'Bónus',
  SOCIAL_CHARGES: 'Encargos sociais',
  BENEFITS: 'Benefícios',
  TRAINING: 'Formação',
  RECRUITMENT: 'Recrutamento',
  HEALTH_SAFETY: 'Saúde e segurança',
  SEVERANCE: 'Indemnizações',
  OTHER: 'Outros',
};

@Injectable()
export class WfpReportService {
  constructor(
    private readonly headcount: WfpHeadcountService,
    private readonly plans: WfpPlansService,
    private readonly budgets: WfpBudgetService,
    private readonly scenarios: WfpScenariosService,
    private readonly gaps: WfpGapService,
    private readonly access: WfpAccessService,
    private readonly settings: WfpSettingsService,
    private readonly audit: WfpAuditService,
    private readonly pdf: PdfService,
    private readonly gateway: AiGatewayService,
    private readonly prompts: AiPromptsService,
  ) {}

  /** Barreira de perfil por tipo (a mesma das abas). */
  private assertKind(scope: WfpScope, kind: WfpReportKind): void {
    if (kind === 'budget' && !(scope.isAdmin || scope.isDirector || scope.isAuditor)) {
      throw new ForbiddenException('Os orçamentos são confidenciais.');
    }
    if (kind === 'scenario' && !(scope.isAdmin || scope.isDirector)) {
      throw new ForbiddenException('Apenas RH e direção acedem aos cenários.');
    }
  }

  async build(user: CurrentUserData, kind: WfpReportKind, id?: string): Promise<ReportData> {
    const scope = await this.access.scopeOf(user);
    this.assertKind(scope, kind);
    if (kind !== 'headcount' && !id)
      throw new BadRequestException('Indique o identificador do relatório.');
    switch (kind) {
      case 'headcount':
        return this.buildHeadcount(scope);
      case 'plan':
        return this.buildPlan(scope, id as string);
      case 'budget':
        return this.buildBudget(user, id as string);
      case 'scenario':
        return this.buildScenario(user, scope, id as string);
      case 'gaps':
        return this.buildGaps(scope, id as string);
    }
  }

  private async buildHeadcount(scope: WfpScope): Promise<ReportData> {
    const [k, avr, cur, mv] = await Promise.all([
      this.headcount.kpis(scope),
      this.headcount.approvedVsReal(scope),
      this.headcount.current(scope, { groupBy: 'department' }),
      this.headcount.movements(scope),
    ]);
    return {
      title: 'Efetivo',
      subtitle: `Situação em ${new Date().toLocaleDateString('pt-PT')}`,
      filename: 'efetivo',
      kpis: [
        { label: 'Efetivo atual', value: int(k.headcount) },
        { label: 'FTE (Equivalente a Tempo Inteiro)', value: int(k.fte) },
        { label: 'Taxa de ocupação', value: pct(k.occupancyPct) },
        { label: 'Vagas abertas', value: int(k.openVacancies) },
        { label: 'Rotatividade (12 meses)', value: pct(k.turnoverPct12m) },
        { label: 'Antiguidade média (anos)', value: String(k.avgTenureYears) },
      ],
      tables: [
        {
          title: 'Aprovado vs. real por departamento',
          headers: [
            'Departamento',
            'Aprovado',
            'Ocupado',
            'Vagas abertas',
            'Em curso',
            'Diferença',
          ],
          rows: avr.rows.map(r => [
            r.department,
            int(r.approved),
            int(r.occupied),
            int(r.openVacancies),
            int(r.pipeline),
            r.state === 'NO_BASELINE' ? '—' : int(r.delta),
          ]),
        },
        {
          title: 'Efetivo por departamento',
          headers: ['Departamento', 'Pessoas', 'FTE (Equivalente a Tempo Inteiro)'],
          rows: cur.rows.map(r => [
            r.label,
            r.count == null ? '< mín.' : int(r.count),
            r.fte == null ? '—' : String(r.fte),
          ]),
        },
        {
          title: 'Movimentos (últimos 12 meses)',
          headers: ['Admissões', 'Saídas', 'Transferências', 'Promoções', 'Rotatividade'],
          rows: [
            [
              int(mv.hires),
              int(mv.exits),
              int(mv.transfers),
              int(mv.promotions),
              pct(mv.turnoverPct),
            ],
          ],
        },
      ],
    };
  }

  private async buildPlan(scope: WfpScope, versionId: string): Promise<ReportData> {
    const d = await this.plans.getVersion(scope, versionId);
    const p = d.version.plan;
    const deptNames = new Map<number, string>();
    return {
      title: `Plano de efetivos — ${p.name}`,
      subtitle: `${p.code} · v${d.version.version} · ${STATUS[d.version.status] ?? d.version.status} · ano fiscal ${p.fiscalYear}`,
      filename: `plano-${slug(p.code)}-v${d.version.version}`,
      kpis: [
        { label: 'Efetivo atual', value: int(d.kpis.currentHeadcount) },
        { label: 'Previsto no fim do período', value: int(d.kpis.endPlanned) },
        { label: 'Variação líquida', value: int(d.kpis.netVariation) },
        { label: 'Rotatividade prevista', value: pct(d.kpis.expectedTurnoverPct) },
      ],
      tables: [
        {
          title: 'Atual → previsto por período',
          headers: ['Período', 'Previsto', 'Entradas', 'Saídas'],
          rows: d.totals.map(t => [t.period, int(t.planned), int(t.hires), int(t.exits)]),
        },
        {
          title: 'Detalhe por unidade',
          headers: ['Unidade', 'Período', 'Atual', 'Previsto'],
          rows: d.positions.map(l => [
            l.departmentId == null
              ? 'Organização'
              : (deptNames.get(l.departmentId) ?? `Dep. ${l.departmentId}`),
            l.period,
            int(l.currentHeadcount),
            int(l.plannedHeadcount),
          ]),
        },
      ],
    };
  }

  private async buildBudget(user: CurrentUserData, id: string): Promise<ReportData> {
    const d = await this.budgets.get(user, id);
    const cur = d.displayCurrency;
    const MONTHS = [
      'Jan',
      'Fev',
      'Mar',
      'Abr',
      'Mai',
      'Jun',
      'Jul',
      'Ago',
      'Set',
      'Out',
      'Nov',
      'Dez',
    ];
    return {
      title: `Orçamento de RH — ${d.budget.name}`,
      subtitle: `${d.budget.code} · v${d.budget.version}${d.budget.isForecast ? ' (reprevisão)' : ''} · ${STATUS[d.budget.status] ?? d.budget.status} · ${d.budget.fiscalYear}`,
      filename: `orcamento-${slug(d.budget.code)}-v${d.budget.version}`,
      kpis: [
        { label: 'Custo total previsto', value: money(d.totals.total, cur) },
        {
          label: 'Custo médio por colaborador',
          value: d.kpis.avgCostPerEmployee ? money(d.kpis.avgCostPerEmployee, cur) : '—',
        },
      ],
      tables: [
        {
          title: 'Por rubrica',
          headers: ['Rubrica', 'Valor'],
          rows: Object.entries(d.totals.byCategory).map(([k, v]) => [
            CATEGORY[k] ?? k,
            money(v, cur),
          ]),
        },
        {
          title: 'Por mês',
          headers: ['Mês', 'Valor'],
          rows: d.totals.byMonth.map((v, i) => [MONTHS[i], money(v, cur)]),
        },
        {
          title: 'Pressupostos',
          headers: ['Pressuposto', 'Valor'],
          rows: d.assumptions.map(a => [a.key, Number(a.value).toLocaleString('pt-PT')]),
        },
      ],
    };
  }

  private async buildScenario(
    user: CurrentUserData,
    scope: WfpScope,
    id: string,
  ): Promise<ReportData> {
    const d = await this.scenarios.get(user, scope, id);
    const s = d.scenario.summary as null | Record<string, string | number | null>;
    return {
      title: `Cenário — ${d.scenario.name}`,
      subtitle: `${d.scenario.code} · ${STATUS[d.scenario.status] ?? d.scenario.status} · início ${d.scenario.startPeriod} · ${d.scenario.horizonMonths} meses`,
      filename: `cenario-${slug(d.scenario.code)}`,
      kpis: s
        ? [
            { label: 'Custo total', value: money(s.totalCost as string) },
            { label: 'Custo de implementação', value: money(s.totalImplementationCost as string) },
            {
              label: 'Headcount inicial → final',
              value: `${int(s.startHeadcount as number)} → ${int(Math.round(Number(s.endHeadcount)))}`,
            },
            {
              label: 'Poupança / investimento vs. base',
              value: money(s.savingOrInvestment as string),
            },
          ]
        : [{ label: 'Estado', value: 'Ainda não calculado' }],
      tables: [
        {
          title: 'Pressupostos',
          headers: ['Pressuposto', 'Valor'],
          rows: d.assumptions.map(a => [a.key, Number(a.value).toLocaleString('pt-PT')]),
        },
        {
          title: 'Resultados por mês',
          headers: ['Mês', 'Headcount', 'FTE', 'Custo de pessoal', 'Implementação'],
          rows: d.results.map(r => [
            r.period,
            r.headcount,
            r.fte,
            money(r.personnelCost),
            money(r.implementationCost),
          ]),
        },
      ],
    };
  }

  private async buildGaps(scope: WfpScope, id: string): Promise<ReportData> {
    const d = await this.gaps.get(scope, id);
    const sum = d.analysis.summary as null | {
      criticalCoveragePct: number | null;
      openCriticalGaps: number;
      deficits: number;
    };
    return {
      title: `Lacunas de competências — ${d.analysis.name}`,
      subtitle: `Análise de ${new Date(d.analysis.createdAt).toLocaleDateString('pt-PT')}`,
      filename: `lacunas-${slug(d.analysis.name)}`,
      kpis: [
        { label: 'Cobertura de competências críticas', value: pct(sum?.criticalCoveragePct) },
        { label: 'Lacunas críticas abertas', value: int(sum?.openCriticalGaps) },
        { label: 'Itens em défice', value: int(sum?.deficits) },
        { label: 'Investimento estimado', value: money(d.investment) },
      ],
      tables: [
        {
          title: 'Itens da análise (agregado)',
          headers: [
            'Competência',
            'Unidade',
            'Nível',
            'Necessário',
            'Disponível',
            'Lacuna',
            'Gravidade',
          ],
          rows: d.items.map(i => [
            i.competency,
            i.department,
            String(i.requiredLevel),
            int(i.requiredCount),
            int(i.availableCount),
            int(i.gap),
            i.severity,
          ]),
        },
      ],
    };
  }

  // ─── Ficheiros ─────────────────────────────────────────────────────────

  async exportFile(
    user: CurrentUserData,
    kind: WfpReportKind,
    id: string | undefined,
    format: 'pdf' | 'xlsx',
    withAi: boolean,
  ): Promise<{ buffer: Buffer; filename: string; mime: string }> {
    const report = await this.build(user, kind, id);
    let ai: AiSummary | null = null;
    if (withAi) ai = await this.summarizeReport(user, report);
    const notes =
      ai?.available && ai.summary
        ? [
            { title: 'Resumo (gerado por IA — rever antes de usar)', text: ai.summary },
            ...(ai.risks?.length
              ? [{ title: 'Riscos a considerar', text: ai.risks.map(r => `• ${r}`).join('\n') }]
              : []),
          ]
        : [];
    await this.audit.log(user.id, 'EXPORT', WFP_AUDIT.EXPORT, id ?? kind, {
      kind,
      format,
      ai: !!notes.length,
    });

    if (format === 'pdf') {
      const buffer = await this.pdf.generateTabularReport({
        title: report.title,
        subtitle: report.subtitle,
        kpis: report.kpis,
        notes,
        tables: report.tables,
      });
      return { buffer, filename: `${report.filename}.pdf`, mime: 'application/pdf' };
    }
    return {
      buffer: await this.toXlsx(report, notes),
      filename: `${report.filename}.xlsx`,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  private async toXlsx(
    report: ReportData,
    notes: { title: string; text: string }[],
  ): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const head = wb.addWorksheet('Resumo');
    head.getColumn(1).width = 42;
    head.getColumn(2).width = 40;
    head.addRow([report.title]).font = { bold: true, size: 14 };
    head.addRow([report.subtitle]);
    head.addRow([]);
    report.kpis.forEach(k => head.addRow([k.label, k.value]));
    for (const n of notes) {
      head.addRow([]);
      head.addRow([n.title]).font = { bold: true };
      head.addRow([n.text]).alignment = { wrapText: true, vertical: 'top' };
    }
    report.tables.forEach((t, i) => {
      const ws = wb.addWorksheet(`${i + 1}. ${t.title}`.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
      ws.addRow(t.headers).eachCell(c => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F1F3D' } };
      });
      t.rows.forEach(r => ws.addRow(r));
      t.headers.forEach((_h, c) => (ws.getColumn(c + 1).width = 22));
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    });
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ─── Resumo com IA ─────────────────────────────────────────────────────

  async summarize(user: CurrentUserData, kind: WfpReportKind, id?: string): Promise<AiSummary> {
    const report = await this.build(user, kind, id);
    return this.summarizeReport(user, report, id ?? kind);
  }

  private async summarizeReport(
    user: CurrentUserData,
    report: ReportData,
    ref = report.filename,
  ): Promise<AiSummary> {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    if (!s.aiSummariesEnabled) {
      return {
        available: false,
        message: 'Os resumos com IA estão desativados nas Definições do planeamento.',
      };
    }
    await this.prompts.ensureDefault(tenantId, WFP_SUMMARY_SEED);
    // Só agregados: indicadores e primeiras linhas das tabelas (nunca nomes de pessoas).
    const payload = {
      relatorio: report.title,
      indicadores: report.kpis,
      tabelas: report.tables.map(t => ({
        titulo: t.title,
        colunas: t.headers,
        linhas: t.rows.slice(0, 25),
      })),
    };
    const out = await this.gateway.run<{
      summary?: string;
      highlights?: string[];
      risks?: string[];
      questions?: string[];
    }>({
      user,
      feature: 'WORKFORCE',
      purpose: 'Resumir um relatório agregado de planeamento da força de trabalho',
      promptKey: WFP_SUMMARY_PROMPT_KEY,
      vars: { relatorio: JSON.stringify(payload) },
      dataClass: AiDataClass.AGGREGATED,
      dataCategories: ['workforce_planning_aggregates'],
      schema: WFP_SUMMARY_SCHEMA,
      maxTokens: 1200,
      temperature: 0.2,
    });
    await this.audit.log(user.id, 'AI_SUMMARY', WFP_AUDIT.EXPORT, ref, { ok: !aiFailed(out) });
    if (aiFailed(out)) return { available: false, message: out.message };
    const list = (l: unknown): string[] =>
      (Array.isArray(l) ? l : [])
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .slice(0, 6);
    const summary = typeof out.data.summary === 'string' ? out.data.summary.trim() : '';
    if (!summary) return { available: false, message: 'A IA não devolveu um resumo utilizável.' };
    return {
      available: true,
      summary,
      highlights: list(out.data.highlights),
      risks: list(out.data.risks),
      questions: list(out.data.questions),
      source: `${out.provider}/${out.model}`,
    };
  }
}
