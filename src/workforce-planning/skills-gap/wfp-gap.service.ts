// src/workforce-planning/skills-gap/wfp-gap.service.ts
// 12.5 Análise de lacunas: oferta atual (UserCompetency, módulo Competências) vs. procura (12.4).
// Visão AGREGADA por defeito; o detalhe por colaborador só chega a RH e chefia direta e é auditado.
// Integrações são SUGESTÕES (WfpSuggestion) — nunca criam formação, PDI ou vaga sozinhas.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, WfpSuggestionStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { WfpAccessService, WfpScope } from '../wfp-access.service';
import { WfpAuditService } from '../wfp-audit.service';
import { activeUsersWhere, WfpDataService } from '../wfp-data.service';
import { computeGap } from '../wfp-engine';
import { WfpSettingsService } from '../settings/wfp-settings.service';
import { WFP_AUDIT } from '../wfp.constants';
import { DecideSuggestionDto, RunGapAnalysisDto, SuggestDto, UpdateGapItemDto } from '../wfp.dto';

const DAY = 86_400_000;
const SEV_ORDER = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

@Injectable()
export class WfpGapService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: WfpDataService,
    private readonly access: WfpAccessService,
    private readonly audit: WfpAuditService,
    private readonly settings: WfpSettingsService,
  ) {}

  async run(user: CurrentUserData, scope: WfpScope, dto: RunGapAnalysisDto) {
    this.access.assertCanWrite(user);
    if (dto.departmentId != null) this.access.assertDepartment(scope, dto.departmentId);
    else if (!scope.all) throw new ForbiddenException('Indique o departamento da análise.');
    const tenantId = await this.settings.resolveTenantId();
    const limit = dto.horizonDate ? new Date(dto.horizonDate) : null;
    const reqs = await this.prisma.wfpSkillRequirement.findMany({
      where: {
        tenantId,
        ...(limit ? { horizonDate: { lte: limit } } : {}),
        ...(dto.planVersionId ? { planVersionId: dto.planVersionId } : {}),
        ...(dto.departmentId != null ? { departmentId: dto.departmentId } : {}),
      },
    });
    if (!reqs.length) {
      throw new BadRequestException('Não há requisitos de competências para analisar (aba 12.4).');
    }
    // Sem data-limite, a análise cobre todos os requisitos e guarda o horizonte mais distante.
    const horizon = limit ?? new Date(Math.max(...reqs.map(r => r.horizonDate.getTime())));
    const comps = await this.prisma.competency.findMany({
      where: { id: { in: [...new Set(reqs.map(r => r.competencyId))] } },
      select: { id: true, isCritical: true },
    });
    const crit = new Map(comps.map(c => [c.id, c.isCritical]));
    const s = await this.settings.get(tenantId);
    const analysis = await this.prisma.wfpSkillGapAnalysis.create({
      data: {
        tenantId,
        name: dto.name,
        departmentId: dto.departmentId,
        horizonDate: horizon,
        runById: user.id,
        params: { planVersionId: dto.planVersionId ?? null },
      },
    });
    const items: Prisma.WfpSkillGapItemCreateManyInput[] = [];
    for (const r of reqs) {
      const available = await this.data.competencySupply(r.competencyId, r.requiredLevel, {
        departmentId: r.departmentId,
        positionId: r.scope === 'POSITION' ? r.positionId : null,
      });
      const isCritical = r.trend === 'CRITICAL' || (crit.get(r.competencyId) ?? false);
      const g = computeGap({
        requiredCount: r.requiredCount,
        availableCount: available,
        isCritical,
        daysToHorizon: Math.round((r.horizonDate.getTime() - Date.now()) / DAY),
      });
      items.push({
        tenantId,
        analysisId: analysis.id,
        competencyId: r.competencyId,
        departmentId: r.departmentId,
        positionId: r.positionId,
        requiredLevel: r.requiredLevel,
        requiredCount: r.requiredCount,
        availableCount: available,
        gap: g.gap,
        isCritical,
        severity: g.severity,
        strategy: r.strategy,
      });
    }
    await this.prisma.wfpSkillGapItem.createMany({ data: items });
    const critItems = items.filter(i => i.isCritical);
    const summary = {
      items: items.length,
      deficits: items.filter(i => i.gap > 0).length,
      criticalCoveragePct: critItems.length
        ? Math.round((critItems.filter(i => i.gap <= 0).length / critItems.length) * 1000) / 10
        : null,
      openCriticalGaps: critItems.filter(i => i.gap > 0).length,
      aggregateMinGroupSize: s.aggregateMinGroupSize,
    };
    await this.prisma.wfpSkillGapAnalysis.update({ where: { id: analysis.id }, data: { summary } });
    await this.audit.log(user.id, 'CREATE', WFP_AUDIT.GAP_ANALYSIS, analysis.id, summary);
    return { id: analysis.id, summary };
  }

  async list(scope: WfpScope) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.wfpSkillGapAnalysis.findMany({
      where: {
        tenantId,
        ...(scope.all
          ? {}
          : { departmentId: { in: scope.departmentIds.length ? scope.departmentIds : [-1] } }),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  private async findAnalysis(scope: WfpScope, id: string) {
    const tenantId = await this.settings.resolveTenantId();
    const a = await this.prisma.wfpSkillGapAnalysis.findFirst({ where: { id, tenantId } });
    if (!a) throw new NotFoundException('Análise não encontrada.');
    if (!scope.all) this.access.assertDepartment(scope, a.departmentId);
    return a;
  }

  /** Itens agregados + matriz (competências × departamentos), ranking e investimento. */
  async get(scope: WfpScope, id: string) {
    const analysis = await this.findAnalysis(scope, id);
    const items = await this.prisma.wfpSkillGapItem.findMany({
      where: { analysisId: id },
      orderBy: [{ gap: 'desc' }],
    });
    const [comps, depts, positions] = await Promise.all([
      this.prisma.competency.findMany({
        where: { id: { in: [...new Set(items.map(i => i.competencyId))] } },
        select: { id: true, name: true },
      }),
      this.data.departmentNames(),
      this.prisma.position.findMany({ select: { id: true, name: true } }),
    ]);
    const cMap = new Map(comps.map(c => [c.id, c.name]));
    const pMap = new Map(positions.map(p => [p.id, p.name]));
    const rows = items.map(i => ({
      ...i,
      estimatedCost: i.estimatedCost?.toString() ?? null,
      competency: cMap.get(i.competencyId) ?? '—',
      department: i.departmentId != null ? (depts.get(i.departmentId) ?? '—') : 'Organização',
      position: i.positionId != null ? (pMap.get(i.positionId) ?? null) : null,
      state: i.gap > 0 ? 'DEFICIT' : i.gap === 0 ? 'BALANCED' : 'SURPLUS',
      coveragePct:
        i.requiredCount > 0
          ? Math.min(100, Math.round((i.availableCount / i.requiredCount) * 100))
          : 100,
    }));
    const matrix = new Map<string, Record<string, number>>();
    for (const r of rows) {
      const row = matrix.get(r.competency) ?? {};
      row[r.department] = (row[r.department] ?? 0) + r.gap;
      matrix.set(r.competency, row);
    }
    const investment = rows.reduce((s, r) => s.plus(r.estimatedCost ?? 0), new Prisma.Decimal(0));
    return {
      analysis,
      items: rows,
      ranking: rows
        .filter(r => r.gap > 0)
        .sort(
          (a, b) => SEV_ORDER.indexOf(b.severity) - SEV_ORDER.indexOf(a.severity) || b.gap - a.gap,
        )
        .slice(0, 10),
      matrix: [...matrix.entries()].map(([competency, byDepartment]) => ({
        competency,
        byDepartment,
      })),
      investment: investment.toFixed(2),
    };
  }

  /** Evolução entre duas análises: variação da lacuna por competência/departamento/cargo. */
  async compare(scope: WfpScope, a: string, b: string) {
    await Promise.all([this.findAnalysis(scope, a), this.findAnalysis(scope, b)]);
    const [ia, ib] = await Promise.all([
      this.prisma.wfpSkillGapItem.findMany({ where: { analysisId: a } }),
      this.prisma.wfpSkillGapItem.findMany({ where: { analysisId: b } }),
    ]);
    const key = (i: {
      competencyId: number;
      departmentId: number | null;
      positionId: number | null;
    }) => `${i.competencyId}|${i.departmentId ?? 'N'}|${i.positionId ?? 'N'}`;
    const mb = new Map(ib.map(i => [key(i), i]));
    const diffs = ia
      .map(i => {
        const o = mb.get(key(i));
        return {
          competencyId: i.competencyId,
          departmentId: i.departmentId,
          gapBefore: i.gap,
          gapAfter: o?.gap ?? null,
          change: o ? o.gap - i.gap : null,
        };
      })
      .filter(d => d.change !== null && d.change !== 0);
    return {
      diffs,
      closed: diffs.filter(d => d.change < 0).length,
      worsened: diffs.filter(d => d.change > 0).length,
    };
  }

  async updateItem(user: CurrentUserData, scope: WfpScope, itemId: string, dto: UpdateGapItemDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const item = await this.prisma.wfpSkillGapItem.findFirst({
      where: { id: itemId, tenantId: await this.settings.resolveTenantId() },
    });
    if (!item) throw new NotFoundException('Item não encontrado.');
    const updated = await this.prisma.wfpSkillGapItem.update({
      where: { id: itemId },
      data: { ...dto, ...(dto.dueDate ? { dueDate: new Date(dto.dueDate) } : {}) },
    });
    await this.audit.log(user.id, 'UPDATE', WFP_AUDIT.GAP_ITEM, itemId, {
      changed: Object.keys(dto),
    });
    return updated;
  }

  /** Detalhe por colaborador (abaixo do nível exigido): RH e chefia direta; auditado; sem avaliações. */
  async people(user: CurrentUserData, scope: WfpScope, itemId: string) {
    if (scope.isDirector || scope.isAuditor) {
      throw new ForbiddenException(
        'O detalhe por colaborador só está disponível ao RH e à chefia direta.',
      );
    }
    const item = await this.prisma.wfpSkillGapItem.findFirst({
      where: { id: itemId, tenantId: await this.settings.resolveTenantId() },
    });
    if (!item) throw new NotFoundException('Item não encontrado.');
    if (!scope.isAdmin) this.access.assertDepartment(scope, item.departmentId);
    const rows = await this.prisma.userCompetency.findMany({
      where: {
        competencyId: item.competencyId,
        currentLevel: { lt: item.requiredLevel },
        user: {
          ...activeUsersWhere(),
          ...(item.departmentId != null ? { departmentId: item.departmentId } : {}),
          ...(item.positionId != null ? { positionId: item.positionId } : {}),
        },
      },
      select: { currentLevel: true, user: { select: { id: true, fullName: true } } },
      orderBy: { currentLevel: 'desc' },
      take: 100,
    });
    await this.audit.log(user.id, 'READ', WFP_AUDIT.GAP_ITEM, itemId, { count: rows.length });
    return {
      requiredLevel: item.requiredLevel,
      people: rows.map(r => ({
        userId: r.user.id,
        fullName: r.user.fullName,
        currentLevel: r.currentLevel,
      })),
    };
  }

  // ─── Sugestões ─────────────────────────────────────────────────────────

  async suggest(user: CurrentUserData, scope: WfpScope, itemId: string, dto: SuggestDto) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const tenantId = await this.settings.resolveTenantId();
    const item = await this.prisma.wfpSkillGapItem.findFirst({ where: { id: itemId, tenantId } });
    if (!item) throw new NotFoundException('Item não encontrado.');
    const comp = await this.prisma.competency.findUnique({
      where: { id: item.competencyId },
      select: { name: true },
    });
    const label = {
      TRAINING: 'Formação',
      PDI_ACTION: 'Ação de PDI',
      HIRING: 'Contratação',
      MENTORING: 'Mentoria',
    }[dto.kind];
    const sugg = await this.prisma.wfpSuggestion.create({
      data: {
        tenantId,
        gapItemId: itemId,
        kind: dto.kind,
        competencyId: item.competencyId,
        departmentId: item.departmentId,
        courseId: dto.courseId,
        title: `${label}: ${comp?.name ?? 'competência'} (lacuna de ${item.gap})`,
        detail: dto.detail,
        createdById: user.id,
      },
    });
    let needId: string | null = null;
    if (dto.kind === 'HIRING') {
      // Cria só um RASCUNHO de necessidade (12.3); a decisão continua humana.
      const year = new Date().getUTCFullYear();
      const n = await this.prisma.wfpHiringNeed.count({
        where: { tenantId, code: { startsWith: `NEC-${year}-` } },
      });
      const need = await this.prisma.wfpHiringNeed.create({
        data: {
          tenantId,
          code: `NEC-${year}-${String(n + 1).padStart(4, '0')}`,
          departmentId: item.departmentId,
          positionId: item.positionId,
          title: `Competência: ${comp?.name ?? ''}`.trim(),
          quantity: Math.max(1, item.gap),
          neededBy: new Date(Date.now() + 90 * DAY),
          reason: 'NEW_SKILL',
          origin: 'SKILL_GAP',
          skillGapItemId: itemId,
          proposedById: user.id,
        },
      });
      needId = need.id;
    }
    await this.audit.log(user.id, 'CREATE', 'WfpSuggestion', sugg.id, { kind: dto.kind, itemId });
    return { suggestion: sugg, hiringNeedId: needId };
  }

  async suggestions(scope: WfpScope, status?: string) {
    const tenantId = await this.settings.resolveTenantId();
    const st =
      status && ['PENDING', 'ACCEPTED', 'DISMISSED'].includes(status)
        ? (status as WfpSuggestionStatus)
        : undefined;
    return this.prisma.wfpSuggestion.findMany({
      where: { tenantId, ...(st ? { status: st } : {}), ...this.access.departmentFilter(scope) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  async decideSuggestion(
    user: CurrentUserData,
    scope: WfpScope,
    id: string,
    dto: DecideSuggestionDto,
  ) {
    this.access.assertCanWrite(user);
    this.access.assertManage(scope);
    const row = await this.prisma.wfpSuggestion.findFirst({
      where: { id, tenantId: await this.settings.resolveTenantId() },
    });
    if (!row) throw new NotFoundException('Sugestão não encontrada.');
    if (row.status !== 'PENDING') throw new BadRequestException('A sugestão já foi decidida.');
    const updated = await this.prisma.wfpSuggestion.update({
      where: { id },
      data: {
        status: dto.accept ? 'ACCEPTED' : 'DISMISSED',
        decidedById: user.id,
        decidedAt: new Date(),
      },
    });
    await this.audit.log(user.id, dto.accept ? 'ACCEPT' : 'DISMISS', 'WfpSuggestion', id, {});
    return updated;
  }
}
