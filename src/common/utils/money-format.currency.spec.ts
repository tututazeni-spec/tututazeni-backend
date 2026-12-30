import { formatMoney, platformCurrency, setPlatformCurrency } from './money-format.util';

describe('moeda da plataforma', () => {
  afterEach(() => setPlatformCurrency(null));

  it('formatMoney usa a moeda escolhida, salvo se vier outra', () => {
    setPlatformCurrency('usd');
    expect(formatMoney(1500)).toBe('1\u00a0500,00\u00a0USD');
    expect(formatMoney(1, 'EUR')).toBe('1,00\u00a0EUR');
  });

  it('código desconhecido ou vazio fica AOA', () => {
    setPlatformCurrency('USD');
    setPlatformCurrency('KZ');
    expect(platformCurrency()).toBe('AOA');
    setPlatformCurrency(undefined);
    expect(platformCurrency()).toBe('AOA');
  });
});
