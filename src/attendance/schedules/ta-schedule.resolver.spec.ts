import { AttAssignmentScope } from '@prisma/client';
import { ScheduleBook, AssignmentWithSchedule, ScheduleSubject } from './ta-schedule.resolver';
import { normalizeDays } from './schedules.service';

function schedule(id: string, expected: number): AssignmentWithSchedule['schedule'] {
  return {
    id,
    tenantId: 't',
    name: id,
    description: null,
    type: 'FIXED',
    validFrom: new Date('2027-01-01'),
    validTo: null,
    toleranceMinutes: null,
    roundingMinutes: null,
    breakDeductionMode: 'NONE',
    minDailyMinutes: null,
    minWeeklyMinutes: null,
    archived: false,
    createdById: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    days: [1, 2, 3, 4, 5].map(w => ({
      id: `${id}-${w}`,
      tenantId: 't',
      scheduleId: id,
      weekday: w,
      isWorkday: true,
      startTime: '08:00',
      endTime: '17:00',
      breakStart: null,
      breakEnd: null,
      breakMinutes: 60,
      breakPaid: false,
      expectedMinutes: expected,
      flexStartFrom: null,
      flexStartTo: null,
    })),
  };
}

function assignment(
  id: string,
  scope: AttAssignmentScope,
  scopeRefId: number | null,
  expected: number,
  start = '2027-01-01',
  end: string | null = null,
): AssignmentWithSchedule {
  return {
    id,
    tenantId: 't',
    scheduleId: `s-${id}`,
    scope,
    scopeRefId,
    scopeRefTxt: null,
    startDate: new Date(start),
    endDate: end ? new Date(end) : null,
    reason: null,
    createdById: null,
    createdAt: new Date('2027-01-01'),
    schedule: schedule(`s-${id}`, expected),
  };
}

const user: ScheduleSubject = { id: 7, departmentId: 3, managerId: 9, positionId: 4, unitId: null };

describe('ScheduleBook', () => {
  it('aplica a prioridade individual > equipa > cargo > departamento > empresa', () => {
    const book = new ScheduleBook([
      assignment('co', 'COMPANY', null, 480),
      assignment('dep', 'DEPARTMENT', 3, 450),
      assignment('pos', 'POSITION', 4, 420),
      assignment('team', 'TEAM', 9, 400),
    ]);
    expect(book.dayFor(user, '2027-01-04')?.scope).toBe('TEAM');
    const withUser = new ScheduleBook([
      assignment('dep', 'DEPARTMENT', 3, 450),
      assignment('usr', 'USER', 7, 300),
    ]);
    expect(withUser.dayFor(user, '2027-01-04')?.expectedMinutes).toBe(300);
  });

  it('respeita a vigência e o histórico (a atribuição fechada deixa de valer)', () => {
    const book = new ScheduleBook([
      assignment('old', 'DEPARTMENT', 3, 480, '2027-01-01', '2027-02-28'),
      assignment('new', 'DEPARTMENT', 3, 420, '2027-03-01'),
    ]);
    expect(book.dayFor(user, '2027-02-15')?.expectedMinutes).toBe(480);
    expect(book.dayFor(user, '2027-03-15')?.expectedMinutes).toBe(420);
  });

  it('devolve null sem atribuição e não-útil ao fim-de-semana', () => {
    const book = new ScheduleBook([assignment('co', 'COMPANY', null, 480)]);
    expect(book.dayFor(user, '2026-12-01')).toBeNull();
    expect(book.dayFor(user, '2027-01-03')?.isWorkday).toBe(false); // domingo
  });
});

describe('normalizeDays', () => {
  it('calcula minutos previstos descontando o intervalo não pago', () => {
    const [d] = normalizeDays(
      [{ weekday: 1, isWorkday: true, startTime: '08:00', endTime: '17:00', breakMinutes: 60 }],
      false,
    );
    expect(d.expectedMinutes).toBe(480);
  });

  it('suporta horários nocturnos e rejeita dias repetidos', () => {
    const [n] = normalizeDays(
      [{ weekday: 2, isWorkday: true, startTime: '22:00', endTime: '06:00', breakMinutes: 30 }],
      false,
    );
    expect(n.expectedMinutes).toBe(450);
    expect(() =>
      normalizeDays(
        [
          { weekday: 1, isWorkday: false },
          { weekday: 1, isWorkday: false },
        ],
        false,
      ),
    ).toThrow();
  });
});
