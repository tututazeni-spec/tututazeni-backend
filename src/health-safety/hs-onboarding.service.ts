// src/health-safety/hs-onboarding.service.ts
// Integração com o Onboarding (spec 1.4): o plano de integração mostra, sem duplicar dados, o que a
// SST exige a um colaborador novo — exame de admissão, EPI obrigatório, políticas a aceitar e
// formação obrigatória. Só LÊ; cada item aponta para a aba de origem onde se resolve.
import { Injectable, NotFoundException } from '@nestjs/common';
import { HsExamStatus, HsPpeAssignmentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserData } from '../common/types/current-user';
import { HsAccessService } from './hs-access.service';
import { HsPpeService } from './ppe/hs-ppe.service';
import { HsPoliciesService } from './safety-policies/hs-policies.service';
import { HsTrainingService } from './safety-training/hs-training.service';
import { HsSettingsService } from './settings/hs-settings.service';

export type ChecklistState = 'DONE' | 'SCHEDULED' | 'PENDING';

export interface ChecklistItem {
  kind: 'ADMISSION_EXAM' | 'PPE' | 'POLICY' | 'TRAINING';
  title: string;
  state: ChecklistState;
  /** Aba onde se resolve (health-safety). */
  tab: 'exams' | 'ppe' | 'safety' | 'training';
}

@Injectable()
export class HsOnboardingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly ppe: HsPpeService,
    private readonly policies: HsPoliciesService,
    private readonly training: HsTrainingService,
  ) {}

  async checklist(user: CurrentUserData, userId: number): Promise<ChecklistItem[]> {
    const p = await this.access.profile(user);
    await this.access.assertCanSeeUser(p, userId);
    const tenantId = await this.settings.resolveTenantId();
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Colaborador não encontrado.');

    const [admissionTypes, exams, required, pendingPolicies, trainingRows] = await Promise.all([
      this.prisma.hsExamType.findMany({ where: { tenantId, isActive: true, kind: 'ADMISSION' } }),
      this.prisma.hsExamSchedule.findMany({
        where: { tenantId, userId, status: { in: [HsExamStatus.SCHEDULED, HsExamStatus.DONE] } },
        select: { examTypeId: true, status: true },
      }),
      this.ppe.requiredFor(tenantId, userId),
      this.policies.pendingFor(userId),
      this.training.complianceForTenant(tenantId, [userId]),
    ]);

    const out: ChecklistItem[] = [];
    for (const t of admissionTypes) {
      const mine = exams.filter(e => e.examTypeId === t.id);
      const state: ChecklistState = mine.some(e => e.status === HsExamStatus.DONE)
        ? 'DONE'
        : mine.length > 0
          ? 'SCHEDULED'
          : 'PENDING';
      out.push({ kind: 'ADMISSION_EXAM', title: t.name, state, tab: 'exams' });
    }
    for (const r of required) {
      out.push({
        kind: 'PPE',
        title: `Entrega de EPI: ${r.name}`,
        state: r.held ? 'DONE' : 'PENDING',
        tab: 'ppe',
      });
    }
    for (const pol of pendingPolicies) {
      out.push({
        kind: 'POLICY',
        title: `Ler e aceitar: ${pol.title}`,
        state: 'PENDING',
        tab: 'safety',
      });
    }
    for (const cell of trainingRows[0]?.cells ?? []) {
      out.push({
        kind: 'TRAINING',
        title: `Formação obrigatória: ${cell.name}`,
        state: cell.status === 'VALID' || cell.status === 'EXPIRING' ? 'DONE' : 'PENDING',
        tab: 'training',
      });
    }
    return out;
  }

  /** Marca a entrega de EPI concluída no onboarding só se existir uma entrega ativa e válida. */
  async hasActivePpe(tenantId: string, userId: number, typeId: string): Promise<boolean> {
    const n = await this.prisma.hsPpeAssignment.count({
      where: {
        tenantId,
        userId,
        typeId,
        status: HsPpeAssignmentStatus.ACTIVE,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
    });
    return n > 0;
  }
}
