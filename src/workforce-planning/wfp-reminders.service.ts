// src/workforce-planning/wfp-reminders.service.ts
// Alertas via Automação (documento 1.4): plano a rever, orçamento excedido, posição crítica sem
// sucessor e headcount acima do aprovado. SÓ EMITE eventos `wfp.*` com referências (ids, contagens)
// — nunca conteúdo de cenários nem nomes. Idempotente: o `eventId` inclui o mês.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AutomationService } from '../automation/automation.service';
import { TriggerType } from '../automation/automation.dto';
import { WfpDataService } from './wfp-data.service';
import { WfpSettingsService } from './settings/wfp-settings.service';

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'erro desconhecido');

export interface WfpReminderRun {
  planReview: number;
  budgetExceeded: number;
  criticalNoSuccessor: number;
  headcountExceeded: number;
  failed: number;
}

@Injectable()
export class WfpRemindersService {
  private readonly logger = new Logger(WfpRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly settings: WfpSettingsService,
    private readonly automation: AutomationService,
  ) {}

  @Cron('45 6 * * *')
  async daily(): Promise<void> {
    try {
      await this.run();
    } catch (e) {
      this.logger.error({ action: 'WFP_REMINDERS', err: { message: errorMessage(e) } });
    }
  }

  private async emit(
    out: WfpReminderRun,
    event: TriggerType,
    recordType: string,
    recordId: string,
    eventId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      await this.automation.triggerEvent({
        event,
        module: 'WORKFORCE_PLANNING',
        recordType,
        recordId,
        eventId,
        payload,
      });
      return true;
    } catch (e) {
      out.failed++;
      this.logger.warn({
        action: 'WFP_REMINDER_EMIT',
        event,
        recordId,
        err: { message: errorMessage(e) },
      });
      return false;
    }
  }

  async run(now = new Date()): Promise<WfpReminderRun> {
    const out: WfpReminderRun = {
      planReview: 0,
      budgetExceeded: 0,
      criticalNoSuccessor: 0,
      headcountExceeded: 0,
      failed: 0,
    };
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const bucket = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

    // Planos vigentes de anos anteriores, ou em revisão há mais de 14 dias.
    const stale = await this.prisma.wfpPlanVersion.findMany({
      where: {
        tenantId,
        OR: [
          { status: 'ACTIVE', plan: { fiscalYear: { lt: now.getUTCFullYear() } } },
          { status: 'IN_REVIEW', submittedAt: { lt: new Date(now.getTime() - 14 * 86_400_000) } },
        ],
      },
      select: { id: true, version: true, status: true, planId: true },
      take: 200,
    });
    for (const v of stale) {
      if (
        await this.emit(
          out,
          TriggerType.WFP_PLAN_REVIEW_DUE,
          'WfpPlanVersion',
          v.id,
          `wfp-plan-${v.id}-${bucket}`,
          { planId: v.planId, version: v.version, status: v.status },
        )
      )
        out.planReview++;
    }

    // Orçamento vigente: último mês fechado acima do orçado.
    const budget = await this.prisma.wfpHrBudget.findFirst({
      where: { tenantId, status: 'ACTIVE' },
      orderBy: { fiscalYear: 'desc' },
    });
    if (budget) {
      const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      if (prev.getUTCFullYear() === budget.fiscalYear) {
        const month = prev.getUTCMonth() + 1;
        const period = `${budget.fiscalYear}-${String(month).padStart(2, '0')}`;
        const [planned, real] = await Promise.all([
          this.prisma.wfpHrBudgetLine.aggregate({
            where: { budgetId: budget.id, month },
            _sum: { amount: true },
          }),
          this.prisma.payslip.aggregate({
            where: { period, status: { in: ['ISSUED', 'ACKNOWLEDGED'] } },
            _sum: { totalEmployerCost: true },
          }),
        ]);
        const p = Number(planned._sum.amount ?? 0);
        const r = Number(real._sum.totalEmployerCost ?? 0);
        if (p > 0 && r > p) {
          if (
            await this.emit(
              out,
              TriggerType.WFP_BUDGET_EXCEEDED,
              'WfpHrBudget',
              budget.id,
              `wfp-budget-${budget.id}-${period}`,
              {
                fiscalYear: budget.fiscalYear,
                period,
                deviationPct: Math.round(((r - p) / p) * 1000) / 10,
              },
            )
          )
            out.budgetExceeded++;
        }
      }
    }

    // Posições críticas sem sucessor pronto.
    const cps = await this.prisma.criticalPosition.findMany({
      select: {
        id: true,
        successionPlans: { where: { available: true }, select: { readinessLevel: true } },
      },
      take: 1000,
    });
    for (const cp of cps) {
      if (!cp.successionPlans.some(x => x.readinessLevel === 'READY_NOW')) {
        if (
          await this.emit(
            out,
            TriggerType.WFP_CRITICAL_NO_SUCCESSOR,
            'CriticalPosition',
            String(cp.id),
            `wfp-crit-${cp.id}-${bucket}`,
            { criticalPositionId: cp.id, successors: cp.successionPlans.length },
          )
        )
          out.criticalNoSuccessor++;
      }
    }

    // Headcount acima do aprovado.
    const [byDept, approved] = await Promise.all([
      this.data.headcountByDepartment(Number(s.partTimeFtePct)),
      this.data.approvedByDepartment(),
    ]);
    for (const [dept, v] of byDept) {
      const appr = approved.get(dept) ?? 0;
      if (dept != null && appr > 0 && v.count > appr) {
        if (
          await this.emit(
            out,
            TriggerType.WFP_HEADCOUNT_EXCEEDED,
            'Department',
            String(dept),
            `wfp-hc-${dept}-${bucket}`,
            { departmentId: dept, occupied: v.count, approved: appr },
          )
        )
          out.headcountExceeded++;
      }
    }
    return out;
  }
}
