// src/attendance/core/suspension-absence-provider.ts
// Suspensões decididas no módulo 11 (Relações Laborais) passam a contar como ausência validada em
// Assiduidade, sem duplicar dados: este provider só LÊ `lr_disciplinary_suspensions` (suspensão
// preventiva aprovada) e as propostas ATTENDANCE confirmadas por uma pessoa, com vigência.
// Confidencialidade: o rótulo é genérico (nunca «disciplinar»/«suspensão») e a ausência é marcada
// `sensitive`, por isso o calendário só mostra o motivo a RH e à chefia direta.
// Composição: `CompositeAbsenceProvider` soma esta fonte à de Licenças sob o mesmo token.
import { Injectable, Optional } from '@nestjs/common';
import { LrProposalStatus, LrProposalTarget } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AbsenceProvider, LeaveAbsenceProvider, ProvidedAbsence } from './absence-provider';
import { HealthSafetyAbsenceProvider } from './health-safety-absence-provider';
import { Ymd, dateToYmd, eachDay } from './ta-time.util';

export const SUSPENSION_CODE = 'SUSPENSION';
const LABEL = 'Ausência registada pela empresa';

/** Intersecta [start, end] com [from, to] (AAAA-MM-DD) e devolve os dias ou []. */
export function daysWithin(start: Ymd, end: Ymd, from: Ymd, to: Ymd): Ymd[] {
  const lo = start > from ? start : from;
  const hi = end < to ? end : to;
  return lo <= hi ? eachDay(lo, hi) : [];
}

@Injectable()
export class DisciplinarySuspensionAbsenceProvider implements AbsenceProvider {
  constructor(private readonly prisma: PrismaService) {}

  async absencesFor(userIds: number[], from: Ymd, to: Ymd): Promise<ProvidedAbsence[]> {
    if (userIds.length === 0) return [];
    const fromD = new Date(`${from}T00:00:00.000Z`);
    const toD = new Date(`${to}T23:59:59.999Z`);
    const [suspensions, proposals] = await Promise.all([
      this.prisma.read.lrDisciplinarySuspension.findMany({
        where: {
          status: LrProposalStatus.CONFIRMED,
          startDate: { lte: toD },
          case: { employeeId: { in: userIds }, status: { not: 'VOIDED' } },
        },
        select: {
          startDate: true,
          endDate: true,
          endedAt: true,
          case: { select: { employeeId: true, archivedAt: true } },
        },
      }),
      this.prisma.read.lrDisciplinaryProposal.findMany({
        where: {
          target: LrProposalTarget.ATTENDANCE,
          status: LrProposalStatus.CONFIRMED,
          effectiveFrom: { lte: toD },
          effectiveTo: { gte: fromD },
          // Processo anulado ou sanção revertida em recurso: deixa de ser ausência.
          case: {
            employeeId: { in: userIds },
            status: { not: 'VOIDED' },
            appeal: { isNot: { status: 'REVERSED' } },
          },
        },
        select: { effectiveFrom: true, effectiveTo: true, case: { select: { employeeId: true } } },
      }),
    ]);

    const seen = new Set<string>();
    const out: ProvidedAbsence[] = [];
    const push = (userId: number, days: Ymd[]) => {
      for (const date of days) {
        const key = `${userId}:${date}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          userId,
          date,
          kind: 'VALIDATED_ABSENCE',
          code: SUSPENSION_CODE,
          label: LABEL,
          factor: 1,
          paid: false,
          sensitive: true,
        });
      }
    };

    for (const s of suspensions) {
      // Fim efetivo: o primeiro de terminada/prevista/arquivamento do processo; sem nenhum, segue até ao fim da janela.
      const ends = [s.endedAt, s.endDate, s.case.archivedAt].filter((d): d is Date => !!d);
      const end = ends.length ? dateToYmd(new Date(Math.min(...ends.map(d => d.getTime())))) : to;
      push(s.case.employeeId, daysWithin(dateToYmd(s.startDate), end, from, to));
    }
    for (const p of proposals) {
      if (!p.effectiveFrom || !p.effectiveTo) continue;
      push(
        p.case.employeeId,
        daysWithin(dateToYmd(p.effectiveFrom), dateToYmd(p.effectiveTo), from, to),
      );
    }
    return out;
  }
}

/** Soma as ausências de Licenças e as suspensões; é o que fica registado sob ABSENCE_PROVIDER. */
@Injectable()
export class CompositeAbsenceProvider implements AbsenceProvider {
  constructor(
    private readonly leave: LeaveAbsenceProvider,
    private readonly suspensions: DisciplinarySuspensionAbsenceProvider,
    // Módulo 10 (baixas e exames): opcional para não obrigar os testes antigos a fornecê-lo.
    @Optional() private readonly health?: HealthSafetyAbsenceProvider,
  ) {}

  async absencesFor(userIds: number[], from: Ymd, to: Ymd): Promise<ProvidedAbsence[]> {
    const [leave, suspensions, health] = await Promise.all([
      this.leave.absencesFor(userIds, from, to),
      this.suspensions.absencesFor(userIds, from, to),
      this.health ? this.health.absencesFor(userIds, from, to) : Promise.resolve([]),
    ]);
    return [...leave, ...suspensions, ...health];
  }
}
