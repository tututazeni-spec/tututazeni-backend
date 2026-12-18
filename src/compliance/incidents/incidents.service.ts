// src/compliance/incidents/incidents.service.ts
// Aba 17.10 — Gestão de incidentes. O incidente é o SecurityIncident de Auditoria › Segurança
// (uma só fonte de verdade); aqui acrescenta-se: o reporte por qualquer colaborador (também
// anónimo), a avaliação de violação de dados pessoais e a notificação à autoridade.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, RiskLevel } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { AuditIncidentsService } from '../../audit/audit-incidents.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { ComplianceAuditService } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import {
  AssessIncidentDto,
  IncidentQueryDto,
  ReportIncidentDto,
  ReportType,
} from './incidents.dto';

const HOUR_MS = 3_600_000;

const REPORT_LABEL: Record<ReportType, string> = {
  DATA_BREACH: 'Violação de dados',
  POLICY_BREACH: 'Incumprimento de política',
  FRAUD: 'Fraude',
  OTHER: 'Outro',
};
const REPORT_CATEGORY: Record<ReportType, string> = {
  DATA_BREACH: 'DATA',
  POLICY_BREACH: 'OTHER',
  FRAUD: 'SECURITY',
  OTHER: 'OTHER',
};

@Injectable()
export class IncidentsService {
  private readonly logger = new Logger(IncidentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
    private readonly incidents: AuditIncidentsService,
    private readonly notifications: NotificationsService,
  ) {}

  // ─── Leitura ─────────────────────────────────────────────────────────────

  async list(query: IncidentQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.SecurityIncidentWhereInput = {};
    if (query.status) where.status = query.status;
    if (query.severity) where.severity = query.severity;
    if (query.q) {
      where.OR = [
        { title: { contains: query.q, mode: 'insensitive' } },
        { code: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.personalDataBreach) {
      const ids = await this.breachIncidentIds(tenantId);
      where.id = { in: ids };
    }
    const [rows, total] = await Promise.all([
      this.prisma.securityIncident.findMany({
        where,
        orderBy: { detectedAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          code: true,
          title: true,
          category: true,
          severity: true,
          status: true,
          detectedAt: true,
          sourceLabel: true,
          assigneeId: true,
          closedAt: true,
        },
      }),
      this.prisma.securityIncident.count({ where }),
    ]);
    const assessments = await this.prisma.complianceIncidentAssessment.findMany({
      where: { tenantId, incidentId: { in: rows.map(r => r.id) } },
    });
    const byIncident = new Map(assessments.map(a => [a.incidentId, a]));
    const now = Date.now();
    const data = rows.map(r => {
      const a = byIncident.get(r.id) ?? null;
      const deadline =
        a?.personalDataBreach && a.authorityNotifyRequired && !a.authorityNotifiedAt
          ? new Date(r.detectedAt.getTime() + cfg.breachNotificationHours * HOUR_MS)
          : null;
      return {
        ...r,
        assessment: a,
        authorityDeadline: deadline,
        authorityOverdue: deadline ? deadline.getTime() < now : false,
      };
    });
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(id: number) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const incident = await this.prisma.securityIncident.findUnique({
      where: { id },
      include: { evidences: { orderBy: { createdAt: 'desc' } } },
    });
    if (!incident) throw new NotFoundException('Incidente não encontrado.');
    const assessment = await this.prisma.complianceIncidentAssessment.findUnique({
      where: { incidentId: id },
    });
    // Cronologia: eventos de auditoria deste incidente (criação, estado, atribuição…).
    const timeline = await this.prisma.auditLog.findMany({
      where: { entity: 'SecurityIncident', entityId: id },
      orderBy: { timestamp: 'asc' },
      select: { id: true, action: true, timestamp: true, userId: true },
      take: 200,
    });
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: [...new Set(timeline.map(t => t.userId).filter((u): u is number => u != null))] },
      },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return {
      incident,
      assessment,
      breachNotificationHours: cfg.breachNotificationHours,
      timeline: timeline.map(t => ({
        id: t.id,
        action: t.action,
        at: t.timestamp,
        by: t.userId ? (names.get(t.userId) ?? null) : null,
      })),
    };
  }

  async stats() {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const [open, pendingAssessments] = await Promise.all([
      this.prisma.securityIncident.count({ where: { status: { not: 'CLOSED' } } }),
      this.prisma.complianceIncidentAssessment.findMany({
        where: {
          tenantId,
          personalDataBreach: true,
          authorityNotifyRequired: true,
          authorityNotifiedAt: null,
        },
        select: { incidentId: true },
      }),
    ]);
    const pending = pendingAssessments.length
      ? await this.prisma.securityIncident.findMany({
          where: { id: { in: pendingAssessments.map(a => a.incidentId) } },
          select: { detectedAt: true },
        })
      : [];
    const limit = Date.now() - cfg.breachNotificationHours * HOUR_MS;
    return {
      open,
      authorityPending: pending.length,
      authorityOverdue: pending.filter(p => p.detectedAt.getTime() < limit).length,
      breachNotificationHours: cfg.breachNotificationHours,
    };
  }

