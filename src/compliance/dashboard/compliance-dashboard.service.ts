// src/compliance/dashboard/compliance-dashboard.service.ts
// Painel resumo do módulo (StatCards) e resumo do colaborador. Só consome os serviços dos
// submódulos — nenhum dado é duplicado.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { ConsentsService } from '../consents/consents.service';
import { HrAuditsService } from '../hr-audits/hr-audits.service';
import { IncidentsService } from '../incidents/incidents.service';
import { ObligationsService } from '../obligations/obligations.service';
import { PoliciesService } from '../policies/policies.service';
import { PrivacyService } from '../privacy/privacy.service';
import { RisksService } from '../risks/risks.service';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';

@Injectable()
export class ComplianceDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly obligations: ObligationsService,
    private readonly policies: PoliciesService,
    private readonly risks: RisksService,
    private readonly incidents: IncidentsService,
    private readonly privacy: PrivacyService,
    private readonly hrAudits: HrAuditsService,
    private readonly consents: ConsentsService,
  ) {}

  async summary() {
    const tenantId = await this.settings.resolveTenantId();
    const now = new Date();
    const [obligations, risks, incidents, requests, audits, policyPending, retention] =
      await Promise.all([
        this.obligations.stats(),
        this.risks.matrix(),
        this.incidents.stats(),
        this.privacy.requestStats(),
        this.hrAudits.overview(),
        this.policiesPending(tenantId),
        this.retentionSnapshot(tenantId, now),
      ]);
    return {
      obligations: {
        overdue: obligations.overdue,
        dueNext30Days: obligations.dueNext30Days,
        pending: obligations.pending + obligations.inProgress,
      },
      policies: policyPending,
      risks: { ...risks.totals },
      incidents,
      dataSubjectRequests: requests,
      audits: {
        inProgress: audits.inProgress,
        openActions: audits.openActions,
        overdueActions: audits.overdueActions,
        criticalWithoutRisk: audits.criticalWithoutRisk,
      },
      retention,
    };
  }

  /** O que falta ao próprio utilizador: políticas por aceitar e consentimentos por dar. */
  async mine(user: CurrentUserData) {
    const [policies, consents] = await Promise.all([
      this.policies.mine(user.id),
      this.consents.mine(user.id),
    ]);
    return {
      policiesPending: policies.filter(p => p.requiresAcceptance && !p.acceptedAt).length,
      consentsPending: consents.filter(c => !c.granted && (c.required || c.outdated)).length,
    };
  }

  private async policiesPending(tenantId: string) {
    const published = await this.prisma.compliancePolicy.findMany({
      where: { tenantId, status: 'PUBLISHED', requiresAcceptance: true },
      select: { id: true },
    });
    let pendingAcceptances = 0;
    for (const p of published) {
      const detail = await this.policies.findOne(p.id);
      pendingAcceptances += detail.coverage?.pending ?? 0;
    }
    const drafts = await this.prisma.compliancePolicy.count({
      where: { tenantId, status: { in: ['DRAFT', 'IN_REVIEW'] } },
    });
    return { published: published.length, pendingAcceptances, drafts };
  }

  private async retentionSnapshot(tenantId: string, now: Date) {
    const [marked, blocked, holds] = await Promise.all([
      this.prisma.complianceRetentionCandidate.count({ where: { tenantId, status: 'MARKED' } }),
      this.prisma.complianceRetentionCandidate.count({ where: { tenantId, status: 'BLOCKED' } }),
      this.prisma.complianceLegalHold.count({
        where: {
          tenantId,
          releasedAt: null,
          OR: [{ activeUntil: null }, { activeUntil: { gt: now } }],
        },
      }),
    ]);
    return { marked, blocked, activeHolds: holds };
  }
}
