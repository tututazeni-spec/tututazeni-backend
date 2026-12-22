// src/ai-hr/core/ai-quota.service.ts
// Quotas e consumo (1.3.9): limite diário por utilizador e mensal de tokens por tenant.
import { Injectable } from '@nestjs/common';
import { AiFeature } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AiSettingsService } from './ai-settings.service';

export type QuotaVerdict =
  { ok: true } | { ok: false; scope: 'USER_DAILY' | 'TENANT_MONTHLY'; message: string };

/** Type guard: sem strictNullChecks o TS não estreita uniões por `ok: boolean`. */
export function quotaDenied(v: QuotaVerdict): v is Extract<QuotaVerdict, { ok: false }> {
  return v.ok === false;
}

export function dayKey(d: Date = new Date()): string {
  return d.toISOString().slice(0, 10);
}

@Injectable()
export class AiQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: AiSettingsService,
  ) {}

  async check(tenantId: string, userId: number): Promise<QuotaVerdict> {
    const s = await this.settings.get(tenantId);
    const today = dayKey();
    const month = today.slice(0, 7);

    const [daily, monthly] = await Promise.all([
      this.prisma.aiQuotaUsage.aggregate({
        where: { tenantId, userId, day: today },
        _sum: { requests: true },
      }),
      this.prisma.aiQuotaUsage.aggregate({
        where: { tenantId, day: { startsWith: month } },
        _sum: { tokens: true },
      }),
    ]);
    if ((daily._sum.requests ?? 0) >= s.userDailyRequests) {
      return {
        ok: false,
        scope: 'USER_DAILY',
        message: 'Atingiu o limite diário de pedidos de IA. Tente de novo amanhã.',
      };
    }
    if ((monthly._sum.tokens ?? 0) >= s.monthlyTokenQuota) {
      return {
        ok: false,
        scope: 'TENANT_MONTHLY',
        message: 'A quota mensal de IA da empresa foi atingida. Contacte o administrador.',
      };
    }
    return { ok: true };
  }

  async record(
    tenantId: string,
    userId: number,
    feature: AiFeature,
    tokens: number,
  ): Promise<void> {
    const day = dayKey();
    await this.prisma.aiQuotaUsage.upsert({
      where: { tenantId_day_userId_feature: { tenantId, day, userId, feature } },
      update: { requests: { increment: 1 }, tokens: { increment: tokens } },
      create: { tenantId, day, userId, feature, requests: 1, tokens },
    });
  }

  /** Painel de consumo do mês (yyyy-mm), por funcionalidade e total. */
  async usage(tenantId: string, month: string = dayKey().slice(0, 7)) {
    const s = await this.settings.get(tenantId);
    const rows = await this.prisma.aiQuotaUsage.groupBy({
      by: ['feature'],
      where: { tenantId, day: { startsWith: month } },
      _sum: { requests: true, tokens: true },
    });
    const byFeature = rows.map(r => ({
      feature: r.feature,
      requests: r._sum.requests ?? 0,
      tokens: r._sum.tokens ?? 0,
    }));
    const tokens = byFeature.reduce((a, r) => a + r.tokens, 0);
    return {
      month,
      byFeature,
      totalRequests: byFeature.reduce((a, r) => a + r.requests, 0),
      totalTokens: tokens,
      monthlyTokenQuota: s.monthlyTokenQuota,
      percentUsed: s.monthlyTokenQuota > 0 ? Math.round((tokens / s.monthlyTokenQuota) * 100) : 100,
    };
  }
}
