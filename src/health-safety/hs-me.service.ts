// src/health-safety/hs-me.service.ts
// «O meu resumo» (telemóvel): aptidão, próximos exames, EPI, formação, políticas por ler e
// ocorrências recentes de quem está autenticado, num só pedido leve (app móvel e web móvel).
// Só dados do próprio — nunca dados clínicos.
import { Injectable } from '@nestjs/common';
import { HsExamStatus, HsPpeAssignmentStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUserData } from '../common/types/current-user';
import { HsPpeService } from './ppe/hs-ppe.service';
import { HsPoliciesService } from './safety-policies/hs-policies.service';
import { HsTrainingService } from './safety-training/hs-training.service';
import { HsSettingsService } from './settings/hs-settings.service';

@Injectable()
export class HsMeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly ppe: HsPpeService,
    private readonly policies: HsPoliciesService,
    private readonly training: HsTrainingService,
  ) {}

  async summary(user: CurrentUserData) {
    const tenantId = await this.settings.resolveTenantId();
    const now = new Date();
    const [record, exams, required, assignments, pendingPolicies, trainingRows, incidents] =
      await Promise.all([
        this.prisma.hsOccupationalRecord.findUnique({
          where: { tenantId_userId: { tenantId, userId: user.id } },
          select: { fitness: true, validUntil: true, genericRestrictions: true },
        }),
        this.prisma.hsExamSchedule.findMany({
          where: {
            tenantId,
            userId: user.id,
            status: HsExamStatus.SCHEDULED,
            scheduledAt: { gte: now },
          },
          orderBy: { scheduledAt: 'asc' },
          take: 3,
          select: { id: true, scheduledAt: true, location: true },
        }),
        this.ppe.requiredFor(tenantId, user.id),
        this.prisma.hsPpeAssignment.findMany({
          where: {
            tenantId,
            userId: user.id,
            status: HsPpeAssignmentStatus.ACTIVE,
            acknowledgedAt: null,
          },
          select: { id: true },
        }),
        this.policies.pendingFor(user.id),
        this.training.complianceForTenant(tenantId, [user.id]),
        this.prisma.hsIncident.findMany({
          where: { tenantId, reportedById: user.id },
          orderBy: { occurredAt: 'desc' },
          take: 3,
          select: { id: true, seq: true, kind: true, status: true, occurredAt: true },
        }),
      ]);
    const cells = trainingRows[0]?.cells ?? [];
    return {
      fitness: record,
      upcomingExams: exams,
      ppe: {
        missing: required.filter(r => !r.held).length,
        toAcknowledge: assignments.length,
      },
      training: {
        required: cells.length,
        attention: cells.filter(
          c => c.status === 'EXPIRING' || c.status === 'EXPIRED' || c.status === 'NEVER',
        ).length,
      },
      policiesToRead: pendingPolicies.length,
      recentIncidents: incidents,
    };
  }
}
