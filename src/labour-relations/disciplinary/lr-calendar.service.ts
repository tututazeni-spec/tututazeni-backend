// src/labour-relations/disciplinary/lr-calendar.service.ts
// Prazos em dias úteis têm de respeitar os feriados. Não existe um cadastro novo: reutiliza-se o de
// Assiduidade (`AttHoliday`, gerido em Assiduidade › Definições › Feriados, com recorrentes).
// Só entram feriados ativos de âmbito nacional (`location` nulo): o colaborador não tem local de
// trabalho modelado no processo. Se faltar algum feriado, a prorrogação justificada cobre.
import { Injectable } from '@nestjs/common';
import { LrDeadlineMode } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, expandHolidays } from './lr-disciplinary.rules';

const DAY_MS = 86_400_000;

@Injectable()
export class LrCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  /** Dias de feriado (AAAA-MM-DD) entre `from` e `to`, ambos incluídos. */
  async holidays(tenantId: string, from: Date, to: Date): Promise<Set<string>> {
    const rows = await this.prisma.read.attHoliday.findMany({
      where: {
        tenantId,
        active: true,
        location: null,
        OR: [{ date: { gte: from, lte: to } }, { recurring: true }],
      },
      select: { date: true, recurring: true },
    });
    return expandHolidays(rows, from, to);
  }

  /** `addDays` que consulta o cadastro de feriados quando o prazo é em dias úteis. */
  async addDays(tenantId: string, from: Date, days: number, mode: LrDeadlineMode): Promise<Date> {
    if (mode === LrDeadlineMode.CALENDAR_DAYS || days === 0) return addDays(from, days, mode);
    // Janela larga: fins de semana (×1,5) + margem para feriados seguidos.
    const to = new Date(from.getTime() + (Math.ceil(days * 1.5) + 40) * DAY_MS);
    return addDays(from, days, mode, await this.holidays(tenantId, from, to));
  }
}
