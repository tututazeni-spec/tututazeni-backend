// ============================================================
// INNOVA — MATRIZ 9 BOX — CONFIGURAÇÃO (pesos e limiares versionados)
// Cada alteração cria uma nova versão e desactiva a anterior (transacção).
// Sem registo na base de dados, vale DEFAULT_NINE_BOX_CONFIG (versão 0).
// ============================================================

import { BadRequestException, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { DEFAULT_NINE_BOX_CONFIG, NineBoxConfig } from './nine-box-engine';
import { UpdateNineBoxConfigDto } from './evaluation360.dto';

export interface ActiveNineBoxConfig {
  version: number;
  config: NineBoxConfig;
  note: string | null;
  updatedAt: string | null;
  /** Pesos em percentagem (0-100) tal como o administrador os vê. */
  percent: {
    performance: Record<string, number>;
    potential: Record<string, number>;
  };
}

const PERFORMANCE_KEYS = ['formal', 'objectives', 'productivity', 'competencies'] as const;
const POTENTIAL_KEYS = [
  'learning',
  'adaptability',
  'leadership',
  'futureRoles',
  'competencyEvolution',
] as const;

@Injectable()
export class NineBoxConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  /** Configuração em vigor (a da BD marcada como activa, senão a de omissão). */
  async getActive(): Promise<ActiveNineBoxConfig> {
    const row = await this.prisma.nineBoxConfig.findFirst({
      where: { isActive: true },
      orderBy: { version: 'desc' },
    });
    if (!row) return toActive(0, DEFAULT_NINE_BOX_CONFIG, null, null);
    const config: NineBoxConfig = {
      performanceWeights: fractions(
        row.performanceWeights,
        PERFORMANCE_KEYS,
      ) as NineBoxConfig['performanceWeights'],
      potentialWeights: fractions(
        row.potentialWeights,
        POTENTIAL_KEYS,
      ) as NineBoxConfig['potentialWeights'],
      thresholds: { mid: row.thresholdMid, high: row.thresholdHigh },
    };
    return toActive(row.version, config, row.note, row.createdAt.toISOString());
  }

  async update(dto: UpdateNineBoxConfigDto, actorId: number): Promise<ActiveNineBoxConfig> {
    this.validate(dto);
    const before = await this.getActive();

    const created = await this.prisma.$transaction(async tx => {
      const last = await tx.nineBoxConfig.findFirst({ orderBy: { version: 'desc' } });
      await tx.nineBoxConfig.updateMany({ where: { isActive: true }, data: { isActive: false } });
      return tx.nineBoxConfig.create({
        data: {
          version: (last?.version ?? 0) + 1,
          performanceWeights: dto.performanceWeights as unknown as Prisma.InputJsonValue,
          potentialWeights: dto.potentialWeights as unknown as Prisma.InputJsonValue,
          thresholdMid: dto.thresholdMid,
          thresholdHigh: dto.thresholdHigh,
          note: dto.note ?? null,
          isActive: true,
          createdById: actorId,
        },
      });
    });

    await this.audit.log({
      action: 'NINE_BOX_CONFIG_UPDATED',
      entity: 'NineBoxConfig',
      entityId: created.id,
      userId: actorId,
      before: {
        version: before.version,
        percent: before.percent,
        thresholds: before.config.thresholds,
      },
      after: {
        version: created.version,
        performanceWeights: dto.performanceWeights,
        potentialWeights: dto.potentialWeights,
        thresholds: { mid: dto.thresholdMid, high: dto.thresholdHigh },
      },
      reason: dto.note,
    });
    // Pesos/limiares novos: reclassifica os ciclos activos com a versão nova.
    this.events.emit('nine-box.config.updated', {});
    return this.getActive();
  }

  private validate(dto: UpdateNineBoxConfigDto): void {
    for (const [name, weights, keys] of [
      ['Performance', dto.performanceWeights, PERFORMANCE_KEYS],
      ['Potencial', dto.potentialWeights, POTENTIAL_KEYS],
    ] as const) {
      const rec = weights as unknown as Record<string, number>;
      const sum = keys.reduce((s, k) => s + (rec[k] ?? 0), 0);
      if (Math.round(sum * 100) !== 10000)
        throw new BadRequestException(`Os pesos de ${name} têm de somar 100% (somam ${sum}%).`);
    }
    if (!(dto.thresholdMid > 0 && dto.thresholdMid < dto.thresholdHigh && dto.thresholdHigh <= 100))
      throw new BadRequestException(
        'Os limites têm de cumprir 0 < médio < alto ≤ 100 (ex.: médio 60, alto 80).',
      );
  }
}

function fractions(json: unknown, keys: readonly string[]): Record<string, number> {
  const src = (json ?? {}) as Record<string, number>;
  return Object.fromEntries(keys.map(k => [k, (Number(src[k]) || 0) / 100]));
}

function toActive(
  version: number,
  config: NineBoxConfig,
  note: string | null,
  updatedAt: string | null,
): ActiveNineBoxConfig {
  const pct = (w: Record<string, number>) =>
    Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round(v * 10000) / 100]));
  return {
    version,
    config,
    note,
    updatedAt,
    percent: {
      performance: pct(config.performanceWeights as unknown as Record<string, number>),
      potential: pct(config.potentialWeights as unknown as Record<string, number>),
    },
  };
}
