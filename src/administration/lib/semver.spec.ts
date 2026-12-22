import { compareSemver, isSemver, parseSemver } from './semver';

describe('semver', () => {
  it('valida e compara versões', () => {
    expect(isSemver('1.4.0')).toBe(true);
    expect(isSemver('1.4')).toBe(false);
    expect(parseSemver('2.0.1')).toEqual([2, 0, 1]);
    expect(compareSemver('1.10.0', '1.9.9')).toBe(1);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
    expect(compareSemver('0.9.9', '1.0.0')).toBe(-1);
  });
});
