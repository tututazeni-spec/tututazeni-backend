// src/compliance/privacy/privacy.service.ts
// Aba 17.4 — Privacidade. Duas partes:
//  • Registo de actividades de tratamento (modelo novo, CompliancePrivacyActivity);
//  • Pedidos dos titulares: LÊ o DataSubjectRequest existente (settings/privacy) e acrescenta
//    o prazo de resposta e a verificação de bloqueios antes de eliminar. Executar/concluir
//    continua a ser feito por /settings/privacy/requests (uma só fonte de verdade).
// A empresa cliente é a responsável pelo tratamento; a INNOVA trata os dados por conta dela.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DsrStatus, DsrType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { ComplianceAuditService } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import { findBlockingLegalHolds } from '../retention/legal-hold.helper';
import {
  CreatePrivacyActivityDto,
  PrivacyActivityQueryDto,
  PrivacyRequestQueryDto,
  UpdatePrivacyActivityDto,
} from './privacy.dto';

const DAY_MS = 86_400_000;
const OPEN_DSR: DsrStatus[] = ['PENDING', 'IN_PROGRESS'];

@Injectable()
export class PrivacyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
  ) {}

  // ─── Registo de actividades de tratamento ────────────────────────────────

  async listActivities(query: PrivacyActivityQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.CompliancePrivacyActivityWhereInput = { tenantId };
    if (query.legalBasis) where.legalBasis = query.legalBasis;
    if (query.internationalTransfer === 'true') where.internationalTransfer = true;
    if (query.q) {
      where.OR = [
        { name: { contains: query.q, mode: 'insensitive' } },
        { purpose: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    const [rows, total] = await Promise.all([
      this.prisma.compliancePrivacyActivity.findMany({
        where,
        orderBy: [{ active: 'desc' }, { name: 'asc' }],
        skip,
        take,
      }),
      this.prisma.compliancePrivacyActivity.count({ where }),
    ]);
    return buildPaginatedResponse(rows, total, page, limit);
  }

  async findActivity(id: string) {
    return this.getActivity(id);
  }

  async createActivity(user: CurrentUserData, dto: CreatePrivacyActivityDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    this.assertTransfer(dto.internationalTransfer, dto.destinationCountry);
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const row = await this.prisma.compliancePrivacyActivity.create({
      data: { ...dto, tenantId, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.PRIVACY_ACTIVITY, row.id, {
      name: row.name,
      legalBasis: row.legalBasis,
      internationalTransfer: row.internationalTransfer,
    });
    return row;
  }

  async updateActivity(user: CurrentUserData, id: string, dto: UpdatePrivacyActivityDto) {
    assertCanWrite(user);
    const current = await this.getActivity(id);
    this.assertTransfer(
      dto.internationalTransfer ?? current.internationalTransfer,
      dto.destinationCountry ?? current.destinationCountry ?? undefined,
    );
    if (dto.ownerId) await this.assertActiveUser(dto.ownerId);
    const row = await this.prisma.compliancePrivacyActivity.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.PRIVACY_ACTIVITY, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async markReviewed(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    await this.getActivity(id);
    const row = await this.prisma.compliancePrivacyActivity.update({
      where: { id },
      data: { lastReviewedAt: new Date() },
    });
    await this.audit.log(user.id, 'REVIEW', COMPLIANCE_AUDIT.PRIVACY_ACTIVITY, id, {});
    return row;
  }

  async removeActivity(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const current = await this.getActivity(id);
    await this.prisma.compliancePrivacyActivity.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.PRIVACY_ACTIVITY, id, {
      name: current.name,
    });
    return { deleted: true };
  }

  // ─── Pedidos dos titulares (leitura + prazo + verificação de bloqueios) ──

  async listRequests(query: PrivacyRequestQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.DataSubjectRequestWhereInput = { tenantId };
    if (query.status) where.status = query.status;
    if (query.type) where.type = query.type;
    const [rows, total] = await Promise.all([
      this.prisma.dataSubjectRequest.findMany({
        where,
        orderBy: [{ status: 'asc' }, { requestedAt: 'asc' }],
        skip,
        take,
      }),
      this.prisma.dataSubjectRequest.count({ where }),
    ]);
    const now = Date.now();
    const data = rows.map(r => {
      const dueAt = new Date(r.requestedAt.getTime() + cfg.dsrResponseDays * DAY_MS);
      const open = OPEN_DSR.includes(r.status);
      return {
        ...r,
        dueAt,
        daysLeft: open ? Math.ceil((dueAt.getTime() - now) / DAY_MS) : null,
        overdue: open && dueAt.getTime() < now,
      };
    });
    return buildPaginatedResponse(data, total, page, limit);
  }

  async requestStats() {
    const tenantId = await this.settings.resolveTenantId();
    const cfg = await this.settings.get(tenantId);
    const open = await this.prisma.dataSubjectRequest.findMany({
      where: { tenantId, status: { in: OPEN_DSR } },
      select: { requestedAt: true },
    });
    const limit = Date.now() - cfg.dsrResponseDays * DAY_MS;
    return {
      open: open.length,
      overdue: open.filter(r => r.requestedAt.getTime() < limit).length,
      responseDays: cfg.dsrResponseDays,
    };
  }

  /**
   * Antes de executar um pedido de eliminação: o que o bloqueia? Legal holds (globais ou do
   * titular) e regras de retenção activas que abrangem documentos do titular.
   */
  async erasureCheck(requestId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const request = await this.prisma.dataSubjectRequest.findFirst({
      where: { id: requestId, tenantId },
    });
    if (!request) throw new NotFoundException('Pedido não encontrado.');
    if (request.type !== DsrType.ERASURE) {
      throw new BadRequestException('A verificação só se aplica a pedidos de eliminação.');
    }
    if (!request.userId) {
      return { blocked: false, linkedUser: false, holds: [], retentionRules: [] };
    }
    const [holds, retentionRules] = await Promise.all([
      findBlockingLegalHolds(this.prisma, tenantId, [
        { targetType: 'USER', targetId: String(request.userId) },
      ]),
      this.prisma.complianceRetentionRule.findMany({
        where: { tenantId, active: true },
        select: { id: true, name: true, retentionMonths: true, legalBasis: true, action: true },
      }),
    ]);
    return {
      blocked: holds.length > 0,
      linkedUser: true,
      holds: holds.map(h => ({
        id: h.id,
        reason: h.reason,
        scope: h.targetType ? 'TITULAR' : 'GLOBAL',
        activeUntil: h.activeUntil,
      })),
      // Informativo: a eliminação anonimiza; documentos com retenção legal mantêm-se.
      retentionRules,
    };
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private assertTransfer(international?: boolean, country?: string) {
    if (international && !country?.trim()) {
      throw new BadRequestException('Indique o país de destino da transferência internacional.');
    }
  }

  private async getActivity(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.compliancePrivacyActivity.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Actividade de tratamento não encontrada.');
    return row;
  }

  private async assertActiveUser(userId: number) {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { active: true },
    });
    if (!u?.active)
      throw new BadRequestException('O responsável indicado não existe ou está inactivo.');
  }
}
