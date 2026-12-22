// src/workforce-planning/wfp-overview.service.ts
// KPIs consolidados do módulo (cabeçalho da página e painel «Planeamento» do Dashboard RH).
// Cada secção é tolerante a falhas: um indicador indisponível não derruba os restantes.
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { WfpScope } from './wfp-access.service';
import { WfpHeadcountService } from './headcount/wfp-headcount.service';
import { WfpNeedsService } from './hiring-needs/wfp-needs.service';
import { WfpSkillsService } from './skills-planning/wfp-skills.service';
import { WfpSuccessionService } from './succession/wfp-succession.service';
import { WfpSettingsService } from './settings/wfp-settings.service';
import { CurrentUserData } from '../common/types/current-user';

@Injectable()
export class WfpOverviewService {
  private readonly logger = new Logger(WfpOverviewService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: WfpSettingsService,
    private readonly headcount: WfpHeadcountService,
    private readonly needs: WfpNeedsService,
    private readonly skills: WfpSkillsService,
    private readonly succession: WfpSuccessionService,
  ) {}

  private async safe<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
    try {
      return await fn();
    } catch (e) {
      this.logger.warn(
        `Overview «${label}» indisponível: ${e instanceof Error ? e.message : 'erro'}`,
      );
      return null;
    }
  }

  /** Listas para os seletores da UI (departamentos no âmbito do perfil, cargos, competências). */
  async lookups(scope: WfpScope) {
    const [departments, positions, competencies] = await Promise.all([
      this.prisma.department.findMany({
        where: {
          active: true,
          ...(scope.all
            ? {}
            : { id: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } }),
        },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: 500,
      }),
      this.prisma.position.findMany({
        where: { active: true },
        select: { id: true, name: true, departmentId: true },
        orderBy: { name: 'asc' },
        take: 1000,
      }),
      this.prisma.competency.findMany({
        where: { isActive: true },
        select: { id: true, name: true, category: true, scaleMax: true, isCritical: true },
        orderBy: { name: 'asc' },
        take: 1000,
      }),
    ]);
    return { departments, positions, competencies };
  }

  /** Aprovações à espera do utilizador (leve, para ecrãs móveis): só o que o seu perfil pode decidir. */
  async pendingApprovals(scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    const canApprove = scope.isDirector || scope.roleName === 'ADMIN';
    const canValidate = scope.isAdmin;
    const [plans, budgets, needs] = await Promise.all([
      canApprove
        ? this.prisma.wfpPlanVersion.findMany({
            where: { tenantId, status: 'IN_REVIEW' },
            select: {
              id: true,
              version: true,
              submittedAt: true,
              plan: { select: { code: true, name: true } },
            },
            take: 50,
          })
        : [],
      canApprove || canValidate
        ? this.prisma.wfpHrBudget.findMany({
            where: {
              tenantId,
              status: canApprove ? { in: ['VALIDATED', 'IN_REVIEW'] } : 'IN_REVIEW',
            },
            select: { id: true, code: true, version: true, name: true, status: true },
            take: 50,
          })
        : [],
      canApprove || canValidate
        ? this.prisma.wfpHiringNeed.findMany({
            where: { tenantId, status: canApprove ? 'IN_REVIEW' : 'PROPOSED' },
            select: { id: true, code: true, title: true, quantity: true, status: true },
            take: 50,
          })
        : [],
    ]);
    return {
      plans: plans.map(p => ({
        id: p.id,
        code: p.plan.code,
        name: p.plan.name,
        version: p.version,
        submittedAt: p.submittedAt,
      })),
      budgets,
      needs,
      total: plans.length + budgets.length + needs.length,
    };
  }

  async get(user: CurrentUserData, scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    const canSensitive = scope.isAdmin || scope.isDirector || scope.isAuditor;
    const [headcount, needs, skills, succession, approvedPlans, budgets] = await Promise.all([
      this.safe('headcount', () => this.headcount.kpis(scope)),
      this.safe('needs', () => this.needs.kpis(scope)),
      this.safe('skills', () => this.skills.overview(scope, {})),
      canSensitive
        ? this.safe('succession', async () => (await this.succession.overview(user, scope)).kpis)
        : Promise.resolve(null),
      this.safe('plans', () =>
        this.prisma.wfpPlanVersion.count({
          where: { tenantId, status: { in: ['APPROVED', 'ACTIVE'] } },
        }),
      ),
      canSensitive
        ? this.safe('budgets', async () => {
            const active = await this.prisma.wfpHrBudget.findFirst({
              where: { tenantId, status: 'ACTIVE' },
              orderBy: { fiscalYear: 'desc' },
              select: { id: true, code: true, fiscalYear: true },
            });
            if (!active) return null;
            const sum = await this.prisma.wfpHrBudgetLine.aggregate({
              where: { budgetId: active.id },
              _sum: { amount: true },
            });
            return { ...active, total: (sum._sum.amount ?? 0).toString() };
          })
        : Promise.resolve(null),
    ]);
    return {
      headcount,
      needs,
      skills,
      succession,
      plans: { approved: approvedPlans },
      budget: budgets,
    };
  }
}
