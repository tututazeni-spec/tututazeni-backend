// src/compliance/labor-law/labor-law.service.ts
// Aba 17.3 — Legislação laboral: catálogo global (tenantId null, só o super administrador
// edita) + normas próprias da empresa. «Gerar obrigação» cria um item em 17.1.
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ComplianceLawTopic, ComplianceObligationCategory, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { ComplianceAuditService } from '../compliance-audit.service';
import { assertCanWrite, pageParams } from '../compliance-access';
import { COMPLIANCE_AUDIT } from '../compliance.constants';
import { ComplianceSettingsService } from '../settings/compliance-settings.service';
import { ObligationsService } from '../obligations/obligations.service';
import {
  CreateLawItemDto,
  GenerateObligationDto,
  LawItemQueryDto,
  UpdateLawItemDto,
} from './labor-law.dto';

/** Categoria de obrigação sugerida a partir do tema da norma. */
const TOPIC_TO_CATEGORY: Record<ComplianceLawTopic, ComplianceObligationCategory> = {
  VACATION: 'LABOR',
  WORKING_HOURS: 'LABOR',
  TERMINATION: 'LABOR',
  SALARY: 'LABOR',
  CONTRACTS: 'LABOR',
  SAFETY: 'SAFETY',
  SOCIAL_SECURITY: 'TAX',
  OTHER: 'OTHER',
};

@Injectable()
export class LaborLawService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: ComplianceSettingsService,
    private readonly audit: ComplianceAuditService,
    private readonly obligations: ObligationsService,
  ) {}

  async list(query: LawItemQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(query.page, query.limit);
    const where: Prisma.ComplianceLawItemWhereInput = {
      OR: [{ tenantId }, { tenantId: null }],
    };
    if (query.topic) where.topic = query.topic;
    if (query.status) where.status = query.status;
    if (query.q) {
      where.AND = [
        {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' } },
            { reference: { contains: query.q, mode: 'insensitive' } },
            { summary: { contains: query.q, mode: 'insensitive' } },
          ],
        },
      ];
    }
    const [rows, total] = await Promise.all([
      this.prisma.complianceLawItem.findMany({
        where,
        orderBy: [{ topic: 'asc' }, { title: 'asc' }],
        skip,
        take,
        include: { _count: { select: { obligations: true } } },
      }),
      this.prisma.complianceLawItem.count({ where }),
    ]);
    const data = rows.map(({ tenantId: t, ...r }) => ({ ...r, scope: t ? 'TENANT' : 'GLOBAL' }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(id: string) {
    const row = await this.get(id);
    const { tenantId, ...rest } = row;
    return { ...rest, scope: tenantId ? 'TENANT' : 'GLOBAL' };
  }

  async create(user: CurrentUserData, dto: CreateLawItemDto) {
    assertCanWrite(user);
    const { global, effectiveFrom, ...rest } = dto;
    if (global && !user.isSuperAdmin) {
      throw new ForbiddenException('Só o super administrador edita o catálogo global.');
    }
    const tenantId = global ? null : await this.settings.resolveTenantId();
    const row = await this.prisma.complianceLawItem.create({
      data: {
        ...rest,
        tenantId,
        effectiveFrom: effectiveFrom ? new Date(effectiveFrom) : null,
        createdById: user.id,
      },
    });
    await this.audit.log(user.id, 'CREATE', COMPLIANCE_AUDIT.LAW_ITEM, row.id, {
      reference: row.reference,
      global: !tenantId,
    });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateLawItemDto) {
    assertCanWrite(user);
    const current = await this.get(id);
    this.assertCanEdit(user, current.tenantId);
    const { global: _ignored, effectiveFrom, ...rest } = dto;
    const row = await this.prisma.complianceLawItem.update({
      where: { id },
      data: {
        ...rest,
        ...(effectiveFrom !== undefined ? { effectiveFrom: new Date(effectiveFrom) } : {}),
      },
    });
    await this.audit.log(user.id, 'UPDATE', COMPLIANCE_AUDIT.LAW_ITEM, id, {
      changed: Object.keys(rest),
    });
    return row;
  }

  async remove(user: CurrentUserData, id: string) {
    assertCanWrite(user);
    const current = await this.get(id);
    this.assertCanEdit(user, current.tenantId);
    await this.prisma.complianceLawItem.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', COMPLIANCE_AUDIT.LAW_ITEM, id, {
      reference: current.reference,
    });
    return { deleted: true };
  }

  /** «Gerar obrigação»: cria o item em 17.1 ligado à norma. */
  async generateObligation(user: CurrentUserData, id: string, dto: GenerateObligationDto) {
    assertCanWrite(user);
    const item = await this.get(id);
    return this.obligations.create(user, {
      title: item.title,
      description: item.summary,
      category: TOPIC_TO_CATEGORY[item.topic],
      legalSource: `${item.reference}`,
      jurisdiction: item.jurisdiction,
      dueDate: dto.dueDate,
      lawItemId: item.id,
    });
  }

  // ─── Internos ────────────────────────────────────────────────────────────

  private assertCanEdit(user: CurrentUserData, itemTenantId: string | null) {
    if (itemTenantId === null && !user.isSuperAdmin) {
      throw new ForbiddenException('O catálogo global só é editado pelo super administrador.');
    }
  }

  private async get(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.complianceLawItem.findFirst({
      where: { id, OR: [{ tenantId }, { tenantId: null }] },
    });
    if (!row) throw new NotFoundException('Norma não encontrada.');
    return row;
  }
}
