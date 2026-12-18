// src/compliance/hr-audits/hr-audits.service.ts
// Aba 17.6 — Auditoria de RH. As auditorias, constatações e acções são as de Auditoria ›
// Auditorias e Inspeções (InternalAudit…): aqui lê-se o resumo para a Conformidade e gere-se
// o acesso TEMPORÁRIO do auditor externo (User.accessExpiresAt, que o login, o refresh e o
// JWT já recusam depois do prazo — ver auth/access-expiry.ts).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { ComplianceAuditService } from '../compliance-audit.service';
import { COMPLIANCE_AUDIT, RISK_SOURCE } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import { GrantAuditorAccessDto } from './hr-audits.dto';

const DAY_MS = 86_400_000;
const MAX_ACCESS_DAYS = 365;

@Injectable()
export class HrAuditsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
  ) {}

  async overview() {
    const tenantId = await this.settings.resolveTenantId();
    const now = new Date();
    const soon = new Date(now.getTime() + 30 * DAY_MS);
    const [byStatus, upcoming, openActions, overdueActions, criticalFindings, linked] =
      await Promise.all([
        this.prisma.internalAudit.groupBy({ by: ['status'], _count: { _all: true } }),
        this.prisma.internalAudit.count({
          where: {
            status: { notIn: ['COMPLETED', 'CANCELLED'] },
            dueDate: { gte: now, lte: soon },
          },
        }),
        this.prisma.internalAuditAction.count({ where: { status: { not: 'DONE' } } }),
        this.prisma.internalAuditAction.count({
          where: { status: { not: 'DONE' }, dueDate: { lt: now } },
        }),
        this.prisma.internalAuditFinding.findMany({
          where: { risk: 'CRITICAL' },
          select: { id: true },
        }),
        this.prisma.complianceRisk.findMany({
          where: { tenantId, sourceType: RISK_SOURCE.FINDING },
          select: { sourceId: true },
        }),
      ]);
    const linkedIds = new Set(linked.map(l => l.sourceId));
    const count = (s: string) => byStatus.find(b => b.status === s)?._count._all ?? 0;
    return {
      inProgress: count('IN_PROGRESS') + count('PREPARING') + count('IN_REVIEW'),
      planned: count('PLANNED'),
      awaitingCorrections: count('AWAITING_CORRECTIVE_ACTIONS'),
      completed: count('COMPLETED'),
      dueNext30Days: upcoming,
      openActions,
      overdueActions,
      criticalFindings: criticalFindings.length,
      criticalWithoutRisk: criticalFindings.filter(f => !linkedIds.has(String(f.id))).length,
    };
  }

  // ─── Auditor externo: acesso temporário e só de leitura ──────────────────

  async listAuditors() {
    const users = await this.prisma.user.findMany({
      where: { role: { name: Role.AUDITOR } },
      orderBy: { fullName: 'asc' },
      select: { id: true, fullName: true, email: true, active: true, accessExpiresAt: true },
    });
    const now = Date.now();
    return users.map(u => ({
      ...u,
      expired: u.accessExpiresAt ? u.accessExpiresAt.getTime() < now : false,
      temporary: !!u.accessExpiresAt,
    }));
  }

  async grantAccess(actor: CurrentUserData, userId: number, dto: GrantAuditorAccessDto) {
    const auditor = await this.getAuditor(userId);
    const expiresAt = new Date(dto.expiresAt);
    const now = Date.now();
    if (expiresAt.getTime() <= now) {
      throw new BadRequestException('A data de fim do acesso tem de ser futura.');
    }
    if (expiresAt.getTime() > now + MAX_ACCESS_DAYS * DAY_MS) {
      throw new BadRequestException(
        `O acesso temporário não pode passar de ${MAX_ACCESS_DAYS} dias.`,
      );
    }
    const row = await this.prisma.user.update({
      where: { id: auditor.id },
      data: { accessExpiresAt: expiresAt },
      select: { id: true, fullName: true, accessExpiresAt: true },
    });
    await this.audit.log(actor.id, 'GRANT', COMPLIANCE_AUDIT.AUDITOR_ACCESS, String(userId), {
      expiresAt,
    });
    return row;
  }

  /** Termina já o acesso (o JWT seguinte é recusado por `assertAccessNotExpired`). */
  async revokeAccess(actor: CurrentUserData, userId: number) {
    const auditor = await this.getAuditor(userId);
    const row = await this.prisma.user.update({
      where: { id: auditor.id },
      data: { accessExpiresAt: new Date() },
      select: { id: true, fullName: true, accessExpiresAt: true },
    });
    await this.audit.log(actor.id, 'REVOKE', COMPLIANCE_AUDIT.AUDITOR_ACCESS, String(userId), {});
    return row;
  }

  private async getAuditor(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: { select: { name: true } } },
    });
    if (!user) throw new NotFoundException('Utilizador não encontrado.');
    if (user.role?.name !== Role.AUDITOR) {
      throw new BadRequestException(
        'O acesso temporário aplica-se só a utilizadores com o perfil Auditor.',
      );
    }
    return user;
  }
}
