// src/health-safety/hs-me.service.ts
// «O meu resumo» (telemóvel): aptidão, próximos exames, EPI, formação, políticas por ler e
// ocorrências recentes de quem está autenticado, num só pedido leve (app móvel e web móvel).
// Só dados do próprio — nunca dados clínicos.
import { Injectable } from '@nestjs/common';
import { HsExamStatus, HsPolicyKind, HsPolicyStatus, HsPpeAssignmentStatus } from '@prisma/client';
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
    const [
      record,
      exams,
      required,
      assignments,
      pendingPolicies,
      trainingRows,
      incidents,
      emergency,
    ] = await Promise.all([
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
      this.emergencyFor(tenantId, user.id),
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
      emergency,
    };
  }

  /**
   * Pontos de encontro e contactos dos planos de emergência PUBLICADOS que abrangem o utilizador
   * (âmbito vazio = toda a empresa). Só dados operacionais, úteis numa evacuação.
   */
  private async emergencyFor(tenantId: string, userId: number) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { departmentId: true, positionId: true },
    });
    const plans = await this.prisma.hsSafetyPolicy.findMany({
      where: {
        tenantId,
        kind: HsPolicyKind.EMERGENCY_PLAN,
        status: HsPolicyStatus.PUBLISHED,
      },
      orderBy: { title: 'asc' },
      select: {
        id: true,
        title: true,
        location: true,
        departmentIds: true,
        positionIds: true,
        points: {
          where: { isActive: true },
          orderBy: { name: 'asc' },
          select: { id: true, name: true, location: true, notes: true },
        },
        contacts: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, name: true, phone: true, kind: true },
        },
      },
    });
    return plans
      .filter(
        p =>
          (p.departmentIds.length === 0 ||
            (u?.departmentId != null && p.departmentIds.includes(u.departmentId))) &&
          (p.positionIds.length === 0 ||
            (u?.positionId != null && p.positionIds.includes(u.positionId))),
      )
      .map(({ departmentIds: _d, positionIds: _p, ...plan }) => plan);
  }
}
