// Regras puras do módulo 10 (Saúde, Segurança e Bem-estar): nível de risco, validade de aptidão,
// obrigatoriedade de EPI/formação, fluxos de estado, semáforo e taxas. Sem base de dados.
import { HsRiskLevel } from '@prisma/client';
import { RISK_ORDER, riskLevel, riskScore, thresholds } from './hs-risk-level';
import { recordStatus } from './occupational-health/hs-occupational.service';
import { addMonths, csvCell } from './medical-exams/hs-exams.service';
import { ppeApplies } from './ppe/hs-ppe.service';
import { requirementApplies, trainingStatus } from './safety-training/hs-training.service';
import { ACTION_TRANSITIONS } from './incidents/hs-actions.service';
import { LIGHT_KINDS, canAdvance } from './incidents/hs-incidents.service';
import { POLICY_TRANSITIONS, policyApplies } from './safety-policies/hs-policies.service';
import { indexOf, normalizeScore } from './wellbeing/hs-wellbeing.service';
import { ratePerHours, semaphore } from './safety-indicators/hs-indicators.service';
import { alertBucket } from './hs-reminders.service';

const DAY = 86_400_000;
const scale5 = { size: 5, mediumFrom: null, highFrom: null, criticalFrom: null };

describe('nível de risco', () => {
  it('multiplica probabilidade por severidade', () => {
    expect(riskScore(3, 4)).toBe(12);
  });

  it('deriva limiares proporcionais à escala quando não estão configurados', () => {
    expect(thresholds(scale5)).toEqual({ medium: 5, high: 10, critical: 16 });
    expect(thresholds({ size: 3, mediumFrom: null, highFrom: null, criticalFrom: null })).toEqual({
      medium: 2,
      high: 4,
      critical: 6,
    });
  });

  it('classifica nos 4 níveis', () => {
    expect(riskLevel(1, scale5)).toBe(HsRiskLevel.LOW);
    expect(riskLevel(5, scale5)).toBe(HsRiskLevel.MEDIUM);
    expect(riskLevel(10, scale5)).toBe(HsRiskLevel.HIGH);
    expect(riskLevel(25, scale5)).toBe(HsRiskLevel.CRITICAL);
  });

  it('os limiares configurados prevalecem sobre os derivados', () => {
    const custom = { size: 5, mediumFrom: 3, highFrom: 6, criticalFrom: 9 };
    expect(riskLevel(3, custom)).toBe(HsRiskLevel.MEDIUM);
    expect(riskLevel(6, custom)).toBe(HsRiskLevel.HIGH);
    expect(riskLevel(9, custom)).toBe(HsRiskLevel.CRITICAL);
  });

  it('ordena os níveis do mais baixo para o mais alto', () => {
    expect(RISK_ORDER.CRITICAL).toBeGreaterThan(RISK_ORDER.HIGH);
    expect(RISK_ORDER.LOW).toBe(0);
  });
});

describe('estado da aptidão', () => {
  const now = new Date('2026-06-01T00:00:00Z');
  const rec = (fitness: 'FIT' | null, days: number | null) => ({
    fitness,
    validUntil: days === null ? null : new Date(now.getTime() + days * DAY),
    nextDueAt: days === null ? null : new Date(now.getTime() + days * DAY),
  });

  it('sem registo ou sem aptidão → NONE', () => {
    expect(recordStatus(null, now, 30)).toBe('NONE');
    expect(recordStatus(rec(null, 100), now, 30)).toBe('NONE');
  });

  it('vencida → OVERDUE; a vencer dentro do alerta → EXPIRING; senão OK', () => {
    expect(recordStatus(rec('FIT', -1), now, 30)).toBe('OVERDUE');
    expect(recordStatus(rec('FIT', 10), now, 30)).toBe('EXPIRING');
    expect(recordStatus(rec('FIT', 90), now, 30)).toBe('OK');
  });

  it('sem validade definida considera-se em dia', () => {
    expect(recordStatus(rec('FIT', null), now, 30)).toBe('OK');
  });
});

