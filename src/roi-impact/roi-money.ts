import { formatMoney } from '../common/utils/money-format.util';

/** Montante na moeda da plataforma: 12800.5 → «12 800,50 AOA». */
export function formatKz(value: number): string {
  return formatMoney(value);
}
