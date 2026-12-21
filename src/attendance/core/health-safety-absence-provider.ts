// src/attendance/core/health-safety-absence-provider.ts
// Módulo 10 (Saúde e Segurança) → Assiduidade, sem duplicar dados: este provider só LÊ
//  - exames ocupacionais agendados/realizados (ausência justificada de meio dia), e
//  - baixas por acidente de trabalho (do dia da ocorrência até ao regresso, ou durante os dias de baixa).
// Confidencialidade: o rótulo é genérico (nunca o tipo de exame nem «acidente») e a ausência é marcada
// `sensitive`, por isso o calendário só mostra o motivo a RH e à chefia direta.
import { Injectable } from '@nestjs/common';
import { HsExamStatus, HsSickLeaveStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AbsenceProvider, ProvidedAbsence } from './absence-provider';
import { Ymd, dateToYmd, eachDay } from './ta-time.util';

export const HS_ABSENCE_CODE = 'HS_JUSTIFIED';
const LABEL = 'Ausência justificada';
const DAY = 86_400_000;

/** Intersecta [start, end] com [from, to] (AAAA-MM-DD) e devolve os dias ou []. (puro; testável) */
export function hsDaysWithin(start: Ymd, end: Ymd, from: Ymd, to: Ymd): Ymd[] {
  const lo = start > from ? start : from;
  const hi = end < to ? end : to;
  return lo <= hi ? eachDay(lo, hi) : [];
}

@Injectable()
export class HealthSafetyAbsenceProvider implements AbsenceProvider {
  constructor(private readonly prisma: PrismaService) {}

  async absencesFor(userIds: number[], from: Ymd, to: Ymd): Promise<ProvidedAbsence[]> {
    if (userIds.length === 0) return [];
    const fromD = new Date(`${from}T00:00:00.000Z`);
    const toD = new Date(`${to}T23:59:59.999Z`);
    const [exams, people] = await Promise.all([
      this.prisma.read.hsExamSchedule.findMany({
        where: {
          userId: { in: userIds },
          status: { in: [HsExamStatus.SCHEDULED, HsExamStatus.DONE] },
          scheduledAt: { gte: fromD, lte: toD },
        },
        select: { userId: true, scheduledAt: true },
      }),
      this.prisma.read.hsIncidentPerson.findMany({
        where: {
          role: 'INJURED',
          userId: { in: userIds },
          incident: { sickLeave: { not: HsSickLeaveStatus.NONE }, occurredAt: { lte: toD } },
        },
        select: {
          userId: true,
          incident: {
            select: { occurredAt: true, returnedAt: true, lostDays: true, sickLeave: true },
          },
        },
      }),
    ]);

    const out: ProvidedAbsence[] = [];
    const seen = new Set<string>();
    const push = (userId: number, date: Ymd, factor: number) => {
      const key = `${userId}:${date}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({
        userId,
        date,
        kind: 'VALIDATED_ABSENCE',
        code: HS_ABSENCE_CODE,
        label: LABEL,
        factor,
        paid: true,
        sensitive: true,
      });
    };

    for (const p of people) {
      if (p.userId === null) continue;
      const start = dateToYmd(p.incident.occurredAt);
      // Fim: regresso registado; senão os dias de baixa; senão segue até ao fim da janela.
      const end = p.incident.returnedAt
        ? dateToYmd(p.incident.returnedAt)
        : p.incident.lostDays > 0
          ? dateToYmd(new Date(p.incident.occurredAt.getTime() + (p.incident.lostDays - 1) * DAY))
          : to;
      for (const date of hsDaysWithin(start, end, from, to)) push(p.userId, date, 1);
    }
    // Exame no dia: meio dia, só se o colaborador não estiver já de baixa nesse dia.
    for (const e of exams) push(e.userId, dateToYmd(e.scheduledAt), 0.5);
    return out;
  }
}
