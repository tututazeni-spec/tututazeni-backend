// src/integrations/bi/int-bi.service.ts
// 19.10 Integração BI — datasets de leitura, agregados (minimização de dados, §19.10): nunca há
// uma linha por pessoa. Todas as consultas são da empresa por omissão; cada acesso fica no
// Audit Trail. A mesma lógica serve a aba (JSON/CSV) e a API pública (/public-api/bi/:dataset).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { toCsv } from '../../administration/lib/csv';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { BiQueryDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { IntContextService } from '../int-context.service';

export interface BiDataset {
  code: string;
  name: string;
  description: string;
  fields: { key: string; label: string; type: 'text' | 'number' | 'percent' | 'month' }[];
  /** Tem filtro por mês (from/to AAAA-MM). */
  monthly: boolean;
  /** Dados financeiros: só perfis de gestão (ADMIN/RH/DIRECTOR). */
  sensitive: boolean;
}

export const BI_DATASETS: readonly BiDataset[] = [
  {
    code: 'headcount',
    name: 'Efetivo por departamento',
    description: 'Colaboradores ativos por departamento.',
    fields: [
      { key: 'department', label: 'Departamento', type: 'text' },
      { key: 'employees', label: 'Colaboradores', type: 'number' },
    ],
    monthly: false,
    sensitive: false,
  },
  {
    code: 'training_completion',
    name: 'Conclusão de formação',
    description: 'Inscrições e conclusões por curso.',
    fields: [
      { key: 'course', label: 'Curso', type: 'text' },
      { key: 'enrollments', label: 'Inscrições', type: 'number' },
      { key: 'completed', label: 'Concluídas', type: 'number' },
      { key: 'completionRate', label: 'Taxa de conclusão (%)', type: 'percent' },
    ],
    monthly: false,
    sensitive: false,
  },
  {
    code: 'attendance_monthly',
    name: 'Assiduidade mensal',
    description: 'Registos de assiduidade por mês e estado.',
    fields: [
      { key: 'month', label: 'Mês', type: 'month' },
      { key: 'status', label: 'Estado', type: 'text' },
      { key: 'records', label: 'Registos', type: 'number' },
    ],
    monthly: true,
    sensitive: false,
  },
  {
    code: 'payroll_cost_monthly',
    name: 'Custo salarial mensal',
    description: 'Totais de cada folha por período (sem dados individuais).',
    fields: [
      { key: 'period', label: 'Período', type: 'month' },
      { key: 'employees', label: 'Colaboradores', type: 'number' },
      { key: 'gross', label: 'Bruto', type: 'number' },
      { key: 'net', label: 'Líquido', type: 'number' },
      { key: 'employerCost', label: 'Custo da empresa', type: 'number' },
    ],
    monthly: true,
    sensitive: true,
  },
];

export type BiRow = Record<string, string | number>;

