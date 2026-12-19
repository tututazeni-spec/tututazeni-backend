// src/compliance/consents/consents.service.ts
// Aba 17.5 — Consentimentos: finalidades, concessão/revogação com prova (data, IP, versão e
// texto), histórico que nunca se apaga. O estado actual é a última linha por (utilizador,
// finalidade). Só serve onde a base legal é o consentimento — nunca para dados do contrato.
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ComplianceConsentAction, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';
import { ComplianceAuditService } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import {
  ConsentActionDto,
  ConsentRecordQueryDto,
  CreateConsentPurposeDto,
  UpdateConsentPurposeDto,
} from './consents.dto';

@Injectable()
export class ConsentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
  ) {}

  // ─── Para outros módulos (ex.: Isis, perfil) ─────────────────────────────

  /** O utilizador tem consentimento válido (concedido, na versão actual do texto)? */
  async hasConsent(userId: number, code: string): Promise<boolean> {
    const tenantId = await this.settings.resolveTenantId();
    const purpose = await this.prisma.complianceConsentPurpose.findUnique({
      where: { tenantId_code: { tenantId, code } },
      select: { id: true, textVersion: true, active: true },
    });
    if (!purpose?.active) return false;
    const last = await this.prisma.complianceConsentRecord.findFirst({
      where: { purposeId: purpose.id, userId },
      orderBy: { createdAt: 'desc' },
      select: { action: true, textVersion: true },
    });
    return last?.action === 'GRANTED' && last.textVersion === purpose.textVersion;
  }

  // ─── Gestão das finalidades ──────────────────────────────────────────────

  /** Finalidades com a taxa de consentimento (concedido na versão actual / colaboradores). */
  async listPurposes() {
    const tenantId = await this.settings.resolveTenantId();
    const [purposes, eligible] = await Promise.all([
      this.prisma.complianceConsentPurpose.findMany({
        where: { tenantId },
        orderBy: [{ active: 'desc' }, { title: 'asc' }],
      }),
      this.prisma.user.count({
        where: { active: true, NOT: { role: { name: Role.INSTRUCTOR_EXTERNO } } },
      }),
    ]);
    return Promise.all(
      purposes.map(async p => {
        const latest = await this.latestByUser(p.id);
        const granted = [...latest.values()].filter(
          r => r.action === 'GRANTED' && r.textVersion === p.textVersion,
        ).length;
        const revoked = [...latest.values()].filter(r => r.action === 'REVOKED').length;
        return {
          ...p,
          stats: {
            eligible,
            granted,
            revoked,
            rate: eligible ? Math.round((granted / eligible) * 1000) / 10 : 0,
          },
        };
      }),
    );
  }

  async createPurpose(user: CurrentUserData, dto: CreateConsentPurposeDto) {
    assertCanWrite(user);
    const tenantId = await this.settings.resolveTenantId();
    const exists = await this.prisma.complianceConsentPurpose.findUnique({
      where: { tenantId_code: { tenantId, code: dto.code } },
      select: { id: true },
    });
    if (exists) throw new ConflictException('Já existe uma finalidade com este código.');
    const row = await this.prisma.complianceConsentPurpose.create({
      data: { ...dto, tenantId },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.CONSENT_PURPOSE, row.id, {
      code: row.code,
      required: row.required,
    });
    return row;
  }

  async updatePurpose(user: CurrentUserData, id: string, dto: UpdateConsentPurposeDto) {
    assertCanWrite(user);
    const current = await this.getPurpose(id);
    const textChanged = dto.description !== undefined && dto.description !== current.description;
    const row = await this.prisma.complianceConsentPurpose.update({
      where: { id },
      data: { ...dto, ...(textChanged ? { textVersion: { increment: 1 } } : {}) },
    });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.CONSENT_PURPOSE, id, {
      changed: Object.keys(dto),
      textVersion: row.textVersion,
    });
    return row;
  }

  /** Histórico (só leitura): quem concedeu/revogou, quando, em que versão e canal. */
  async listRecords(query: ConsentRecordQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.ComplianceConsentRecordWhereInput = { tenantId };
    if (query.purposeId) where.purposeId = query.purposeId;
    if (query.userId) where.userId = query.userId;
    if (query.action) where.action = query.action;
    const [rows, total] = await Promise.all([
      this.prisma.complianceConsentRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        select: {
          id: true,
          purposeId: true,
          userId: true,
          action: true,
          textVersion: true,
          channel: true,
          ip: true,
          createdAt: true,
          purpose: { select: { code: true, title: true } },
        },
      }),
      this.prisma.complianceConsentRecord.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map(r => r.userId))] } },
      select: { id: true, fullName: true },
    });
    const names = new Map(users.map(u => [u.id, u.fullName]));
    return buildPaginatedResponse(
      rows.map(r => ({ ...r, userName: names.get(r.userId) ?? null })),
      total,
      page,
      limit,
    );
  }

  // ─── Colaborador ─────────────────────────────────────────────────────────

  /** As minhas finalidades activas e o estado actual de cada uma. */
  async mine(userId: number) {
    const tenantId = await this.settings.resolveTenantId();
    const purposes = await this.prisma.complianceConsentPurpose.findMany({
      where: { tenantId, active: true },
      orderBy: { title: 'asc' },
    });
    const records = await this.prisma.complianceConsentRecord.findMany({
      where: { userId, purposeId: { in: purposes.map(p => p.id) } },
      orderBy: { createdAt: 'desc' },
      distinct: ['purposeId'],
      select: { purposeId: true, action: true, textVersion: true, createdAt: true },
    });
    const byPurpose = new Map(records.map(r => [r.purposeId, r]));
    return purposes.map(p => {
      const last = byPurpose.get(p.id);
      const granted = last?.action === 'GRANTED' && last.textVersion === p.textVersion;
      return {
        id: p.id,
        code: p.code,
        title: p.title,
        description: p.description,
        required: p.required,
        textVersion: p.textVersion,
        granted,
        // Concedeu um texto antigo: tem de voltar a consentir (o texto mudou).
        outdated: last?.action === 'GRANTED' && last.textVersion !== p.textVersion,
        lastChangeAt: last?.createdAt ?? null,
      };
    });
  }

  grant(user: CurrentUserData, purposeId: string, dto: ConsentActionDto, ip?: string) {
    return this.record(user, purposeId, 'GRANTED', dto, ip);
  }

  revoke(user: CurrentUserData, purposeId: string, dto: ConsentActionDto, ip?: string) {
    return this.record(user, purposeId, 'REVOKED', dto, ip);
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private async record(
    user: CurrentUserData,
    purposeId: string,
    action: ComplianceConsentAction,
    dto: ConsentActionDto,
    ip?: string,
  ) {
    const purpose = await this.getPurpose(purposeId);
    if (!purpose.active) {
      throw new BadRequestException('Esta finalidade já não está em vigor.');
    }
    const last = await this.prisma.complianceConsentRecord.findFirst({
      where: { purposeId, userId: user.id },
      orderBy: { createdAt: 'desc' },
    });
    // Idempotente: repetir o mesmo estado não enche o histórico.
    if (
      action === 'GRANTED' &&
      last?.action === 'GRANTED' &&
      last.textVersion === purpose.textVersion
    ) {
      return last;
    }
    if (action === 'REVOKED' && (!last || last.action === 'REVOKED')) return last;

    const row = await this.prisma.complianceConsentRecord.create({
      data: {
        tenantId: purpose.tenantId,
        purposeId,
        userId: user.id,
        action,
        textVersion: purpose.textVersion,
        textSnapshot: purpose.description,
        ip: ip ?? null,
        channel: dto.channel ?? 'WEB',
      },
    });
    await this.audit.log(
      user.id,
      action === 'GRANTED' ? 'CONSENT_GRANT' : 'CONSENT_REVOKE',
      COMPLIANCE_AUDIT.CONSENT,
      row.id,
      {
        purposeCode: purpose.code,
        textVersion: purpose.textVersion,
      },
    );
    return row;
  }

  /** Última linha por utilizador para uma finalidade. */
  private async latestByUser(purposeId: string) {
    const rows = await this.prisma.complianceConsentRecord.findMany({
      where: { purposeId },
      orderBy: { createdAt: 'desc' },
      distinct: ['userId'],
      select: { userId: true, action: true, textVersion: true },
    });
    return new Map(rows.map(r => [r.userId, r]));
  }

  private async getPurpose(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.complianceConsentPurpose.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Finalidade não encontrada.');
    return row;
  }
}
