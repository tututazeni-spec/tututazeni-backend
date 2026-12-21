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
