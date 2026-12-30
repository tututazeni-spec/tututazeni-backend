/**
 * Montante em dinheiro no formato da plataforma: "1 234 567,00" (espaço não
 * separável). O Intl não serve: em pt-PT não separa os milhares com 4 dígitos.
 */
export function formatAmount(value: number): string {
  const [int, frac] = value.toFixed(2).split('.');
  return `${int.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')},${frac}`;
}

// Moeda da plataforma (Definições › Visão Geral). Carregada pelo
// PlatformCurrencyService; até lá, e para códigos desconhecidos, vale o AOA.
let currentCurrency = 'AOA';

export function setPlatformCurrency(code?: string | null): void {
  const next = code?.trim().toUpperCase();
  currentCurrency = (PLATFORM_CURRENCIES as readonly string[]).includes(next ?? '')
    ? (next as string)
    : 'AOA';
}

export function platformCurrency(): string {
  return currentCurrency;
}

/** Montante com sigla: «1 500,00 AOA» (moeda da plataforma, se não vier outra). */
export function formatMoney(value: number, currency = currentCurrency): string {
  return `${formatAmount(value)}\u00a0${currency}`;
}
import { PLATFORM_CURRENCIES } from '../../settings/currencies';
