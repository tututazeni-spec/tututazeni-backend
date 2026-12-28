/**
 * Montante em dinheiro no formato da plataforma: "1 234 567,00" (espaço não
 * separável). O Intl não serve: em pt-PT não separa os milhares com 4 dígitos.
 */
export function formatAmount(value: number): string {
  const [int, frac] = value.toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')},${frac}`;
}
