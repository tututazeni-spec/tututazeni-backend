// src/workforce-planning/skills-planning/wfp-skills.service.ts
// 12.4 Planeamento de competências: usa o catálogo e os níveis do módulo Competências
// (nenhum catálogo paralelo). Só guarda o que é PLANEADO (procura futura, criticidade, estratégia).
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { skillPriorityScore } from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import { CreateSkillRequirementDto, SkillQueryDto, UpdateSkillRequirementDto } from '../wfp.dto';

const DAY = 86_400_000;

@Injectable()
export class WfpSkillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly settings: WfpSettingsService,
  ) {}

  /** Chefias veem requisitos da sua área e os da organização (sem departamento). */
  private scopeWhere(scope: WfpScope): Prisma.WfpSkillRequirementWhereInput {
    if (scope.all) return {};
    return {
      OR: [
        { departmentId: null },
        { departmentId: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } },
      ],
    };
  }

  async list(scope: WfpScope, q: SkillQueryDto) {
    const tenantId = await this.settings.resolveTenantId();
    const rows = await this.prisma.wfpSkillRequirement.findMany({
      where: {
        tenantId,
        AND: [this.scopeWhere(scope)],
        ...(q.planVersionId ? { planVersionId: q.planVersionId } : {}),
        ...(q.departmentId != null ? { departmentId: q.departmentId } : {}),
        ...(q.positionId != null ? { positionId: q.positionId } : {}),
        ...(q.trend ? { trend: q.trend } : {}),
      },
      orderBy: [{ horizonDate: 'asc' }],
      take: 1000,
    });
    const [comps, positions, depts] = await Promise.all([
      this.prisma.competency.findMany({
        where: { id: { in: [...new Set(rows.map(r => r.competencyId))] } },
        select: { id: true, name: true, category: true, isCritical: true, scaleMax: true },
      }),
      this.prisma.position.findMany({ select: { id: true, name: true } }),
      this.prisma.department.findMany({ select: { id: true, name: true } }),
    ]);
    const cMap = new Map(comps.map(c => [c.id, c]));
    const pMap = new Map(positions.map(p => [p.id, p.name]));
    const dMap = new Map(depts.map(d => [d.id, d.name]));
    return {
      rows: rows
        .map(r => ({
          ...r,
          competency: cMap.get(r.competencyId) ?? null,
          position: r.positionId != null ? (pMap.get(r.positionId) ?? null) : null,
          department: r.departmentId != null ? (dMap.get(r.departmentId) ?? null) : null,
          priorityScore: skillPriorityScore(r.strategicImpact, r.acquisitionHard),
        }))
        .sort((a, b) => b.priorityScore - a.priorityScore),
    };
  }

  private assertCanEditDept(scope: WfpScope, departmentId: number | null | undefined): void {
    if (scope.isAdmin) return;
    if (departmentId == null) {
      throw new ForbiddenException('Só o RH define requisitos para toda a organização.');
    }
    this.access.assertDepartment(scope, departmentId);
  }

  async create(user: CurrentUserData, scope: WfpScope, dto: CreateSkillRequirementDto) {
    this.access.assertCanWrite(user);
    this.assertCanEditDept(scope, dto.departmentId);
    const tenantId = await this.settings.resolveTenantId();
    const comp = await this.prisma.competency.findUnique({
      where: { id: dto.competencyId },
      select: { id: true, scaleMax: true },
    });
    if (!comp) throw new BadRequestException('A competência não existe no catálogo.');
    if (dto.requiredLevel > comp.scaleMax) {
      throw new BadRequestException(`O nível máximo desta competência é ${comp.scaleMax}.`);
    }
    if ((dto.scope ?? 'POSITION') === 'POSITION' && dto.positionId == null) {
      throw new BadRequestException('Indique o cargo para um requisito por cargo.');
    }
    if (dto.scope === 'INITIATIVE' && !dto.initiative?.trim()) {
      throw new BadRequestException('Indique a iniciativa estratégica.');
    }
    const row = await this.prisma.wfpSkillRequirement.create({
      data: { ...dto, horizonDate: new Date(dto.horizonDate), tenantId, createdById: user.id },
    });
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.SKILL_REQUIREMENT, row.id, {
      competencyId: dto.competencyId,
    });
    return row;
  }

  private async find(scope: WfpScope, id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const row = await this.prisma.wfpSkillRequirement.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Requisito não encontrado.');
    if (!scope.all && row.departmentId != null)
      this.access.assertDepartment(scope, row.departmentId);
    return row;
  }

  async update(user: CurrentUserData, scope: WfpScope, id: string, dto: UpdateSkillRequirementDto) {
    this.access.assertCanWrite(user);
    const row = await this.find(scope, id);
    this.assertCanEditDept(scope, row.departmentId);
    const updated = await this.prisma.wfpSkillRequirement.update({
      where: { id },
      data: { ...dto, ...(dto.horizonDate ? { horizonDate: new Date(dto.horizonDate) } : {}) },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.SKILL_REQUIREMENT, id, {
      changed: Object.keys(dto),
    });
    return updated;
  }

  async remove(user: CurrentUserData, scope: WfpScope, id: string) {
    this.access.assertCanWrite(user);
    const row = await this.find(scope, id);
    this.assertCanEditDept(scope, row.departmentId);
    await this.prisma.wfpSkillRequirement.delete({ where: { id } });
    await this.audit.log(user.id, 'DELETE', WFP_AUDIT.SKILL_REQUIREMENT, id, {});
    return { deleted: true };
  }

  /** Perfil de competências exigido ao cargo (do módulo Competências/Carreira). */
  async positionProfile(positionId: number) {
    const rows = await this.prisma.positionCompetency.findMany({
      where: { positionId },
      include: {
        competency: { select: { id: true, name: true, category: true, isCritical: true } },
      },
    });
    return {
      rows: rows.map(r => ({
        competencyId: r.competencyId,
        name: r.competency.name,
        category: r.competency.category,
        isCritical: r.competency.isCritical,
        requiredLevel: r.requiredLevel,
        priority: r.priority,
      })),
    };
  }

  async overview(scope: WfpScope, q: SkillQueryDto) {
    const { rows } = await this.list(scope, q);
    const now = Date.now();
    const bucket = (d: Date): string => {
      const days = (d.getTime() - now) / DAY;
      return days <= 183 ? 'H6' : days <= 365 ? 'H12' : days <= 730 ? 'H24' : 'H24P';
    };
    const byHorizon: Record<string, number> = { H6: 0, H12: 0, H24: 0, H24P: 0 };
    for (const r of rows) byHorizon[bucket(r.horizonDate)] += r.requiredCount;
    const critical = rows.filter(r => r.trend === 'CRITICAL' || r.competency?.isCritical);
    const withStrategy = rows.filter(r => r.strategy != null);
    return {
      requirements: rows.length,
      criticalMapped: new Set(critical.map(r => r.competencyId)).size,
      emerging: rows.filter(r => r.trend === 'EMERGING').length,
      declining: rows.filter(r => r.trend === 'DECLINING').length,
      plannedCoveragePct: rows.length
        ? Math.round((withStrategy.length / rows.length) * 1000) / 10
        : null,
      byHorizon,
      topPriorities: rows.slice(0, 5).map(r => ({
        id: r.id,
        competency: r.competency?.name ?? '—',
        priorityScore: r.priorityScore,
        trend: r.trend,
      })),
    };
  }
}
