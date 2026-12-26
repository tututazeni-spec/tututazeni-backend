// Relatórios agregados que não existiam em nenhum módulo: Relações Laborais,
// Atendimento (suporte), Regulamentares (obrigações do módulo de Conformidade)
// e Retenção por coorte. Só contagens — nunca nomes nem conteúdo de processos.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { resolveDefaultTenantId } from '../../common/helpers/tenant.helper';
import { Cell, TabularBody, cell, section } from './tabular';

/** Grupos com menos ocorrências que isto são suprimidos (anonimato). */
export const MIN_GROUP = 5;
const DAY_MS = 86_400_000;

export function suppress(n: number): Cell {
  return n > 0 && n < MIN_GROUP ? `< ${MIN_GROUP}` : n;
}

function countBy<T>(items: T[], key: (i: T) => string): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

const pct = (n: number, d: number): number | null => (d ? Math.round((n / d) * 1000) / 10 : null);

/** Acrescenta `months` meses sem transbordar (31 Jan + 1 mês = 28/29 Fev). */
export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d;
}

export interface CohortMember {
  hireDate: Date;
  exitDate: Date | null;
}

/** Retenção por trimestre de admissão aos 6/12/24 meses (só marcos já decorridos). */
export function retentionCohorts(members: CohortMember[], now = new Date()) {
  const cohorts = new Map<string, CohortMember[]>();
  for (const m of members) {
    const key = `${m.hireDate.getUTCFullYear()}-T${Math.floor(m.hireDate.getUTCMonth() / 3) + 1}`;
    cohorts.set(key, [...(cohorts.get(key) ?? []), m]);
  }
  return [...cohorts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cohort, list]) => {
      const at = (months: number): number | null => {
        const due = list.filter(m => addMonths(m.hireDate, months) <= now);
        const kept = due.filter(m => !m.exitDate || m.exitDate > addMonths(m.hireDate, months));
        return due.length >= MIN_GROUP ? pct(kept.length, due.length) : null;
      };
      return { cohort, hired: suppress(list.length), m6: at(6), m12: at(12), m24: at(24) };
    });
}

@Injectable()
export class AggregateReportsService {
  constructor(private readonly prisma: PrismaService) {}

  private grouped(title: string, entries: Array<[string, number]>) {
    return section(
      title,
      entries.map(([key, count]) => ({ key: cell(key), count: suppress(count) })),
    );
  }

  private tables(...tables: Array<ReturnType<typeof section>>) {
    return tables.filter((t): t is NonNullable<typeof t> => t !== null);
  }

