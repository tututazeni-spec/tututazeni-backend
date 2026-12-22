// ============================================================
// INNOVA — MATRIZ 9 BOX — RECÁLCULO AUTOMÁTICO (prompt §9)
// Mantém o histórico de classificações em dia sem cálculos no frontend.
//
// Duas vias complementares:
//  1. Eventos (`@OnEvent`): quem aprova uma avaliação, conclui o potencial,
//     consolida objectivos/competências ou altera os pesos emite o evento e o
//     recálculo corre em segundo plano (rajadas agrupadas numa só execução).
//  2. Varrimento agendado: apanha por `updatedAt` o que nenhum evento anunciou
//     (escritas de outros módulos, importações). É a rede de segurança.
//
// A alteração do período não precisa de recálculo: a matriz é sempre calculada
// sobre os ciclos pedidos e só os snapshots gravados são histórico.
// ============================================================

import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { NineBoxMatrixService } from './nine-box-matrix.service';

/** Eventos que disparam o recálculo. Payload: `NineBoxRecalcPayload`. */
export const NINE_BOX_EVENTS = {
  REVIEW_APPROVED: 'performance.review.approved',
  POTENTIAL_COMPLETED: 'performance.potential.completed',
  GOAL_CONSOLIDATED: 'performance.goal.consolidated',
  COMPETENCY_UPDATED: 'performance.competency.updated',
  CAREER_REVIEW_APPROVED: 'career.review.approved',
  CONFIG_UPDATED: 'nine-box.config.updated',
} as const;

export interface NineBoxRecalcPayload {
  /** Sem `cycleId` recalcula todos os ciclos activos. */
  cycleId?: number;
}

/** Espera antes de executar, para agrupar uma rajada de eventos num só cálculo. */
const DEBOUNCE_MS = 5_000;
/** O varrimento olha este tempo para trás no arranque (ninguém fica sem recálculo após um reinício). */
const BOOT_LOOKBACK_MS = 60 * 60 * 1000;

@Injectable()
export class NineBoxRecalcService {
  private readonly logger = new Logger(NineBoxRecalcService.name);
  private readonly pendingCycles = new Set<number>();
  private pendingAllActive = false;
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;
  private lastSweep = new Date(Date.now() - BOOT_LOOKBACK_MS);

  constructor(
    private readonly prisma: PrismaService,
    private readonly matrix: NineBoxMatrixService,
    private readonly audit: AuditService,
  ) {}

  @OnEvent(NINE_BOX_EVENTS.REVIEW_APPROVED)
  @OnEvent(NINE_BOX_EVENTS.POTENTIAL_COMPLETED)
  @OnEvent(NINE_BOX_EVENTS.GOAL_CONSOLIDATED)
  @OnEvent(NINE_BOX_EVENTS.COMPETENCY_UPDATED)
  @OnEvent(NINE_BOX_EVENTS.CAREER_REVIEW_APPROVED)
  @OnEvent(NINE_BOX_EVENTS.CONFIG_UPDATED)
  onTrigger(payload?: NineBoxRecalcPayload): void {
    this.schedule(payload?.cycleId ? [payload.cycleId] : null);
  }

  /** Agenda o recálculo; `null` = todos os ciclos activos. */
  schedule(cycleIds: number[] | null): void {
    if (cycleIds === null) this.pendingAllActive = true;
    else cycleIds.forEach(id => this.pendingCycles.add(id));
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush('EVENT');
    }, DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** Rede de segurança: detecta alterações por `updatedAt` desde o último varrimento. */
  @Cron('*/15 * * * *')
  async sweep(): Promise<void> {
    const since = this.lastSweep;
    const now = new Date();
    try {
      const [reviews, goals, okrs] = await Promise.all([
        this.prisma.performanceReview.findMany({
          where: {
            type: 'MANAGER',
            status: { in: ['PUBLISHED', 'FINALIZED'] },
            updatedAt: { gt: since },
          },
          select: { cycleId: true },
          distinct: ['cycleId'],
        }),
        this.prisma.performanceGoal.findMany({
          where: { updatedAt: { gt: since } },
          select: { cycleId: true },
          distinct: ['cycleId'],
        }),
        // OKRs não pertencem a um ciclo de avaliação: qualquer alteração revê os activos.
        this.prisma.objective.count({ where: { updatedAt: { gt: since }, deletedAt: null } }),
      ]);
      this.lastSweep = now;
      reviews.forEach(r => this.pendingCycles.add(r.cycleId));
      goals.forEach(g => this.pendingCycles.add(g.cycleId));
      if (okrs > 0) this.pendingAllActive = true;
      if (this.pendingCycles.size || this.pendingAllActive) await this.flush('SWEEP');
    } catch (e: unknown) {
      // Não avança `lastSweep`: o próximo varrimento repete a janela.
      this.logger.error({
        err: { message: e instanceof Error ? e.message : 'erro desconhecido' },
        msg: 'Varrimento da matriz 9 box falhou',
      });
    }
  }

  private async flush(source: 'EVENT' | 'SWEEP'): Promise<void> {
    if (this.flushing) {
      // Execução em curso: volta a tentar quando acabar (os pendentes ficam guardados).
      this.schedule([]);
      return;
    }
    this.flushing = true;
    const all = this.pendingAllActive;
    const ids = [...this.pendingCycles];
    this.pendingAllActive = false;
    this.pendingCycles.clear();
    try {
      const cycleIds = all ? await this.activeCycleIds(ids) : ids;
      if (!cycleIds.length) return;
      const result = await this.matrix.snapshotCycles(cycleIds);
      if (result.saved > 0) {
        await this.audit
          .log({
            userId: 0, // SYSTEM
            action: 'NINE_BOX_AUTO_RECALCULATED',
            entity: 'NineBox',
            actorType: 'SYSTEM',
            source: 'JOB',
            metadata: { trigger: source, cycleIds, ...result },
          })
          .catch((): void => undefined);
      }
    } catch (e: unknown) {
      // Reentrega: sem isto uma falha transitória perdia o recálculo até ao próximo evento.
      ids.forEach(id => this.pendingCycles.add(id));
      this.pendingAllActive ||= all;
      this.logger.error({
        err: { message: e instanceof Error ? e.message : 'erro desconhecido' },
        msg: 'Recálculo automático da matriz 9 box falhou',
      });
    } finally {
      this.flushing = false;
    }
  }

  private async activeCycleIds(extra: number[]): Promise<number[]> {
    const active = await this.prisma.performanceCycle.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true },
    });
    return [...new Set([...extra, ...active.map(c => c.id)])];
  }
}