@Injectable()
export class IntBiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
  ) {}

  catalog(canSeeSensitive: boolean) {
    return BI_DATASETS.filter(d => canSeeSensitive || !d.sensitive);
  }

  dataset(code: string, canSeeSensitive: boolean): BiDataset {
    const d = BI_DATASETS.find(x => x.code === code);
    if (!d) throw new NotFoundException('Dataset não encontrado.');
    if (d.sensitive && !canSeeSensitive) throw new NotFoundException('Dataset não encontrado.');
    return d;
  }

  private monthRange(q: BiQueryDto) {
    if (q.from && q.to && q.from > q.to)
      throw new BadRequestException('O mês inicial é posterior ao final.');
    return q;
  }

  async rows(code: string, q: BiQueryDto): Promise<BiRow[]> {
    this.monthRange(q);
    switch (code) {
      case 'headcount': {
        const groups = await this.prisma.user.groupBy({
          by: ['departmentId'],
          where: { active: true },
          _count: { _all: true },
        });
        const depts = await this.prisma.department.findMany({
          where: {
            id: { in: groups.map(g => g.departmentId).filter((x): x is number => x !== null) },
          },
          select: { id: true, name: true },
        });
        const names = new Map(depts.map(d => [d.id, d.name]));
        return groups
          .map(g => ({
            department: g.departmentId
              ? (names.get(g.departmentId) ?? 'Sem nome')
              : 'Sem departamento',
            employees: g._count._all,
          }))
          .sort((a, b) => b.employees - a.employees);
      }
      case 'training_completion': {
        const groups = await this.prisma.enrollment.groupBy({
          by: ['courseId', 'status'],
          where: { status: { not: 'CANCELLED' } },
          _count: { _all: true },
        });
        const courses = await this.prisma.course.findMany({
          where: { id: { in: [...new Set(groups.map(g => g.courseId))] } },
          select: { id: true, title: true },
        });
        const titles = new Map(courses.map(c => [c.id, c.title]));
        const agg = new Map<number, { enrollments: number; completed: number }>();
        for (const g of groups) {
          const a = agg.get(g.courseId) ?? { enrollments: 0, completed: 0 };
          a.enrollments += g._count._all;
          if (g.status === 'COMPLETED') a.completed += g._count._all;
          agg.set(g.courseId, a);
        }
        return [...agg.entries()]
          .map(([id, a]) => ({
            course: titles.get(id) ?? `Curso ${id}`,
            enrollments: a.enrollments,
            completed: a.completed,
            completionRate: a.enrollments
              ? Math.round((a.completed / a.enrollments) * 1000) / 10
              : 0,
          }))
          .sort((a, b) => b.enrollments - a.enrollments);
      }
      case 'attendance_monthly': {
        const from = q.from
          ? new Date(`${q.from}-01T00:00:00Z`)
          : new Date(Date.now() - 365 * 24 * 3600 * 1000);
        const to = q.to ? new Date(`${q.to}-28T00:00:00Z`) : new Date();
        const rows = await this.prisma.$queryRaw<
          { month: string; status: string; records: bigint }[]
        >(Prisma.sql`
          SELECT to_char("date", 'YYYY-MM') AS month, "status"::text AS status, COUNT(*)::bigint AS records
          FROM attendance_records
          WHERE "date" >= ${from} AND "date" < (date_trunc('month', ${to}::timestamp) + interval '1 month')
          GROUP BY 1, 2 ORDER BY 1, 2`);
        return rows.map(r => ({ month: r.month, status: r.status, records: Number(r.records) }));
      }
      case 'payroll_cost_monthly': {
        const runs = await this.prisma.payrollRun.findMany({
          where: {
            status: { in: ['APPROVED', 'PUBLISHED'] },
            ...(q.from || q.to
              ? { period: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } }
              : {}),
          },
          orderBy: { period: 'asc' },
          select: {
            period: true,
            employeeCount: true,
            totalGross: true,
            totalNet: true,
            totalEmployerCost: true,
          },
        });
        return runs.map(r => ({
          period: r.period,
          employees: r.employeeCount ?? 0,
          gross: Math.round((r.totalGross ?? 0) * 100) / 100,
          net: Math.round((r.totalNet ?? 0) * 100) / 100,
          employerCost: Math.round((r.totalEmployerCost ?? 0) * 100) / 100,
        }));
      }
      default:
        throw new NotFoundException('Dataset não encontrado.');
    }
  }

  /** Lê um dataset (JSON ou CSV) e regista o acesso. `actorUserId` = utilizador ou dono da chave. */
  async read(
    code: string,
    q: BiQueryDto,
    actorUserId: number,
    canSeeSensitive: boolean,
    via: 'UI' | 'API_KEY',
    apiKeyId?: number,
  ) {
    const ds = this.dataset(code, canSeeSensitive);
    const rows = await this.rows(ds.code, q);
    await this.audit.log(actorUserId, 'BI_DATASET_READ', INT_AUDIT.BI, ds.code, {
      via,
      rows: rows.length,
      ...(apiKeyId ? { apiKeyId } : {}),
    });
    if (q.format === 'csv') {
      const content = toCsv(
        ds.fields.map(f => f.label),
        rows.map(r => ds.fields.map(f => r[f.key])),
      );
      return { kind: 'csv' as const, filename: `${ds.code}.csv`, content };
    }
    return { kind: 'json' as const, dataset: ds.code, generatedAt: new Date().toISOString(), rows };
  }
}
