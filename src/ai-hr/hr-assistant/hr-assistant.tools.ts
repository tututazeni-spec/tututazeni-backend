// src/ai-hr/hr-assistant/hr-assistant.tools.ts
// Ferramentas internas do assistente (16.1): funções do backend, SÓ DE LEITURA, que correm com as
// permissões de quem pergunta — nunca SQL livre. Devolvem agregados (sem nomes de pessoas), por
// isso a classificação dos dados enviados ao modelo é AGGREGATED.
import { Injectable } from '@nestjs/common';
import {
  EnrollmentStatus,
  LeaveStatus,
  Prisma,
  RecruitmentRequisitionStatus,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { Role } from '../../auth/enums/role.enum';

export interface ToolArgs {
  days?: number;
}

export interface ToolResult {
  /** Rótulo legível da origem, mostrado ao utilizador como fonte. */
  source: string;
  data: Record<string, unknown>;
}

export interface AssistantToolInfo {
  name: string;
  description: string;
}

interface ToolDef extends AssistantToolInfo {
  allowed: (role: string) => boolean;
  run: (ctx: ToolContext, args: ToolArgs) => Promise<ToolResult>;
}

interface ToolContext {
  user: CurrentUserData;
  tenantId: string;
  /** null = toda a organização; lista = equipa directa ou só o próprio. */
  scopeUserIds: number[] | null;
}

const GLOBAL: readonly string[] = [Role.ADMIN, Role.RH];
const LEADERS: readonly string[] = [Role.DIRECTOR, Role.GESTOR, Role.LIDER];
const OPEN_ENROLLMENT: EnrollmentStatus[] = [
  EnrollmentStatus.NOT_STARTED,
  EnrollmentStatus.IN_PROGRESS,
  EnrollmentStatus.OVERDUE,
];

export function clampDays(days: number | undefined, fallback = 30): number {
  if (typeof days !== 'number' || !Number.isFinite(days)) return fallback;
  return Math.min(90, Math.max(1, Math.round(days)));
}

@Injectable()
export class HrAssistantToolsService {
  constructor(private readonly prisma: PrismaService) {}

  private readonly tools: readonly ToolDef[] = [
    {
      name: 'mandatory_trainings_due',
      description:
        'Formações obrigatórias por concluir com prazo a vencer nos próximos N dias (e as já em atraso). Argumento: days.',
      allowed: () => true,
      run: (ctx, args) => this.mandatoryTrainingsDue(ctx, args),
    },
    {
      name: 'pending_leave_requests',
      description: 'Pedidos de licenças/férias/ausências pendentes de decisão, por tipo.',
      allowed: () => true,
      run: ctx => this.pendingLeave(ctx),
    },
    {
      name: 'requisitions_summary',
      description: 'Estado das requisições de vagas (rascunho, em aprovação, aprovadas, etc.).',
      allowed: role => GLOBAL.includes(role) || role === Role.DIRECTOR,
      run: ctx => this.requisitionsSummary(ctx),
    },
    {
      name: 'headcount_summary',
      description: 'Número de colaboradores activos, total e por departamento.',
      allowed: role => GLOBAL.includes(role) || LEADERS.includes(role),
      run: ctx => this.headcount(ctx),
    },
  ];

  /** Ferramentas que este perfil pode usar. */
  available(user: CurrentUserData): AssistantToolInfo[] {
    const role = user.role?.name ?? '';
    return this.tools
      .filter(t => t.allowed(role))
      .map(({ name, description }) => ({ name, description }));
  }

  /** Escopo de dados do utilizador: organização (RH/Admin), equipa directa (chefias) ou o próprio. */
  async scopeFor(user: CurrentUserData): Promise<number[] | null> {
    const role = user.role?.name ?? '';
    if (GLOBAL.includes(role)) return null;
    if (LEADERS.includes(role)) {
      const team = await this.prisma.user.findMany({
        where: { managerId: user.id },
        select: { id: true },
      });
      return team.map(t => t.id);
    }
    return [user.id];
  }

  /** Executa uma ferramenta; nega se o perfil não a pode usar (a IA não escolhe permissões). */
  async run(
    user: CurrentUserData,
    tenantId: string,
    name: string,
    args: ToolArgs,
  ): Promise<ToolResult | null> {
    const role = user.role?.name ?? '';
    const tool = this.tools.find(t => t.name === name);
    if (!tool || !tool.allowed(role)) return null;
    const scopeUserIds = await this.scopeFor(user);
    return tool.run({ user, tenantId, scopeUserIds }, args);
  }

  private userFilter(ctx: ToolContext): { in: number[] } | undefined {
    return ctx.scopeUserIds === null ? undefined : { in: ctx.scopeUserIds };
  }

  private async mandatoryTrainingsDue(ctx: ToolContext, args: ToolArgs): Promise<ToolResult> {
    const days = clampDays(args.days);
    const now = new Date();
    const until = new Date(now.getTime() + days * 86_400_000);
    const base: Prisma.EnrollmentWhereInput = {
      mandatory: true,
      status: { in: OPEN_ENROLLMENT },
      userId: this.userFilter(ctx),
    };
    const [due, overdue, byCourse] = await Promise.all([
      this.prisma.enrollment.count({ where: { ...base, deadline: { gte: now, lte: until } } }),
      this.prisma.enrollment.count({ where: { ...base, deadline: { lt: now } } }),
      this.prisma.enrollment.groupBy({
        by: ['courseId'],
        where: { ...base, deadline: { gte: now, lte: until } },
        _count: { _all: true },
        orderBy: { _count: { courseId: 'desc' } },
        take: 10,
      }),
    ]);
    const courses = await this.prisma.course.findMany({
      where: { id: { in: byCourse.map(c => c.courseId) } },
      select: { id: true, title: true },
    });
    const title = new Map(courses.map(c => [c.id, c.title]));
    return {
      source: 'Formações obrigatórias',
      data: {
        horizonteDias: days,
        aVencerNoPeriodo: due,
        emAtraso: overdue,
        porCurso: byCourse.map(c => ({
          curso: title.get(c.courseId) ?? 'Curso',
          inscricoes: c._count._all,
        })),
      },
    };
  }

  private async pendingLeave(ctx: ToolContext): Promise<ToolResult> {
    const rows = await this.prisma.leaveRequest.groupBy({
      by: ['leaveTypeCode'],
      where: { status: LeaveStatus.PENDING, userId: this.userFilter(ctx) },
      _count: { _all: true },
    });
    return {
      source: 'Pedidos de licenças e ausências',
      data: {
        totalPendentes: rows.reduce((n, r) => n + r._count._all, 0),
        porTipo: rows.map(r => ({ tipo: r.leaveTypeCode, pedidos: r._count._all })),
      },
    };
  }

  private async requisitionsSummary(ctx: ToolContext): Promise<ToolResult> {
    const rows = await this.prisma.jobRequisition.groupBy({
      by: ['status'],
      where: { tenantId: ctx.tenantId },
      _count: { _all: true },
    });
    const weekAgo = new Date(Date.now() - 7 * 86_400_000);
    const stalled = await this.prisma.jobRequisition.count({
      where: {
        tenantId: ctx.tenantId,
        status: RecruitmentRequisitionStatus.IN_APPROVAL,
        submittedAt: { lt: weekAgo },
      },
    });
    return {
      source: 'Requisições de vagas',
      data: {
        total: rows.reduce((n, r) => n + r._count._all, 0),
        porEstado: rows.map(r => ({ estado: r.status, requisicoes: r._count._all })),
        emAprovacaoHaMaisDe7Dias: stalled,
      },
    };
  }

  private async headcount(ctx: ToolContext): Promise<ToolResult> {
    const rows = await this.prisma.user.groupBy({
      by: ['departmentId'],
      where: { active: true, id: this.userFilter(ctx) },
      _count: { _all: true },
    });
    const ids = rows.map(r => r.departmentId).filter((v): v is number => v !== null);
    const depts = await this.prisma.department.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    const name = new Map(depts.map(d => [d.id, d.name]));
    return {
      source: 'Colaboradores activos',
      data: {
        ambito: ctx.scopeUserIds === null ? 'organização' : 'a sua equipa',
        total: rows.reduce((n, r) => n + r._count._all, 0),
        porDepartamento: rows.map(r => ({
          departamento:
            r.departmentId === null
              ? 'Sem departamento'
              : (name.get(r.departmentId) ?? 'Departamento'),
          colaboradores: r._count._all,
        })),
      },
    };
  }
}
