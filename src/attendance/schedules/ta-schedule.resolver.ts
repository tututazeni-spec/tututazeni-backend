// src/attendance/schedules/ta-schedule.resolver.ts
// Resolução do horário efectivo de um colaborador num dia (puro, sem BD): a base de todos os
// cálculos de assiduidade. Prioridade: individual > equipa > cargo > local > departamento > empresa.
import {
  AttAssignmentScope,
  AttSchedule,
  AttScheduleAssignment,
  AttScheduleDay,
  AttScheduleType,
} from '@prisma/client';
import { Ymd, crossesMidnight, dateToYmd, weekdayOf } from '../core/ta-time.util';

export type ScheduleWithDays = AttSchedule & { days: AttScheduleDay[] };
export type AssignmentWithSchedule = AttScheduleAssignment & { schedule: ScheduleWithDays };

/** Campos do colaborador necessários para resolver o âmbito de uma atribuição. */
export interface ScheduleSubject {
  id: number;
  departmentId: number | null;
  managerId: number | null;
  positionId: number | null;
  unitId: number | null;
}

/** Maior número = maior prioridade. */
export const SCOPE_PRIORITY: Readonly<Record<AttAssignmentScope, number>> = {
  USER: 6,
  TEAM: 5,
  POSITION: 4,
  LOCATION: 3,
  DEPARTMENT: 2,
  COMPANY: 1,
};

export interface ResolvedScheduleDay {
  scheduleId: string;
  scheduleName: string;
  type: AttScheduleType;
  assignmentId: string;
  scope: AttAssignmentScope;
  weekday: number;
  isWorkday: boolean;
  startTime: string | null;
  endTime: string | null;
  crossesMidnight: boolean;
  breakMinutes: number;
  breakPaid: boolean;
  expectedMinutes: number;
  toleranceMinutes: number | null;
  roundingMinutes: number | null;
  breakDeductionMode: string;
  minDailyMinutes: number | null;
  minWeeklyMinutes: number | null;
  flexStartFrom: string | null;
  flexStartTo: string | null;
}

export function assignmentCovers(a: AttScheduleAssignment, ymd: Ymd): boolean {
  if (dateToYmd(a.startDate) > ymd) return false;
  return !a.endDate || dateToYmd(a.endDate) >= ymd;
}

function scheduleValidOn(s: AttSchedule, ymd: Ymd): boolean {
  if (s.archived) return false;
  if (dateToYmd(s.validFrom) > ymd) return false;
  return !s.validTo || dateToYmd(s.validTo) >= ymd;
}

function matchesSubject(a: AttScheduleAssignment, u: ScheduleSubject): boolean {
  switch (a.scope) {
    case 'COMPANY':
      return true;
    case 'USER':
      return a.scopeRefId === u.id;
    case 'DEPARTMENT':
      return a.scopeRefId !== null && a.scopeRefId === u.departmentId;
    case 'TEAM':
      return a.scopeRefId !== null && a.scopeRefId === u.managerId;
    case 'POSITION':
      return a.scopeRefId !== null && a.scopeRefId === u.positionId;
    case 'LOCATION':
      return a.scopeRefId !== null && a.scopeRefId === u.unitId;
    default:
      return false;
  }
}

export class ScheduleBook {
  constructor(private readonly assignments: AssignmentWithSchedule[]) {}

  /** Atribuição vencedora para o colaborador no dia (a de maior prioridade; empate → a mais recente). */
  winner(user: ScheduleSubject, ymd: Ymd): AssignmentWithSchedule | null {
    let best: AssignmentWithSchedule | null = null;
    for (const a of this.assignments) {
      if (
        !assignmentCovers(a, ymd) ||
        !scheduleValidOn(a.schedule, ymd) ||
        !matchesSubject(a, user)
      )
        continue;
      if (
        !best ||
        SCOPE_PRIORITY[a.scope] > SCOPE_PRIORITY[best.scope] ||
        (a.scope === best.scope &&
          (a.startDate > best.startDate ||
            (a.startDate.getTime() === best.startDate.getTime() && a.createdAt > best.createdAt)))
      ) {
        best = a;
      }
    }
    return best;
  }

  /** Dia de horário efectivo (null = sem horário atribuído). */
  dayFor(user: ScheduleSubject, ymd: Ymd): ResolvedScheduleDay | null {
    const a = this.winner(user, ymd);
    if (!a) return null;
    const weekday = weekdayOf(ymd);
    const d = a.schedule.days.find(x => x.weekday === weekday);
    const s = a.schedule;
    const isWorkday = d?.isWorkday ?? false;
    return {
      scheduleId: s.id,
      scheduleName: s.name,
      type: s.type,
      assignmentId: a.id,
      scope: a.scope,
      weekday,
      isWorkday,
      startTime: d?.startTime ?? null,
      endTime: d?.endTime ?? null,
      crossesMidnight: !!d?.startTime && !!d?.endTime && crossesMidnight(d.startTime, d.endTime),
      breakMinutes: d?.breakMinutes ?? 0,
      breakPaid: d?.breakPaid ?? false,
      expectedMinutes: isWorkday ? (d?.expectedMinutes ?? 0) : 0,
      toleranceMinutes: s.toleranceMinutes,
      roundingMinutes: s.roundingMinutes,
      breakDeductionMode: s.breakDeductionMode,
      minDailyMinutes: s.minDailyMinutes,
      minWeeklyMinutes: s.minWeeklyMinutes,
      flexStartFrom: d?.flexStartFrom ?? null,
      flexStartTo: d?.flexStartTo ?? null,
    };
  }
}

/** Minutos previstos de um dia: duração do período menos o intervalo não pago. */
export function expectedMinutesOf(span: number, breakMinutes: number, breakPaid: boolean): number {
  return Math.max(0, span - (breakPaid ? 0 : breakMinutes));
}
