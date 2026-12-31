import {
  formatMoney,
  platformCurrency,
  setDisplayConversion,
  setPlatformCurrency,
} from './money-format.util';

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

describe('conversão de apresentação', () => {
  afterEach(() => {
    setPlatformCurrency(null);
    setDisplayConversion(null);
  });

  const usd = { base: 'AOA', currency: 'USD', rate: 0.001, rateDate: '2026-12-30' };

  it('converte só os valores na moeda da plataforma', () => {
    setDisplayConversion(usd);
    expect(formatMoney(500000)).toBe('500,00\u00a0USD');
    expect(formatMoney(10, 'EUR')).toBe('10,00\u00a0EUR');
  });

  it('deixa de converter se a moeda da plataforma mudar', () => {
    setDisplayConversion(usd);
    setPlatformCurrency('EUR');
    expect(formatMoney(10)).toBe('10,00\u00a0EUR');
  });
});
