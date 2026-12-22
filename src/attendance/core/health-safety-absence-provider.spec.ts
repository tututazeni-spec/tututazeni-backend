// Baixas por acidente e exames ocupacionais contam como ausência justificada em Assiduidade, sempre
// com rótulo genérico e marcada como sensível (só RH e chefia direta veem o motivo).
import {
  HS_ABSENCE_CODE,
  HealthSafetyAbsenceProvider,
  hsDaysWithin,
} from './health-safety-absence-provider';

function build(exams: unknown[], people: unknown[]) {
  const read = {
    hsExamSchedule: { findMany: jest.fn().mockResolvedValue(exams) },
    hsIncidentPerson: { findMany: jest.fn().mockResolvedValue(people) },
  };
  return new HealthSafetyAbsenceProvider({ read } as never);
}

describe('hsDaysWithin', () => {
  it('intersecta o intervalo com a janela pedida', () => {
    expect(hsDaysWithin('2026-06-01', '2026-06-03', '2026-06-02', '2026-06-10')).toEqual([
      '2026-06-02',
      '2026-06-03',
    ]);
    expect(hsDaysWithin('2026-06-01', '2026-06-03', '2026-07-01', '2026-07-10')).toEqual([]);
  });
});

describe('HealthSafetyAbsenceProvider', () => {
  it('sem colaboradores não consulta nada', async () => {
    expect(await build([], []).absencesFor([], '2026-06-01', '2026-06-30')).toEqual([]);
  });

  it('exame vira meio dia justificado, sensível e com rótulo genérico', async () => {
    const out = await build(
      [{ userId: 5, scheduledAt: new Date('2026-06-10T09:00:00Z') }],
      [],
    ).absencesFor([5], '2026-06-01', '2026-06-30');
    expect(out).toEqual([
      expect.objectContaining({
        userId: 5,
        date: '2026-06-10',
        factor: 0.5,
        sensitive: true,
        code: HS_ABSENCE_CODE,
        label: 'Ausência justificada',
      }),
    ]);
    expect(JSON.stringify(out)).not.toMatch(/exame|acidente|baixa/i);
  });

  it('baixa por acidente cobre do dia da ocorrência até ao regresso', async () => {
    const out = await build(
      [],
      [
        {
          userId: 7,
          incident: {
            occurredAt: new Date('2026-06-08T10:00:00Z'),
            returnedAt: new Date('2026-06-10T08:00:00Z'),
            lostDays: 0,
            sickLeave: 'RETURNED',
          },
        },
      ],
    ).absencesFor([7], '2026-06-01', '2026-06-30');
    expect(out.map(a => a.date)).toEqual(['2026-06-08', '2026-06-09', '2026-06-10']);
    expect(out.every(a => a.factor === 1 && a.sensitive)).toBe(true);
  });

  it('sem regresso usa os dias de baixa; no mesmo dia, a baixa prevalece sobre o exame', async () => {
    const out = await build(
      [{ userId: 7, scheduledAt: new Date('2026-06-09T09:00:00Z') }],
      [
        {
          userId: 7,
          incident: {
            occurredAt: new Date('2026-06-08T10:00:00Z'),
            returnedAt: null,
            lostDays: 3,
            sickLeave: 'ON_LEAVE',
          },
        },
      ],
    ).absencesFor([7], '2026-06-01', '2026-06-30');
    expect(out.map(a => `${a.date}:${a.factor}`)).toEqual([
      '2026-06-08:1',
      '2026-06-09:1',
      '2026-06-10:1',
    ]);
  });
});
