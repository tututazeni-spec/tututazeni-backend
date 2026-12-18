// src/attendance/core/absence-provider.ts
// Interface `AbsenceProvider` (spec 1.4): o módulo de Presenças LÊ as férias, licenças e faltas
// validadas do módulo Leave (LeaveRequest / AbsenceRecord) — nunca as duplica. Se o módulo Leave
// deixar de existir, basta fornecer outra implementação sob o mesmo token.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { Ymd, dateToYmd, eachDay } from './ta-time.util';

export const ABSENCE_PROVIDER = Symbol('ABSENCE_PROVIDER');

export interface ProvidedAbsence {
  userId: number;
  date: Ymd;
  kind: 'LEAVE' | 'VALIDATED_ABSENCE';
  /** Código do tipo (licença) ou categoria da ocorrência. */
  code: string;
  label: string;
  /** 1 = dia completo; 0.5 = meio dia. */
  factor: number;
  paid: boolean;
  /** Dados sensíveis (ex.: baixa médica): o motivo só pode ser visto por RH e pela chefia directa. */
  sensitive: boolean;
}

export interface AbsenceProvider {
  absencesFor(userIds: number[], from: Ymd, to: Ymd): Promise<ProvidedAbsence[]>;
}

@Injectable()
export class LeaveAbsenceProvider implements AbsenceProvider {
  constructor(private readonly prisma: PrismaService) {}

  async absencesFor(userIds: number[], from: Ymd, to: Ymd): Promise<ProvidedAbsence[]> {
    if (userIds.length === 0) return [];
    const fromD = new Date(`${from}T00:00:00.000Z`);
    const toD = new Date(`${to}T23:59:59.999Z`);
    const [leaves, absences, types] = await Promise.all([
      this.prisma.read.leaveRequest.findMany({
        where: {
          userId: { in: userIds },
          status: 'APPROVED',
          startDate: { lte: toD },
          endDate: { gte: fromD },
        },
        select: {
          userId: true,
          leaveTypeCode: true,
          startDate: true,
          endDate: true,
          durationMode: true,
        },
      }),
      this.prisma.read.absenceRecord.findMany({
        where: {
          userId: { in: userIds },
          justificationStatus: 'VALIDATED',
          date: { gte: fromD, lte: toD },
        },
        select: {
          userId: true,
          date: true,
          occurrenceType: true,
          customCategory: true,
          durationDays: true,
        },
      }),
      this.prisma.read.leaveTypeConfig.findMany({
        select: { code: true, name: true, isPaid: true, isSensitive: true },
      }),
    ]);
    const typeBy = new Map(types.map(t => [t.code, t]));
    const out: ProvidedAbsence[] = [];

    for (const l of leaves) {
      const t = typeBy.get(l.leaveTypeCode);
      const days = eachDay(
        dateToYmd(l.startDate) < from ? from : dateToYmd(l.startDate),
        dateToYmd(l.endDate) > to ? to : dateToYmd(l.endDate),
      );
      for (const date of days) {
        out.push({
          userId: l.userId,
          date,
          kind: 'LEAVE',
          code: l.leaveTypeCode,
          label: t?.name ?? l.leaveTypeCode,
          factor: l.durationMode === 'HALF_AM' || l.durationMode === 'HALF_PM' ? 0.5 : 1,
          paid: t?.isPaid ?? true,
          sensitive: t?.isSensitive ?? false,
        });
      }
    }
    for (const a of absences) {
      out.push({
        userId: a.userId,
        date: dateToYmd(a.date),
        kind: 'VALIDATED_ABSENCE',
        code: a.customCategory ?? String(a.occurrenceType),
        label: a.customCategory ?? String(a.occurrenceType),
        factor: a.durationDays < 1 ? 0.5 : 1,
        paid: true,
        sensitive: false,
      });
    }
    return out;
  }
}
