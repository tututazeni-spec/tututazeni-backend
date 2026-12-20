import {
  canTransition,
  containsForbidden,
  dedupeKey,
  learningFactor,
  needsComment,
  parseRiskConfig,
  precisionOf,
  severityByRatio,
  thresholdFactor,
} from './risk-logic';

describe('risk-logic', () => {
  it('só permite as transições do fluxo', () => {
    expect(canTransition('NEW', 'IN_REVIEW')).toBe(true);
    expect(canTransition('NEW', 'CONFIRMED')).toBe(false);
    expect(canTransition('IN_REVIEW', 'FALSE_POSITIVE')).toBe(true);
    expect(canTransition('CONFIRMED', 'RESOLVED')).toBe(true);
    expect(canTransition('FALSE_POSITIVE', 'NEW')).toBe(false);
    expect(canTransition('RESOLVED', 'IN_REVIEW')).toBe(false);
  });

  it('decisões exigem comentário, abrir análise não', () => {
    expect(needsComment('IN_REVIEW')).toBe(false);
    expect(needsComment('CONFIRMED')).toBe(true);
    expect(needsComment('FALSE_POSITIVE')).toBe(true);
  });

  it('falsos positivos repetidos sobem o limiar, poucos dados não', () => {
    expect(learningFactor({ confirmed: 0, falsePositive: 2, resolved: 0 })).toBe(1);
    expect(learningFactor({ confirmed: 1, falsePositive: 3, resolved: 0 })).toBe(1.25);
    expect(learningFactor({ confirmed: 0, falsePositive: 5, resolved: 0 })).toBe(1.5);
    expect(learningFactor({ confirmed: 3, falsePositive: 1, resolved: 0 })).toBe(1);
  });

  it('configuração ignora lixo e mantém os limiares por omissão', () => {
    const c = parseRiskConfig({
      sensitivity: { DOC_EXPIRY: 'HIGH', OVERTIME_EXCESS: 'XXX', FOO: 'LOW' },
      thresholds: { docExpiryDays: 45, exitsSd: -1, lixo: 3 },
      disabled: ['DOC_EXPIRY', 'NOPE'],
    });
    expect(c.sensitivity).toEqual({ DOC_EXPIRY: 'HIGH' });
    expect(c.thresholds.docExpiryDays).toBe(45);
    expect(c.thresholds.exitsSd).toBe(2);
    expect(c.thresholds.lixo).toBeUndefined();
    expect(c.disabled).toEqual(['DOC_EXPIRY']);
    expect(parseRiskConfig(null).disabled).toEqual([]);
  });

  it('sensibilidade alta baixa o limiar; aprendizagem sobe-o', () => {
    const cfg = parseRiskConfig({ sensitivity: { DOC_EXPIRY: 'HIGH' } });
    expect(thresholdFactor('DOC_EXPIRY', cfg, 1)).toBeCloseTo(0.7);
    expect(thresholdFactor('DOC_EXPIRY', cfg, 1.5)).toBeCloseTo(1.05);
    expect(thresholdFactor('OVERTIME_EXCESS', cfg, 1)).toBe(1);
  });

  it('severidade cresce com o rácio sobre o limiar', () => {
    expect(severityByRatio(1.0)).toBe('LOW');
    expect(severityByRatio(1.3)).toBe('MEDIUM');
    expect(severityByRatio(2)).toBe('HIGH');
    expect(severityByRatio(3)).toBe('CRITICAL');
  });

  it('precisão conta confirmados e resolvidos sobre os decididos', () => {
    expect(precisionOf(0, 0, 0)).toBeNull();
    expect(precisionOf(2, 1, 1)).toBe(75);
  });

  it('chave de deduplicação é estável', () => {
    expect(dedupeKey('DOC_EXPIRY', 'tipo:Contrato')).toBe('DOC_EXPIRY:tipo:Contrato');
  });

  it('detecta conteúdo clínico/disciplinar a excluir', () => {
    expect(containsForbidden('Processo disciplinar em curso')).toBe(true);
    expect(containsForbidden('Contrato de trabalho')).toBe(false);
  });
});
