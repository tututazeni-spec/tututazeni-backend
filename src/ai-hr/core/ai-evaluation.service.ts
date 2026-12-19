// src/ai-hr/core/ai-evaluation.service.ts
// Avaliação e enviesamento (1.3.10): execuções de teste por funcionalidade e relatórios de
// desvios entre grupos (regra dos 4/5), sempre agregados e com supressão de grupos pequenos.
import { Injectable } from '@nestjs/common';
import { AiFeature, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AiSettingsService } from './ai-settings.service';
import { RecordEvaluationDto } from './ai-hr.dto';

export interface BiasObservation {
  stage: string;
  group: string;
  /** A sugestão favoreceu a pessoa (ex.: avançou/ficou no topo). */
  favourable: boolean;
}

export interface BiasFinding {
  stage: string;
  group: string;
  total: number;
  rate: number;
  /** rate / melhor taxa da etapa; < 0.8 sinaliza desvio. */
  impactRatio: number;
  flagged: boolean;
}

export interface BiasComputation {
  findings: BiasFinding[];
  suppressedGroups: number;
  flagged: number;
}

/** Função pura: agrega, suprime grupos < minGroupSize e aplica a regra dos 4/5. */
export function computeBias(
  obs: readonly BiasObservation[],
  minGroupSize: number,
): BiasComputation {
  const cells = new Map<string, { stage: string; group: string; total: number; fav: number }>();
  for (const o of obs) {
    const k = `${o.stage}\u0000${o.group}`;
    const c = cells.get(k) ?? { stage: o.stage, group: o.group, total: 0, fav: 0 };
    c.total++;
    if (o.favourable) c.fav++;
    cells.set(k, c);
  }
  let suppressed = 0;
  const visible = [...cells.values()].filter(c => {
    if (c.total < minGroupSize) {
      suppressed++;
      return false;
    }
    return true;
  });
  const bestByStage = new Map<string, number>();
  for (const c of visible) {
    bestByStage.set(c.stage, Math.max(bestByStage.get(c.stage) ?? 0, c.fav / c.total));
  }
  const findings = visible.map<BiasFinding>(c => {
    const rate = c.fav / c.total;
    const best = bestByStage.get(c.stage) ?? 0;
    const impactRatio = best > 0 ? rate / best : 1;
    return {
      stage: c.stage,
      group: c.group,
      total: c.total,
      rate: round(rate),
      impactRatio: round(impactRatio),
      flagged: impactRatio < 0.8,
    };
  });
  return {
    findings,
    suppressedGroups: suppressed,
    flagged: findings.filter(f => f.flagged).length,
  };
}

const round = (n: number): number => Math.round(n * 1000) / 1000;

@Injectable()
export class AiEvaluationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
  ) {}

  async recordRun(user: CurrentUserData, dto: RecordEvaluationDto) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiEvaluationRun.create({
      data: {
        tenantId,
        feature: dto.feature,
        promptKey: dto.promptKey,
        promptVersion: dto.promptVersion,
        total: dto.total,
        passed: Math.min(dto.passed, dto.total),
        metrics: dto.metrics,
        createdById: user.id,
      },
    });
  }

  async listRuns(feature?: AiFeature) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiEvaluationRun.findMany({
      where: { tenantId, feature },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** Persiste um relatório já calculado (as abas fornecem as observações agregáveis). */
  async saveBiasReport(
    userId: number,
    feature: AiFeature,
    period: { start: Date; end: Date },
    obs: readonly BiasObservation[],
  ) {
    const tenantId = await this.settings.resolveTenantId();
    const s = await this.settings.get(tenantId);
    const result = computeBias(obs, s.minGroupSize);
    return this.prisma.aiBiasReport.create({
      data: {
        tenantId,
        feature,
        periodStart: period.start,
        periodEnd: period.end,
        findings: result as unknown as Prisma.InputJsonValue,
        flagged: result.flagged,
        createdById: userId,
      },
    });
  }

  async listBiasReports(feature?: AiFeature) {
    const tenantId = await this.settings.resolveTenantId();
    return this.prisma.aiBiasReport.findMany({
      where: { tenantId, feature },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }
}