  // ─── Avaliação (DPO) ─────────────────────────────────────────────────────

  async assess(user: CurrentUserData, incidentId: number, dto: AssessIncidentDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const incident = await this.prisma.securityIncident.findUnique({
      where: { id: incidentId },
      select: { id: true, code: true, title: true },
    });
    if (!incident) throw new NotFoundException('Incidente não encontrado.');
    const before = await this.prisma.complianceIncidentAssessment.findUnique({
      where: { incidentId },
    });

    const personalDataBreach = dto.personalDataBreach ?? before?.personalDataBreach ?? false;
    const authorityNotifyRequired =
      dto.authorityNotifyRequired ?? before?.authorityNotifyRequired ?? false;
    if (dto.authorityNotifiedAt && !authorityNotifyRequired) {
      throw new BadRequestException('Marque primeiro que há obrigação de notificar a autoridade.');
    }
    if (authorityNotifyRequired && !personalDataBreach) {
      throw new BadRequestException(
        'A notificação à autoridade aplica-se a violações de dados pessoais.',
      );
    }
    const { authorityNotifiedAt, subjectsNotifiedAt, ...rest } = dto;
    const data = {
      ...rest,
      personalDataBreach,
      authorityNotifyRequired,
      ...(authorityNotifiedAt ? { authorityNotifiedAt: new Date(authorityNotifiedAt) } : {}),
      ...(subjectsNotifiedAt ? { subjectsNotifiedAt: new Date(subjectsNotifiedAt) } : {}),
      assessedById: user.id,
    };
    const row = await this.prisma.complianceIncidentAssessment.upsert({
      where: { incidentId },
      update: data,
      create: { ...data, tenantId, incidentId },
    });
    await this.audit.log(user.id, 'ASSESS', COMPLIANCE_AUDIT.INCIDENT_ASSESSMENT, row.id, {
      incidentId,
      code: incident.code,
      personalDataBreach,
      authorityNotifyRequired,
      authorityNotified: !!row.authorityNotifiedAt,
    });
    const cfg = await this.settings.get(tenantId);
    return {
      assessment: row,
      // Aviso exigido pelo documento: avaliar a notificação à autoridade (prazo a confirmar com jurista).
      warning:
        personalDataBreach && !row.authorityNotifiedAt
          ? `Violação de dados pessoais: avalie se tem de notificar a autoridade (prazo configurado: ${cfg.breachNotificationHours} h após a deteção — confirme com o jurista).`
          : null,
    };
  }

  // ─── Reporte por colaboradores ───────────────────────────────────────────

  async report(user: CurrentUserData, dto: ReportIncidentDto) {
    const anonymous = dto.anonymous === true;
    const tenantId = await this.settings.resolveTenantId();
    const severity = (dto.severity ?? 'MEDIUM') as RiskLevel;
    const inc = await this.incidents.createReport(
      {
        title: dto.title,
        description: `[${REPORT_LABEL[dto.type]}]\n${dto.description}`,
        category: REPORT_CATEGORY[dto.type],
        type: 'OTHER',
        severity,
        detectedAt: dto.detectedAt ? new Date(dto.detectedAt) : undefined,
        anonymous,
      },
      // Anónimo: nem o id nem o IP chegam ao serviço.
      anonymous ? { id: 0 } : { id: user.id },
    );
    if (dto.type === 'DATA_BREACH') {
      await this.prisma.complianceIncidentAssessment.create({
        data: { tenantId, incidentId: inc.id, personalDataBreach: true },
      });
    }
    await this.alertDpo(inc.code, inc.title, severity, dto.type === 'DATA_BREACH');
    return { id: inc.id, code: inc.code, anonymous };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async breachIncidentIds(tenantId: string): Promise<number[]> {
    const rows = await this.prisma.complianceIncidentAssessment.findMany({
      where: { tenantId, personalDataBreach: true },
      select: { incidentId: true },
    });
    return rows.map(r => r.incidentId);
  }

  private async alertDpo(code: string, title: string, severity: RiskLevel, breach: boolean) {
    try {
      const admins = await this.prisma.user.findMany({
        where: { active: true, role: { name: Role.ADMIN } },
        select: { id: true },
      });
      if (admins.length === 0) return;
      await this.notifications.sendBulk({
        userIds: admins.map(a => a.id),
        type: 'COMPLIANCE_INCIDENT',
        title: breach ? 'Possível violação de dados reportada' : 'Novo incidente reportado',
        message: `${code}: ${title}`,
        priority: severity === 'HIGH' || breach ? 'HIGH' : 'MEDIUM',
        actionUrl: '/compliance',
      });
    } catch (e) {
      this.logger.warn(`Alerta ao DPO falhou: ${e instanceof Error ? e.message : e}`);
    }
  }
}
