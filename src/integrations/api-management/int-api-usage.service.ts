// src/integrations/api-management/int-api-usage.service.ts
// Registo de uso da API pública por chave (§19.1 «métricas de uso»). Escrita best-effort: nunca
// atrasa nem falha o pedido da integração (§1.10). Só método, rota (sem query string), estado,
// duração e IP — nenhum corpo, cabeçalho ou dado pessoal (§10).
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { IntContextService } from '../int-context.service';

const RETENTION_DAYS = 90;

@Injectable()
export class IntApiUsageService {
  private readonly logger = new Logger(IntApiUsageService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
  ) {}

  record(entry: {
    apiKeyId: number | null;
    method: string;
    route: string;
    statusCode: number;
    durationMs: number;
    ip?: string | null;
  }): void {
    void this.ctx
      .tenantId()
      .then(tenantId =>
        this.prisma.intApiUsageLog.create({
          data: {
            tenantId,
            apiKeyId: entry.apiKeyId,
            method: entry.method.slice(0, 10),
            route: entry.route.split('?')[0].slice(0, 200),
            statusCode: entry.statusCode,
            durationMs: Math.max(0, Math.round(entry.durationMs)),
            ip: entry.ip?.slice(0, 64) ?? null,
          },
        }),
      )
      .catch((e: unknown) =>
        this.logger.warn(`Uso da API não registado: ${e instanceof Error ? e.message : 'erro'}`),
      );
  }

  async stats(days = 7) {
    const tenantId = await this.ctx.tenantId();
    const since = new Date(Date.now() - days * 24 * 3600 * 1000);
    const [perDay, topRoutes, perKey, totals] = await Promise.all([
      this.prisma.$queryRaw<{ day: Date; calls: bigint; errors: bigint }[]>(Prisma.sql`
        SELECT date_trunc('day', "createdAt") AS day,
               COUNT(*)::bigint AS calls,
               COUNT(*) FILTER (WHERE "statusCode" >= 400)::bigint AS errors
        FROM int_api_usage_logs
        WHERE "tenantId" = ${tenantId} AND "createdAt" >= ${since}
        GROUP BY 1 ORDER BY 1`),
      this.prisma.intApiUsageLog.groupBy({
        by: ['method', 'route'],
        where: { tenantId, createdAt: { gte: since } },
        _count: { _all: true },
        _avg: { durationMs: true },
        orderBy: { _count: { route: 'desc' } },
        take: 10,
      }),
      this.prisma.intApiUsageLog.groupBy({
        by: ['apiKeyId'],
        where: { tenantId, createdAt: { gte: since } },
        _count: { _all: true },
        orderBy: { _count: { apiKeyId: 'desc' } },
        take: 10,
      }),
      this.prisma.intApiUsageLog.aggregate({
        where: { tenantId, createdAt: { gte: since } },
        _count: { _all: true },
        _avg: { durationMs: true },
      }),
    ]);
    const keyIds = perKey.map(k => k.apiKeyId).filter((k): k is number => k !== null);
    const keys = keyIds.length
      ? await this.prisma.apiKey.findMany({
          where: { id: { in: keyIds } },
          select: { id: true, name: true, keyPreview: true },
        })
      : [];
    const errorsTotal = await this.prisma.intApiUsageLog.count({
      where: { tenantId, createdAt: { gte: since }, statusCode: { gte: 400 } },
    });
    return {
      days,
      totalCalls: totals._count._all,
      avgDurationMs: Math.round(totals._avg.durationMs ?? 0),
      errorCalls: errorsTotal,
      perDay: perDay.map(r => ({
        day: r.day.toISOString().slice(0, 10),
        calls: Number(r.calls),
        errors: Number(r.errors),
      })),
      topRoutes: topRoutes.map(r => ({
        method: r.method,
        route: r.route,
        calls: r._count._all,
        avgDurationMs: Math.round(r._avg.durationMs ?? 0),
      })),
      perKey: perKey.map(k => ({
        apiKeyId: k.apiKeyId,
        name: keys.find(x => x.id === k.apiKeyId)?.name ?? null,
        preview: keys.find(x => x.id === k.apiKeyId)?.keyPreview ?? null,
        calls: k._count._all,
      })),
    };
  }

  async callsToday(): Promise<number> {
    const tenantId = await this.ctx.tenantId();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.prisma.intApiUsageLog.count({ where: { tenantId, createdAt: { gte: start } } });
  }

  /** Retenção limitada dos registos de uso (§19.12 / 17.9). */
  @Cron('15 3 * * *')
  async purge(): Promise<number> {
    try {
      const r = await this.prisma.intApiUsageLog.deleteMany({
        where: { createdAt: { lt: new Date(Date.now() - RETENTION_DAYS * 24 * 3600 * 1000) } },
      });
      return r.count;
    } catch (e) {
      this.logger.warn(`Limpeza de uso da API falhou: ${e instanceof Error ? e.message : 'erro'}`);
      return 0;
    }
  }
}
