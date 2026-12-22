import { coerceSetting } from './settings/adm-config.service';
import { GLOBAL_SETTINGS_CATALOG } from './adm.constants';
import { rolloutBucket } from './releases/adm-releases.service';

describe('coerceSetting', () => {
  const def = (key: string) => GLOBAL_SETTINGS_CATALOG.find(d => d.key === key)!;

  it('valida números e intervalos', () => {
    expect(coerceSetting(def('auth.sessionMinutes'), '60')).toEqual({ value: 60 });
    expect(coerceSetting(def('auth.sessionMinutes'), 1).error).toMatch(/pelo menos 5/);
    expect(coerceSetting(def('auth.sessionMinutes'), 'abc').error).toMatch(/número/);
  });

  it('valida enumerados, booleanos e padrões de texto', () => {
    expect(coerceSetting(def('localization.defaultLocale'), 'fr')).toEqual({ value: 'fr' });
    expect(coerceSetting(def('localization.defaultLocale'), 'es').error).toBeDefined();
    expect(coerceSetting(def('ai.isisEnabled'), 'sim').error).toBeDefined();
    expect(coerceSetting(def('localization.defaultCurrency'), 'aoa').error).toBeDefined();
    expect(coerceSetting(def('localization.defaultCurrency'), 'AOA')).toEqual({ value: 'AOA' });
  });

  it('o catálogo não tem chaves repetidas nem segredos', () => {
    const keys = GLOBAL_SETTINGS_CATALOG.map(d => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.join(' ')).not.toMatch(/secret|password(?!MinLength)|token|apikey/i);
  });
});

describe('rolloutBucket', () => {
  it('é estável e fica entre 0 e 99', () => {
    const a = rolloutBucket('nova.ui', 'tenant-1');
    expect(rolloutBucket('nova.ui', 'tenant-1')).toBe(a);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(100);
  });
});
