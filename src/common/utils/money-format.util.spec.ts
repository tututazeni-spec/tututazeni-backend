import { formatAmount } from './money-format.util';

const plain = (s: string) => s.replace(/\u00a0/g, ' ');

describe('formatAmount', () => {
  it.each([
    [0, '0,00'],
    [950.5, '950,50'],
    [1234, '1 234,00'],
    [1234567.891, '1 234 567,89'],
    [-45200, '-45 200,00'],
  ])('%s → %s', (value, expected) => {
    expect(plain(formatAmount(value))).toBe(expected);
  });
});