describe('datas e CSV', () => {
  it('addMonths soma meses sem alterar o original', () => {
    const d = new Date('2026-01-31T00:00:00Z');
    const r = addMonths(d, 12);
    expect(r.getUTCFullYear()).toBe(2027);
    expect(d.getUTCFullYear()).toBe(2026);
  });

  it('csvCell escapa aspas e neutraliza fórmulas', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell('=SOMA(A1)')).toBe(`"'=SOMA(A1)"`);
    expect(csvCell('+1')).toBe(`"'+1"`);
    expect(csvCell(null)).toBe('""');
  });
});

describe('obrigatoriedade de EPI', () => {
  const ppe = { positionIds: [10], riskCategories: ['CHEMICAL' as const] };

  it('aplica-se por cargo', () => {
    expect(ppeApplies(ppe, 10, new Set())).toBe(true);
  });

  it('aplica-se por categoria de risco do cargo', () => {
    expect(ppeApplies(ppe, 99, new Set(['CHEMICAL' as const]))).toBe(true);
  });

  it('não se aplica sem cargo nem risco coincidentes', () => {
    expect(ppeApplies(ppe, 99, new Set(['FIRE' as const]))).toBe(false);
    expect(ppeApplies(ppe, null, new Set())).toBe(false);
  });
});

describe('formação em segurança', () => {
  const now = new Date('2026-06-01T00:00:00Z');

  it('estados: nunca, em dia, a vencer, vencida', () => {
    expect(trainingStatus(null, null, now, 30)).toBe('NEVER');
    expect(trainingStatus(now, null, now, 30)).toBe('VALID');
    expect(trainingStatus(now, new Date(now.getTime() + 10 * DAY), now, 30)).toBe('EXPIRING');
    expect(trainingStatus(now, new Date(now.getTime() - DAY), now, 30)).toBe('EXPIRED');
    expect(trainingStatus(now, new Date(now.getTime() + 200 * DAY), now, 30)).toBe('VALID');
  });

  it('requisito sem âmbito aplica-se a todos; com âmbito só a quem coincide', () => {
    const all = { positionIds: [], departmentIds: [], riskCategories: [] };
    expect(requirementApplies(all, { positionId: null, departmentId: null }, new Set())).toBe(true);
    const scoped = { positionIds: [1], departmentIds: [7], riskCategories: ['FIRE' as const] };
    expect(requirementApplies(scoped, { positionId: 1, departmentId: null }, new Set())).toBe(true);
    expect(requirementApplies(scoped, { positionId: null, departmentId: 7 }, new Set())).toBe(true);
    expect(
      requirementApplies(scoped, { positionId: 2, departmentId: 8 }, new Set(['FIRE' as const])),
    ).toBe(true);
    expect(requirementApplies(scoped, { positionId: 2, departmentId: 8 }, new Set())).toBe(false);
  });
});

describe('fluxo de acidentes', () => {
  it('avança um passo de cada vez e permite recuar um', () => {
    expect(canAdvance('REPORTED', 'UNDER_ANALYSIS')).toBe(true);
    expect(canAdvance('UNDER_ANALYSIS', 'REPORTED')).toBe(true);
    expect(canAdvance('REPORTED', 'INVESTIGATING')).toBe(false);
  });

  it('permite encerrar de qualquer estado e só reabrir para «Ações em curso»', () => {
    expect(canAdvance('REPORTED', 'CLOSED')).toBe(true);
    expect(canAdvance('CLOSED', 'ACTIONS_IN_PROGRESS')).toBe(true);
    expect(canAdvance('CLOSED', 'REPORTED')).toBe(false);
    expect(canAdvance('CLOSED', 'CLOSED')).toBe(false);
  });

  it('quase-acidentes e perigos dispensam investigação formal', () => {
    expect(LIGHT_KINDS).toEqual(expect.arrayContaining(['NEAR_MISS', 'HAZARD']));
    expect(LIGHT_KINDS).not.toContain('LOST_TIME_ACCIDENT');
  });

  it('ações: VERIFIED e CANCELLED são finais; DONE só vai para VERIFIED ou reabre', () => {
    expect(ACTION_TRANSITIONS.VERIFIED).toEqual([]);
    expect(ACTION_TRANSITIONS.CANCELLED).toEqual([]);
    expect(ACTION_TRANSITIONS.DONE).toEqual(['VERIFIED', 'IN_PROGRESS']);
    expect(ACTION_TRANSITIONS.OPEN).not.toContain('VERIFIED');
  });
});

