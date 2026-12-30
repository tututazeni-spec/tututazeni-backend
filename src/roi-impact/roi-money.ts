import { formatAmount } from '../common/utils/money-format.util';

/** Montante em kwanzas, no formato dos cartões: 12800.5 → «12 800,50 Kz». */
export function formatKz(value: number): string {
  return `${formatAmount(value)}\u00a0Kz`;
}
