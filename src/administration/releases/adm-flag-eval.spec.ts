import { evaluateFlag, rolloutBucket } from './adm-releases.service';

describe('evaluateFlag', () => {
  const row = (tenantId: string, enabled: boolean, rollout: number | null = null) => ({
    tenantId,
    enabled,
    rollout,
  });

  it('desligada se não existir ou estiver desligada', () => {
    expect(evaluateFlag([], 'k', 't1')).toBe(false);
    expect(evaluateFlag([row('', false)], 'k', 't1')).toBe(false);
  });

  it('a regra da empresa ganha à global (nos dois sentidos)', () => {
    expect(evaluateFlag([row('', true), row('t1', false)], 'k', 't1')).toBe(false);
    expect(evaluateFlag([row('', false), row('t1', true)], 'k', 't1')).toBe(true);
    expect(evaluateFlag([row('', true)], 'k', 't2')).toBe(true);
  });

  it('lançamento gradual: estável por empresa e respeita 0 % / 100 %', () => {
    expect(evaluateFlag([row('', true, 100)], 'k', 't1')).toBe(true);
    expect(evaluateFlag([row('', true, 0)], 'k', 't1')).toBe(false);
    const bucket = rolloutBucket('k', 't1');
    expect(evaluateFlag([row('', true, bucket + 1)], 'k', 't1')).toBe(true);
    expect(evaluateFlag([row('', true, bucket)], 'k', 't1')).toBe(false);
    expect(evaluateFlag([row('', true, 50)], 'k', 't1')).toBe(
      evaluateFlag([row('', true, 50)], 'k', 't1'),
    );
  });
});
