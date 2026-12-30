// Taxas de câmbio: a IA propõe, o administrador confirma (ou escreve à mão).
import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { writeChainedAuditLog } from '../../common/helpers/audit-chain';
import { swallow } from '../../common/logging/swallow';
import { platformCurrency } from '../../common/utils/money-format.util';
import { PlatformCurrencyService } from '../platform-currency.service';
import { ConfirmRateDto } from './exchange-rates.dto';
import { GeminiFxClient } from './gemini-fx.client';

@Injectable()
export class ExchangeRatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ai: GeminiFxClient,
    private readonly currency: PlatformCurrencyService,
  ) {}

  list() {
    return this.prisma.exchangeRate.findMany({ orderBy: { createdAt: 'desc' }, take: 20 });
  }

  /** Proposta da IA; não grava nada. `deviationPct` compara com a última confirmada. */
  async suggest(quote: string) {
    const base = this.baseFor(quote);
    const suggestion = await this.ai.suggest(base, quote);
    const last = await this.prisma.exchangeRate.findFirst({
      where: { baseCurrency: base, quoteCurrency: quote },
      orderBy: { createdAt: 'desc' },
    });
    const deviationPct = last
      ? Math.round(((suggestion.rate - last.rate) / last.rate) * 1000) / 10
      : null;
    return { base, quote, ...suggestion, deviationPct };
  }

  async confirm(dto: ConfirmRateDto, actorId: number) {
    const base = this.baseFor(dto.quote);
    const [, row] = await this.prisma.$transaction([
      this.prisma.exchangeRate.updateMany({ where: { active: true }, data: { active: false } }),
      this.prisma.exchangeRate.create({
        data: {
          baseCurrency: base,
          quoteCurrency: dto.quote,
          rate: dto.rate,
          source: dto.source,
          sources: dto.sources as unknown as Prisma.InputJsonValue | undefined,
          rateDate: new Date(dto.rateDate),
          confirmedById: actorId,
        },
      }),
    ]);
    await this.audit(actorId, 'EXCHANGE_RATE_CONFIRM', {
      base,
      quote: dto.quote,
      rate: dto.rate,
      source: dto.source,
    });
    await this.currency.refresh();
    return row;
  }

  async disable(actorId: number) {
    await this.prisma.exchangeRate.updateMany({ where: { active: true }, data: { active: false } });
    await this.audit(actorId, 'EXCHANGE_CONVERSION_DISABLE', {});
    await this.currency.refresh();
    return { disabled: true };
  }

  private baseFor(quote: string): string {
    const base = platformCurrency();
    if (quote === base) {
      throw new BadRequestException('Escolha uma moeda diferente da moeda da plataforma.');
    }
    return base;
  }

  private async audit(userId: number, action: string, metadata: Record<string, unknown>) {
    await writeChainedAuditLog(this.prisma, {
      userId,
      action,
      entity: 'Settings',
      severity: 'MEDIUM',
      metadata: JSON.stringify(metadata),
    }).catch(swallow('exchange-rates', 'falha ao gravar registo de auditoria', undefined, 'error'));
  }
}
