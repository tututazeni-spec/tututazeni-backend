// src/health-safety/risk-management/hs-risks.service.ts
// Aba 10.5 — Gestão de riscos: matriz probabilidade × severidade (inerente e residual), medidas de
// controlo, revisões versionadas e mapa de riscos. É a base que determina exames (10.2), EPI (10.6)
// e formação (10.7) por cargo (`riskCategoriesForPosition`).
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { HsActionStatus, HsRiskCategory, HsRiskLevel, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { buildPaginatedResponse } from '../../common/helpers/pagination.helper';
import { CurrentUserData } from '../../common/types/current-user';
import { HsAccessService, HsProfile, pageParams } from '../hs-access.service';
import { HsAuditService } from '../hs-audit.service';
import { HS_AUDIT } from '../hs.constants';
import { RISK_ORDER, RiskScale, riskLevel, riskScore } from '../hs-risk-level';
import { HsSettingsService } from '../settings/hs-settings.service';
import {
  CreateRiskAssessmentDto,
  HazardInputDto,
  ImportHazardDto,
  ListRisksQueryDto,
  MeasureInputDto,
  UpdateHazardDto,
  UpdateMeasureDto,
  UpdateRiskAssessmentDto,
} from './hs-risks.dto';

const OPEN_MEASURE: HsActionStatus[] = [HsActionStatus.OPEN, HsActionStatus.IN_PROGRESS];

function maxLevel(levels: HsRiskLevel[]): HsRiskLevel | null {
  if (levels.length === 0) return null;
  return levels.reduce((a, b) => (RISK_ORDER[b] > RISK_ORDER[a] ? b : a));
}

@Injectable()
export class HsRisksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly access: HsAccessService,
    private readonly audit: HsAuditService,
  ) {}

  private async scale(tenantId: string): Promise<RiskScale> {
    const s = await this.settings.get(tenantId);
    return {
      size: s.riskScaleSize,
      mediumFrom: s.riskMediumFrom,
      highFrom: s.riskHighFrom,
      criticalFrom: s.riskCriticalFrom,
    };
  }

  private assertCanRead(p: HsProfile): void {
    if (!(
      p.isAdmin ||
      p.isReader ||
      p.isTechnician ||
      p.isDoctor ||
      p.isCommittee ||
      p.isManager
    )) {
      throw new ForbiddenException('Sem acesso à gestão de riscos.');
    }
  }

  /** Calcula pontuações e níveis de um perigo; valida os valores contra a escala configurada. */
  hazardData(dto: HazardInputDto, scale: RiskScale) {
    const within = (n: number | undefined) => n === undefined || (n >= 1 && n <= scale.size);
    if (![dto.inherentProb, dto.inherentSev, dto.residualProb, dto.residualSev].every(within)) {
      throw new BadRequestException(`Os valores têm de estar entre 1 e ${scale.size}.`);
    }
    if ((dto.residualProb === undefined) !== (dto.residualSev === undefined)) {
      throw new BadRequestException('Indique probabilidade e severidade residuais em conjunto.');
    }
    const inherentScore = riskScore(dto.inherentProb, dto.inherentSev);
    const residualScore =
      dto.residualProb !== undefined && dto.residualSev !== undefined
        ? riskScore(dto.residualProb, dto.residualSev)
        : null;
    return {
      description: dto.description,
      category: dto.category,
      exposedCount: dto.exposedCount ?? 0,
      inherentProb: dto.inherentProb,
      inherentSev: dto.inherentSev,
      inherentScore,
      inherentLevel: riskLevel(inherentScore, scale),
      residualProb: dto.residualProb ?? null,
      residualSev: dto.residualSev ?? null,
      residualScore,
      residualLevel: residualScore === null ? null : riskLevel(residualScore, scale),
    };
  }

  private measureData(m: MeasureInputDto) {
    return {
      hierarchy: m.hierarchy,
      description: m.description,
      responsibleId: m.responsibleId ?? null,
      dueAt: m.dueAt ?? null,
      cost: m.cost !== undefined ? new Prisma.Decimal(m.cost) : null,
    };
  }

  // ─── Leitura ───────────────────────────────────────────────────────────────

  async list(user: CurrentUserData, q: ListRisksQueryDto) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const { page, limit, skip, take } = pageParams(q.page, q.limit);
    const where: Prisma.HsRiskAssessmentWhereInput = {
      tenantId,
      isActive: true,
      ...(q.departmentId ? { departmentId: q.departmentId } : {}),
      ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}),
      ...(q.overdue === 'true' ? { nextReviewAt: { lt: new Date() } } : {}),
      ...(q.level || q.category
        ? {
            hazards: {
              some: {
                ...(q.level ? { inherentLevel: q.level } : {}),
                ...(q.category ? { category: q.category } : {}),
              },
            },
          }
        : {}),
    };
    // A chefia só vê os riscos do seu departamento.
    if (p.isManager && !p.isAdmin && !p.isTechnician && !p.isReader) {
      const me = await this.prisma.user.findUnique({
        where: { id: p.userId },
        select: { departmentId: true },
      });
      where.departmentId = me?.departmentId ?? -1;
    }
    const [rows, total] = await Promise.all([
      this.prisma.hsRiskAssessment.findMany({
        where,
        include: {
          hazards: { select: { inherentLevel: true, residualLevel: true, category: true } },
        },
        orderBy: [{ nextReviewAt: 'asc' }, { createdAt: 'desc' }],
        skip,
        take,
      }),
      this.prisma.hsRiskAssessment.count({ where }),
    ]);
    const data = rows.map(({ hazards, ...r }) => ({
      ...r,
      hazardCount: hazards.length,
      categories: [...new Set(hazards.map(h => h.category))],
      maxInherent: maxLevel(hazards.map(h => h.inherentLevel)),
      maxResidual: maxLevel(hazards.flatMap(h => (h.residualLevel ? [h.residualLevel] : []))),
    }));
    return buildPaginatedResponse(data, total, page, limit);
  }

  async findOne(user: CurrentUserData, id: string) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsRiskAssessment.findFirst({
      where: { id, tenantId },
      include: {
        hazards: { include: { measures: true }, orderBy: { inherentScore: 'desc' } },
        revisions: {
          orderBy: { version: 'desc' },
          select: { id: true, version: true, createdAt: true },
        },
      },
    });
    if (!row) throw new NotFoundException('Avaliação não encontrada.');
    return row;
  }

  /** Mapa de riscos: departamento/local × nível (residual quando existe, senão inerente). */
  async heatmap(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.hsHazard.findMany({
      where: { tenantId, assessment: { isActive: true } },
      select: {
        inherentLevel: true,
        residualLevel: true,
        assessment: { select: { departmentId: true, location: true } },
      },
    });
    interface Cell {
      departmentId: number | null;
      location: string | null;
      counts: Record<HsRiskLevel, number>;
    }
    const cells = new Map<string, Cell>();
    for (const r of rows) {
      const level = r.residualLevel ?? r.inherentLevel;
      const key = `${r.assessment.departmentId ?? 'none'}|${r.assessment.location ?? ''}`;
      const cell: Cell = cells.get(key) ?? {
        departmentId: r.assessment.departmentId,
        location: r.assessment.location,
        counts: { LOW: 0, MEDIUM: 0, HIGH: 0, CRITICAL: 0 },
      };
      cell.counts[level]++;
      cells.set(key, cell);
    }
    const deptIds = [...cells.values()].flatMap(c => (c.departmentId ? [c.departmentId] : []));
    const depts = await this.prisma.department.findMany({
      where: { id: { in: deptIds } },
      select: { id: true, name: true },
    });
    const name = new Map(depts.map(d => [d.id, d.name]));
    return [...cells.values()].map(c => ({
      departmentId: c.departmentId,
      department: c.departmentId ? (name.get(c.departmentId) ?? '—') : 'Sem departamento',
      location: c.location,
      counts: c.counts,
    }));
  }

  async kpis(user: CurrentUserData) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    return this.kpisForTenant(await this.settings.resolveTenantId());
  }

  /** Também usado pelos Indicadores (10.9), sem verificação de perfil. */
  async kpisForTenant(tenantId: string) {
    const now = new Date();
    const [highOpen, measuresLate, overdueReviews, hazards] = await Promise.all([
      this.prisma.hsHazard.count({
        where: {
          tenantId,
          assessment: { isActive: true },
          OR: [
            { residualLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] } },
            {
              residualLevel: null,
              inherentLevel: { in: [HsRiskLevel.HIGH, HsRiskLevel.CRITICAL] },
            },
          ],
        },
      }),
      this.prisma.hsRiskControlMeasure.count({
        where: { tenantId, status: { in: OPEN_MEASURE }, dueAt: { lt: now } },
      }),
      this.prisma.hsRiskAssessment.count({
        where: { tenantId, isActive: true, nextReviewAt: { lt: now } },
      }),
      this.prisma.hsHazard.findMany({
        where: { tenantId, assessment: { isActive: true }, residualScore: { not: null } },
        select: { inherentScore: true, residualScore: true },
      }),
    ]);
    const inh = hazards.reduce((s, h) => s + h.inherentScore, 0);
    const res = hazards.reduce((s, h) => s + (h.residualScore ?? 0), 0);
    return {
      highOrCriticalOpen: highOpen,
      measuresOverdue: measuresLate,
      assessmentsOverdue: overdueReviews,
      residualReductionPct: inh > 0 ? Math.round(((inh - res) / inh) * 100) : null,
    };
  }

  // ─── Escrita ───────────────────────────────────────────────────────────────

  async create(user: CurrentUserData, dto: CreateRiskAssessmentDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const scale = await this.scale(tenantId);
    const hazards = dto.hazards.map(h => ({ h, data: this.hazardData(h, scale) }));
    const row = await this.prisma.hsRiskAssessment.create({
      data: {
        tenantId,
        title: dto.title,
        activity: dto.activity,
        location: dto.location,
        departmentId: dto.departmentId,
        positionIds: dto.positionIds ?? [],
        nextReviewAt: dto.nextReviewAt,
        assessedAt: new Date(),
        assessorId: user.id,
        hazards: {
          create: hazards.map(({ h, data }) => ({
            tenantId,
            ...data,
            measures: {
              create: (h.measures ?? []).map(m => ({ tenantId, ...this.measureData(m) })),
            },
          })),
        },
      },
      include: { hazards: { include: { measures: true } } },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.RISK, row.id, { hazards: row.hazards.length });
    return row;
  }

  async update(user: CurrentUserData, id: string, dto: UpdateRiskAssessmentDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    await this.mustFind(id);
    const row = await this.prisma.hsRiskAssessment.update({ where: { id }, data: dto });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.RISK, id, { changed: Object.keys(dto) });
    return row;
  }

  /** Nova revisão: guarda o estado atual como snapshot e sobe a versão (histórico de versões). */
  async revise(user: CurrentUserData, id: string, nextReviewAt?: Date) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const current = await this.prisma.hsRiskAssessment.findFirst({
      where: { id, tenantId },
      include: { hazards: { include: { measures: true } } },
    });
    if (!current) throw new NotFoundException('Avaliação não encontrada.');
    const [, row] = await this.prisma.$transaction([
      this.prisma.hsRiskRevision.create({
        data: {
          assessmentId: id,
          version: current.version,
          snapshot: JSON.parse(JSON.stringify(current)) as Prisma.InputJsonValue,
          createdById: user.id,
        },
      }),
      this.prisma.hsRiskAssessment.update({
        where: { id },
        data: {
          version: { increment: 1 },
          assessedAt: new Date(),
          assessorId: user.id,
          nextReviewAt,
        },
      }),
    ]);
    await this.audit.log(user.id, 'REVISE', HS_AUDIT.RISK, id, { version: row.version });
    return row;
  }

  async revision(user: CurrentUserData, id: string, version: number) {
    const p = await this.access.profile(user);
    this.assertCanRead(p);
    const tenantId = await this.settings.resolveTenantId();
    const rev = await this.prisma.hsRiskRevision.findFirst({
      where: { assessmentId: id, version, assessment: { tenantId } },
    });
    if (!rev) throw new NotFoundException('Revisão não encontrada.');
    return rev;
  }

  async addHazard(user: CurrentUserData, assessmentId: string, dto: HazardInputDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const a = await this.mustFind(assessmentId);
    const scale = await this.scale(a.tenantId);
    const row = await this.prisma.hsHazard.create({
      data: {
        tenantId: a.tenantId,
        assessmentId,
        ...this.hazardData(dto, scale),
        measures: {
          create: (dto.measures ?? []).map(m => ({ tenantId: a.tenantId, ...this.measureData(m) })),
        },
      },
      include: { measures: true },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.HAZARD, row.id, { assessmentId });
    return row;
  }

  async updateHazard(user: CurrentUserData, hazardId: string, dto: UpdateHazardDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsHazard.findFirst({ where: { id: hazardId, tenantId } });
    if (!cur) throw new NotFoundException('Perigo não encontrado.');
    const merged: HazardInputDto = {
      description: dto.description ?? cur.description,
      category: dto.category ?? cur.category,
      exposedCount: dto.exposedCount ?? cur.exposedCount,
      inherentProb: dto.inherentProb ?? cur.inherentProb,
      inherentSev: dto.inherentSev ?? cur.inherentSev,
      residualProb: dto.residualProb ?? cur.residualProb ?? undefined,
      residualSev: dto.residualSev ?? cur.residualSev ?? undefined,
    };
    const row = await this.prisma.hsHazard.update({
      where: { id: hazardId },
      data: this.hazardData(merged, await this.scale(tenantId)),
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.HAZARD, hazardId, {
      changed: Object.keys(dto),
    });
    return row;
  }

  async removeHazard(user: CurrentUserData, hazardId: string) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsHazard.findFirst({ where: { id: hazardId, tenantId } });
    if (!cur) throw new NotFoundException('Perigo não encontrado.');
    await this.prisma.hsHazard.delete({ where: { id: hazardId } });
    await this.audit.log(user.id, 'DELETE', HS_AUDIT.HAZARD, hazardId, {});
    return { ok: true };
  }

  async addMeasure(user: CurrentUserData, hazardId: string, dto: MeasureInputDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const hz = await this.prisma.hsHazard.findFirst({ where: { id: hazardId, tenantId } });
    if (!hz) throw new NotFoundException('Perigo não encontrado.');
    const row = await this.prisma.hsRiskControlMeasure.create({
      data: { tenantId, hazardId, ...this.measureData(dto) },
    });
    await this.audit.log(user.id, 'CREATE', HS_AUDIT.RISK_MEASURE, row.id, { hazardId });
    return row;
  }

  async updateMeasure(user: CurrentUserData, id: string, dto: UpdateMeasureDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    const cur = await this.prisma.hsRiskControlMeasure.findFirst({ where: { id, tenantId } });
    if (!cur) throw new NotFoundException('Medida não encontrada.');
    const row = await this.prisma.hsRiskControlMeasure.update({
      where: { id },
      data: {
        ...dto,
        completedAt: dto.status === HsActionStatus.DONE ? new Date() : undefined,
      },
    });
    await this.audit.log(user.id, 'UPDATE', HS_AUDIT.RISK_MEASURE, id, {
      changed: Object.keys(dto),
    });
    return row;
  }

  /** Importa um achado de inspeção ou uma ocorrência como novo perigo (spec 10.5). */
  async importHazard(user: CurrentUserData, dto: ImportHazardDto) {
    const p = await this.access.profile(user);
    this.access.assertManage(p);
    const tenantId = await this.settings.resolveTenantId();
    let description: string;
    let title: string;
    let departmentId: number | null = null;
    let location: string | null = null;
    if (dto.source === 'FINDING') {
      const f = await this.prisma.hsInspectionFinding.findFirst({
        where: { id: dto.sourceId, tenantId },
        include: { inspection: true },
      });
      if (!f) throw new NotFoundException('Achado não encontrado.');
      description = f.description;
      title = `Inspeção: ${f.inspection.title}`;
      departmentId = f.inspection.departmentId;
      location = f.inspection.location;
    } else {
      const i = await this.prisma.hsIncident.findFirst({ where: { id: dto.sourceId, tenantId } });
      if (!i) throw new NotFoundException('Ocorrência não encontrada.');
      description = i.description;
      title = 'Perigo identificado numa ocorrência';
      departmentId = i.departmentId;
      location = i.location;
    }
    const hazard = this.hazardData(
      {
        description,
        category: dto.category,
        inherentProb: dto.probability,
        inherentSev: dto.severity,
      },
      await this.scale(tenantId),
    );
    const assessmentId =
      dto.assessmentId ??
      (
        await this.prisma.hsRiskAssessment.create({
          data: {
            tenantId,
            title,
            departmentId,
            location,
            assessedAt: new Date(),
            assessorId: user.id,
          },
        })
      ).id;
    const row = await this.prisma.hsHazard.create({ data: { tenantId, assessmentId, ...hazard } });
    if (dto.source === 'FINDING') {
      await this.prisma.hsInspectionFinding.update({
        where: { id: dto.sourceId },
        data: { hazardId: row.id },
      });
    }
    await this.audit.log(user.id, 'IMPORT', HS_AUDIT.HAZARD, row.id, {
      source: dto.source,
      sourceId: dto.sourceId,
    });
    return row;
  }

  // ─── Para outros submódulos (exames, EPI, formação) ────────────────────────

  /** Categorias de risco ativas a que um cargo está exposto (determina exames/EPI/formação). */
  async riskCategoriesForPosition(
    tenantId: string,
    positionId: number | null | undefined,
  ): Promise<HsRiskCategory[]> {
    if (!positionId) return [];
    const rows = await this.prisma.hsHazard.findMany({
      where: { tenantId, assessment: { isActive: true, positionIds: { has: positionId } } },
      select: { category: true },
      distinct: ['category'],
    });
    return rows.map(r => r.category);
  }

  /** Mapa cargo → categorias de risco ativas (uma só consulta; para conformidade em massa). */
  async categoriesByPosition(tenantId: string): Promise<Map<number, Set<HsRiskCategory>>> {
    const assessments = await this.prisma.hsRiskAssessment.findMany({
      where: { tenantId, isActive: true },
      select: { positionIds: true, hazards: { select: { category: true } } },
    });
    const map = new Map<number, Set<HsRiskCategory>>();
    for (const a of assessments) {
      for (const pos of a.positionIds) {
        const set = map.get(pos) ?? new Set<HsRiskCategory>();
        a.hazards.forEach(h => set.add(h.category));
        map.set(pos, set);
      }
    }
    return map;
  }

  private async mustFind(id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.hsRiskAssessment.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Avaliação não encontrada.');
    return row;
  }
}
