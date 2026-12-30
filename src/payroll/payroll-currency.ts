import { BadRequestException } from '@nestjs/common';
import { platformCurrency } from '../common/utils/money-format.util';

/** As tabelas de IRT e INSS são da lei angolana: só servem para valores em AOA. */
export function assertPayrollCurrency(): void {
  const currency = platformCurrency();
  if (currency !== 'AOA') {
    throw new BadRequestException(
      `O processamento salarial usa as tabelas de IRT e INSS em AOA. A moeda da plataforma é ${currency}.`,
    );
  }
}
