// src/health-safety/incidents/hs-actions.service.ts
// Ações corretivas e preventivas (CAPA): nascem de acidentes, não conformidades de inspeção ou
// riscos. Têm responsável, prazo, evidência de conclusão e verificação de eficácia.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HsActionStatus, HsCorrectiveAction, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { UploadsService } from '../../uploads/uploads.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT, HS_UPLOAD } from '../hs.constants';
import { HsSettingsService } from '../settings/hs-settings.service';
import { CreateActionDto, ListActionsQueryDto, UpdateActionDto } from './hs-incidents.dto';

export const ACTION_EVIDENCE_OWNER = 'HS_ACTION_EVIDENCE';
const OPEN: HsActionStatus[] = [HsActionStatus.OPEN, HsActionStatus.IN_PROGRESS];

/** Transições permitidas (puro; testável). */
export const ACTION_TRANSITIONS: Record<HsActionStatus, readonly HsActionStatus[]> = {
  OPEN: ['IN_PROGRESS', 'DONE', 'CANCELLED'],
  IN_PROGRESS: ['DONE', 'CANCELLED'],
  DONE: ['VERIFIED', 'IN_PROGRESS'],
  VERIFIED: [],
  CANCELLED: [],
};

@Injectable()
export class HsActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
    private readonly uploads: UploadsService,
  ) {}

  private canSeeAll(p: HsProfile): boolean {
    return p.isAdmin || p.isReader || p.isTechnician || p.isCommittee;
  }

  async list(user: CurrentUserData, q: ListActionsQueryDto) {
    const p = await this.access.profile(user);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const now = new Date();
    const mineOnly = q.mine === 'true' || !this.canSeeAll(p);
    const where: Prisma.HsCorrectiveActionWhereInput = {
      tenantId,
      ...(mineOnly ? { responsibleId: user.id } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue === 'true' ? { status: { in: OPEN }, dueAt: { lt: now } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.hsCorrectiveAction.findMany({
        where,
        orderBy: [{ dueAt: 'asc' }],
        skip,
        take,
      }),
      this.prisma.hsCorrectiveAction.count({ where }),
    ]);
    const users = await this.prisma.user.findMany({
      where: { id: { in: rows.map(r => r.responsibleId) } },
      select: { id: true, fullName: true },
    });
    const name = new Map(users.map(u => [u.id, u.fullName]));
    const data = rows.map(r => ({
      ...r,
      responsibleName: name.get(r.responsibleId) ?? '—',
      overdue: OPEN.includes(r.status) && r.dueAt < now,
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async create(user: CurrentUserData, dto: CreateActionDto) {
    this.access.assertManage(await this.access.profile(user));
    if (!dto.incidentId && !dto.findingId && !dto.hazardId) {
      throw new BadRequestException('Indique a origem da ação (ocorrência, achado ou perigo).');
    }
    const tenantId = await this.settings.resolveTenantId();
    if (dto.incidentId) {
      const i = await this.prisma.hsIncident.findFirst({ where: { id: dto.incidentId, tenantId } });
      if (!i) throw new NotFoundException('Ocorrência não encontrada.');
    }
    if (dto.findingId) {
      const f = await this.prisma.hsInspectionFinding.findFirst({
        where: { id: dto.findingId, tenantId },
      });
      if (!f) throw new NotFoundException('Achado não encontrado.');
    }
    const row = await this.prisma.hsCorrectiveAction.create({
      data: { tenantId, ...dto, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.CORRECTIVE_ACTION, row.id, {
      incidentId: dto.incidentId,
      findingId: dto.findingId,
    });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateActionDto) {
    const p = await this.access.profile(user);
    this.access.assertCanWrite(p);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsCorrectiveAction.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Ação não encontrada.');
    const isManager = p.isAdmin || p.isTechnician;
    // O responsável pode avançar a própria ação; só a gestão reatribui, muda prazo e verifica eficácia.
    if (!isManager && cur.responsibleId !== user.id) {
      throw new ForbiddenException('Só o responsável ou a gestão podem alterar esta ação.');
    }
    if (
      !isManager &&
      (dto.responsibleId !== undefined ||
        dto.dueAt !== undefined ||
        dto.effectivenessNote !== undefined ||
        dto.status === 'VERIFIED')
    ) {
      throw new ForbiddenException(
        'Só a gestão pode reatribuir, alterar prazos ou verificar a eficácia.',
      );
    }
    const data: Prisma.HsCorrectiveActionUpdateInput = {};
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.responsibleId !== undefined) data.responsibleId = dto.responsibleId;
    if (dto.dueAt !== undefined) {
      data.dueAt = dto.dueAt;
      data.overdueNotifiedAt = null;
    }
    if (dto.evidenceNote !== undefined) data.evidenceNote = dto.evidenceNote;

    let claimed: string | null = null;
    if (dto.evidenceFileId) {
      await this.uploads.claim(dto.evidenceFileId, user.id, {
        type: ACTION_EVIDENCE_OWNER,
        id,
        purpose: HS_UPLOAD.EVIDENCE,
      });
      claimed = dto.evidenceFileId;
      data.evidenceFileId = dto.evidenceFileId;
    }
    if (dto.status && dto.status !== cur.status) {
      if (!ACTION_TRANSITIONS[cur.status].includes(dto.status)) {
        if (claimed) await this.uploads.release(claimed);
        throw new BadRequestException('Transição de estado inválida.');
      }
      if (dto.status === HsActionStatus.DONE) {
        const hasEvidence =
          Boolean(dto.evidenceNote ?? cur.evidenceNote) ||
          Boolean(dto.evidenceFileId ?? cur.evidenceFileId);
        if (!hasEvidence) {
          if (claimed) await this.uploads.release(claimed);
          throw new BadRequestException('Indique a evidência de conclusão.');
        }
        data.completedAt = new Date();
      }
      if (dto.status === HsActionStatus.VERIFIED) {
        const note = dto.effectivenessNote ?? cur.effectivenessNote;
        if (!note) {
          if (claimed) await this.uploads.release(claimed);
          throw new BadRequestException('Indique a verificação de eficácia.');
        }
        data.effectivenessVerifiedAt = new Date();
      }
      data.status = dto.status;
    }
    if (dto.effectivenessNote !== undefined) data.effectivenessNote = dto.effectivenessNote;
    let row: HsCorrectiveAction;
    try {
      row = await this.prisma.hsCorrectiveAction.update({ where: { id }, data });
    } catch (e) {
      if (claimed) await this.uploads.release(claimed);
      throw e;
    }
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.CORRECTIVE_ACTION, id, {
      changed: Object.keys(dto),
      status: row.status,
    });
    return row;
  }

  /** Há ações ainda por concluir/verificar para esta ocorrência? (impede o encerramento) */
  async hasUnresolved(tenantId: string, incidentId: string): Promise<number> {
    return this.prisma.hsCorrectiveAction.count({
      where: {
        tenantId,
        incidentId,
        status: { in: [HsActionStatus.OPEN, HsActionStatus.IN_PROGRESS, HsActionStatus.DONE] },
      },
    });
  }
}