  async labourRelations(from: Date, to: Date, departmentId?: number): Promise<TabularBody> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const dept = departmentId ? { departmentId } : {};
    const [occurrences, cases, departments] = await Promise.all([
      this.prisma.read.lrOccurrence.findMany({
        where: { tenantId, ...dept, occurredAt: { gte: from, lte: to }, status: { not: 'VOIDED' } },
        select: { status: true, severity: true, departmentId: true },
      }),
      this.prisma.read.lrDisciplinaryCase.findMany({
        where: { tenantId, ...dept, createdAt: { gte: from, lte: to }, status: { not: 'VOIDED' } },
        select: { status: true, severity: true },
      }),
      this.prisma.read.department.findMany({ select: { id: true, name: true } }),
    ]);
    const names = new Map(departments.map(d => [d.id, d.name]));
    return {
      summary: [
        { label: 'Ocorrências no período', value: suppress(occurrences.length) },
        { label: 'Processos disciplinares abertos no período', value: suppress(cases.length) },
      ],
      sections: this.tables(
        this.grouped(
          'Ocorrências por estado',
          countBy(occurrences, o => o.status),
        ),
        this.grouped(
          'Ocorrências por gravidade',
          countBy(occurrences, o => o.severity),
        ),
        this.grouped(
          'Ocorrências por departamento',
          countBy(occurrences, o => names.get(o.departmentId ?? -1) ?? 'Sem departamento'),
        ),
        this.grouped(
          'Processos por estado',
          countBy(cases, c => c.status),
        ),
        this.grouped(
          'Processos por gravidade',
          countBy(cases, c => c.severity),
        ),
      ),
      notes: [`Só contagens agregadas; grupos com menos de ${MIN_GROUP} são ocultados.`],
    };
  }

  async serviceDesk(from: Date, to: Date): Promise<TabularBody> {
    const tickets = await this.prisma.read.supportTicket.findMany({
      where: { createdAt: { gte: from, lte: to } },
      select: {
        category: true,
        priority: true,
        status: true,
        createdAt: true,
        firstResponseDueAt: true,
        firstRespondedAt: true,
        resolvedAt: true,
      },
    });
    const now = new Date();
    // SLA só conta pedidos já respondidos ou cujo prazo já passou.
    const due = tickets.filter(t => t.firstRespondedAt || t.firstResponseDueAt < now);
    const onTime = due.filter(
      t => t.firstRespondedAt && t.firstRespondedAt <= t.firstResponseDueAt,
    );
    const resolved = tickets.filter(t => t.resolvedAt);
    const avgHours = resolved.length
      ? Math.round(
          (resolved.reduce((a, t) => a + (t.resolvedAt!.getTime() - t.createdAt.getTime()), 0) /
            resolved.length /
            3_600_000) *
            10,
        ) / 10
      : null;
    return {
      summary: [
        { label: 'Pedidos no período', value: tickets.length },
        { label: 'Resolvidos', value: resolved.length },
        { label: 'Primeira resposta dentro do SLA (%)', value: pct(onTime.length, due.length) },
        { label: 'Tempo médio de resolução (horas)', value: avgHours },
      ],
      sections: this.tables(
        section(
          'Por categoria',
          countBy(tickets, t => t.category).map(([k, count]) => ({ key: cell(k), count })),
        ),
        section(
          'Por prioridade',
          countBy(tickets, t => t.priority).map(([k, count]) => ({ key: cell(k), count })),
        ),
        section(
          'Por estado',
          countBy(tickets, t => t.status).map(([k, count]) => ({ key: cell(k), count })),
        ),
      ),
      notes: ['A satisfação não é recolhida nos pedidos de suporte, por isso não é reportada.'],
    };
  }

  async regulatory(from: Date, to: Date): Promise<TabularBody> {
    const tenantId = await resolveDefaultTenantId(this.prisma);
    const obligations = await this.prisma.read.complianceObligation.findMany({
      where: { tenantId, OR: [{ dueDate: { gte: from, lte: to } }, { dueDate: null }] },
      orderBy: { dueDate: 'asc' },
      include: { _count: { select: { evidences: true } } },
    });
    const now = Date.now();
    const rows = obligations.map(o => {
      const late = o.status !== 'FULFILLED' && !!o.dueDate && o.dueDate.getTime() < now;
      return {
        title: o.title,
        category: cell(o.category),
        jurisdiction: o.jurisdiction,
        frequency: cell(o.frequency),
        dueDate: cell(o.dueDate),
        status: cell(late ? 'OVERDUE' : o.status),
        fulfilledAt: cell(o.fulfilledAt),
        evidences: o._count.evidences,
      };
    });
    const overdue = obligations.filter(
      o => o.status !== 'FULFILLED' && o.dueDate && o.dueDate.getTime() < now,
    ).length;
    const fulfilled = obligations.filter(o => o.status === 'FULFILLED');
    return {
      summary: [
        { label: 'Obrigações no período', value: obligations.length },
        { label: 'Cumpridas', value: fulfilled.length },
        {
          label: 'Cumpridas no prazo',
          value: fulfilled.filter(
            o =>
              o.fulfilledAt &&
              (!o.dueDate || o.fulfilledAt.getTime() < o.dueDate.getTime() + DAY_MS),
          ).length,
        },
        { label: 'Em atraso', value: overdue },
        {
          label: 'A vencer em 30 dias',
          value: obligations.filter(
            o =>
              o.status !== 'FULFILLED' &&
              o.dueDate &&
              o.dueDate.getTime() >= now &&
              o.dueDate.getTime() < now + 30 * DAY_MS,
          ).length,
        },
      ],
      sections: this.tables(section('Calendário de obrigações', rows)),
      notes: [
        'As obrigações e os comprovativos gerem-se em Conformidade › Obrigações. A submissão às entidades é feita fora da plataforma.',
      ],
    };
  }

  async retention(from: Date, to: Date, departmentId?: number): Promise<TabularBody> {
    const users = await this.prisma.read.user.findMany({
      where: { hireDate: { gte: from, lte: to }, ...(departmentId ? { departmentId } : {}) },
      select: { hireDate: true, exitDate: true },
    });
    const members = users.filter((u): u is CohortMember => u.hireDate !== null);
    const still = members.filter(m => !m.exitDate).length;
    return {
      summary: [
        { label: 'Admitidos no período', value: members.length },
        { label: 'Ainda na organização', value: still },
        { label: 'Retenção atual (%)', value: pct(still, members.length) },
      ],
      sections: this.tables(
        section('Retenção por trimestre de admissão', retentionCohorts(members)),
      ),
      notes: [
        `Percentagens só para coortes com pelo menos ${MIN_GROUP} pessoas que já completaram o marco.`,
      ],
    };
  }
}