describe('políticas', () => {
  it('âmbito vazio = toda a empresa', () => {
    expect(
      policyApplies({ departmentIds: [], positionIds: [] }, { departmentId: 1, positionId: 1 }),
    ).toBe(true);
  });

  it('com âmbito só aplica a departamento ou cargo coincidentes', () => {
    const p = { departmentIds: [3], positionIds: [9] };
    expect(policyApplies(p, { departmentId: 3, positionId: null })).toBe(true);
    expect(policyApplies(p, { departmentId: null, positionId: 9 })).toBe(true);
    expect(policyApplies(p, { departmentId: 4, positionId: 8 })).toBe(false);
  });

  it('o ciclo de vida não salta etapas', () => {
    expect(POLICY_TRANSITIONS.DRAFT).not.toContain('PUBLISHED');
    expect(POLICY_TRANSITIONS.IN_REVIEW).toContain('PUBLISHED');
    expect(POLICY_TRANSITIONS.ARCHIVED).toEqual(['DRAFT']);
  });
});

describe('bem-estar', () => {
  it('normaliza uma resposta para 0..100', () => {
    expect(normalizeScore(1, 5)).toBe(0);
    expect(normalizeScore(5, 5)).toBe(100);
    expect(normalizeScore(3, 5)).toBe(50);
    expect(normalizeScore(2, 1)).toBe(0);
  });

  it('índice é a média arredondada ou null sem respostas', () => {
    expect(indexOf([])).toBeNull();
    expect(indexOf([0, 100])).toBe(50);
    expect(indexOf([33, 34])).toBe(34);
  });
});

describe('indicadores', () => {
  it('semáforo: taxas (menor é melhor) e conformidades (maior é melhor)', () => {
    expect(semaphore(2, 3, false)).toBe('GREEN');
    expect(semaphore(3.5, 3, false)).toBe('AMBER');
    expect(semaphore(5, 3, false)).toBe('RED');
    expect(semaphore(95, 90, true)).toBe('GREEN');
    expect(semaphore(85, 90, true)).toBe('AMBER');
    expect(semaphore(50, 90, true)).toBe('RED');
  });

  it('sem valor ou sem meta não há semáforo', () => {
    expect(semaphore(null, 3, false)).toBe('NONE');
    expect(semaphore(3, undefined, false)).toBe('NONE');
  });

  it('taxa por base de horas; sem horas → null', () => {
    expect(ratePerHours(2, 1_000_000, 1_000_000)).toBe(2);
    expect(ratePerHours(5, 2000, 1000)).toBe(2.5);
    expect(ratePerHours(1, 0, 1000)).toBeNull();
  });
});

describe('alertas de validade', () => {
  it('escolhe o menor escalão que cobre o tempo restante', () => {
    expect(alertBucket(5 * DAY, [30, 15, 7])).toBe('d7');
    expect(alertBucket(10 * DAY, [30, 15, 7])).toBe('d15');
    expect(alertBucket(25 * DAY, [30, 15, 7])).toBe('d30');
  });

  it('fora do horizonte não alerta e vencido é «overdue»', () => {
    expect(alertBucket(60 * DAY, [30, 15, 7])).toBeNull();
    expect(alertBucket(-1, [30, 15, 7])).toBe('overdue');
  });
});
