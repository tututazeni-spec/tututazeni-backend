import { AdmConfigService, coerceSetting } from './settings/adm-config.service';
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

describe('AdmConfigService.getHere', () => {
  const build = (tenant: () => Promise<string>, row: unknown) => {
    const prisma = {
      admModuleSetting: { findUnique: jest.fn().mockResolvedValue(row) },
    };
    const ctx = { tenantId: tenant };
    return new AdmConfigService(prisma as never, ctx as never);
  };

  it('devolve o valor da empresa de trabalho', async () => {
    const svc = build(async () => 't1', { value: 80 });
    await expect(svc.getHere('COURSE', 'minPassScore', 70)).resolves.toBe(80);
  });

  it('sem valor gravado usa o defeito do catálogo (comportamento antigo)', async () => {
    const svc = build(async () => 't1', null);
    await expect(svc.getHere('COURSE', 'minPassScore', 1)).resolves.toBe(70);
  });

  it('nunca lança: se a empresa não resolver devolve o fallback', async () => {
    const svc = build(async () => {
      throw new Error('sem empresa');
    }, null);
    await expect(svc.getHere('COURSE', 'minPassScore', 70)).resolves.toBe(70);
  });
});
