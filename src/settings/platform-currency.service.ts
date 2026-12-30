// Mantém a moeda da plataforma em memória. Relê de minuto a minuto, para
// apanhar mudanças feitas por outra instância ou pela Administração.
import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { swallow } from '../common/logging/swallow';
import { runAsSystem } from '../common/rls/rls-context';
import { resolveDefaultTenantId } from '../common/helpers/tenant.helper';
import { setPlatformCurrency } from '../common/utils/money-format.util';

const REFRESH_MS = 60_000;

@Injectable()
export class PlatformCurrencyService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    try {
      const id = await resolveDefaultTenantId(this.prisma);
      const tenant = await runAsSystem(() =>
        this.prisma.tenantConfig.findUnique({ where: { id }, select: { defaultCurrency: true } }),
      );
      setPlatformCurrency(tenant?.defaultCurrency);
    } catch (e) {
      swallow('platform-currency', 'falha ao ler a moeda da plataforma', undefined)(e);
    }
  }
}
