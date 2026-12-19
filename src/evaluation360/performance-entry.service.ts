// ============================================================
// INNOVA — ENTRADA DE DADOS DO DESEMPENHO (ciclo, avaliações pendentes, metas)
// Alimenta as tabelas que a matriz 9 box lê (PerformanceCycle/Review/Goal),
// que ficaram sem escritor quando o módulo `performance` foi removido (#295).
// Cada escrita relevante emite o evento que dispara o recálculo da matriz.
// ============================================================

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { isPrivileged } from '../common/authz/ownership';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';
import {
  CreatePerformanceCycleDto,
  CreatePerformanceGoalDto,
  UpdatePerformanceGoalProgressDto,
} from './performance-review.dto';
import { NINE_BOX_EVENTS } from './nine-box-recalc.service';

const HR: Role[] = [Role.ADMIN, Role.RH];

@Injectable()
export class PerformanceEntryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  // ── Ciclo ──────────────────────────────────────────────────
  async createCycle(dto: CreatePerformanceCycleDto, user: CurrentUserData) {
    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);
    if (!(start < end))
      throw new BadRequestException('A data de fim tem de ser posterior à de início.');
    const cycle = await this.prisma.performanceCycle.create({
      data: {
        name: dto.name.trim(),
        type: dto.type,
        status: 'ACTIVE',
        startDate: start,
        endDate: end,
        scoreScale: dto.scoreScale ?? 5,
      },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        startDate: true,
        endDate: true,
        scoreScale: true,
      },
    });
    await this.audit.log({
      action: 'PERFORMANCE_CYCLE_CREATED',
      entity: 'PerformanceCycle',
      entityId: cycle.id,
      userId: user.id,
      metadata: { name: cycle.name, type: cycle.type },
    });
    return cycle;
  }

  async listCycles() {
    return this.prisma.performanceCycle.findMany({
      where: { status: { in: ['ACTIVE', 'CLOSED'] } },
      orderBy: { endDate: 'desc' },
      select: {
        id: true,
        name: true,
        type: true,
        status: true,
        startDate: true,
        endDate: true,
        scoreScale: true,
      },
    });
  }

  /**
   * Gera uma avaliação MANAGER pendente por colaborador activo com gestor.
   * Idempotente: quem já tem avaliação neste ciclo é ignorado (@@unique).
   */
  async openReviews(cycleId: number, user: CurrentUserData) {
    const cycle = await this.prisma.performanceCycle.findUnique({
      where: { id: cycleId },
      select: { id: true, status: true },
    });
    if (!cycle) throw new NotFoundException('Ciclo não encontrado.');
    if (cycle.status !== 'ACTIVE') throw new ConflictException('O ciclo não está activo.');

    const users = await this.prisma.user.findMany({
      where: { active: true, managerId: { not: null } },
      select: { id: true, managerId: true },
    });
    const result = users.length
      ? await this.prisma.performanceReview.createMany({
          data: users.map(u => ({
            userId: u.id,
            cycleId,
            reviewerId: u.managerId,
            type: 'MANAGER' as const,
            status: 'PENDING_MANAGER' as const,
          })),
          skipDuplicates: true,
        })
      : { count: 0 };
    await this.audit.log({
      action: 'PERFORMANCE_REVIEWS_OPENED',
      entity: 'PerformanceCycle',
      entityId: cycleId,
      userId: user.id,
      metadata: { created: result.count, eligible: users.length },
    });
    return { created: result.count, alreadyExisting: users.length - result.count };
  }

  /** Avaliações à espera do gestor autenticado (RH/ADMIN vêem todas). Sem notas. */
  async listPendingManager(user: CurrentUserData) {
    const rows = await this.prisma.performanceReview.findMany({
      where: {
        type: 'MANAGER',
        status: 'PENDING_MANAGER',
        cycle: { status: 'ACTIVE' },
        ...(isPrivileged(user, HR) ? {} : { reviewerId: user.id }),
      },
      orderBy: [{ cycle: { endDate: 'asc' } }, { id: 'asc' }],
      take: 500,
      select: {
        id: true,
        cycleId: true,
        cycle: { select: { name: true, endDate: true, scoreScale: true } },
        user: { select: { id: true, fullName: true, department: { select: { name: true } } } },
      },
    });
    return rows.map(r => ({
      id: r.id,
      cycleId: r.cycleId,
      cycleName: r.cycle.name,
      dueDate: r.cycle.endDate.toISOString(),
      scoreScale: r.cycle.scoreScale,
      userId: r.user.id,
      userName: r.user.fullName,
      department: r.user.department?.name ?? null,
    }));
  }

  // ── Metas ──────────────────────────────────────────────────
  /** Lê: o próprio, o gestor directo ou RH/ADMIN. Outros: 404. */
  async listGoals(userId: number, cycleId: number | undefined, user: CurrentUserData) {
    await this.assertCanSee(userId, user, false);
    return this.prisma.performanceGoal.findMany({
      where: { userId, ...(cycleId ? { cycleId } : {}) },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        userId: true,
        cycleId: true,
        title: true,
        description: true,
        targetValue: true,
        currentValue: true,
        progress: true,
        weight: true,
        unit: true,
        status: true,
        notes: true,
        dueDate: true,
      },
    });
  }

  async createGoal(dto: CreatePerformanceGoalDto, user: CurrentUserData) {
    await this.assertCanSee(dto.userId, user, true);
    const cycle = await this.prisma.performanceCycle.findUnique({
      where: { id: dto.cycleId },
      select: { id: true, status: true },
    });
    if (!cycle) throw new NotFoundException('Ciclo não encontrado.');
    if (cycle.status !== 'ACTIVE') throw new ConflictException('O ciclo não está activo.');
    const goal = await this.prisma.performanceGoal.create({
      data: {
        userId: dto.userId,
        cycleId: dto.cycleId,
        title: dto.title.trim(),
        description: dto.description ?? null,
        targetValue: dto.targetValue,
        unit: dto.unit ?? null,
        weight: dto.weight ?? 100,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      },
      select: { id: true, cycleId: true },
    });
    await this.audit.log({
      action: 'PERFORMANCE_GOAL_CREATED',
      entity: 'PerformanceGoal',
      entityId: goal.id,
      userId: user.id,
      metadata: { evaluatedUserId: dto.userId, cycleId: dto.cycleId },
    });
    // Uma meta nova muda o peso do eixo de objectivos.
    this.events.emit(NINE_BOX_EVENTS.GOAL_CONSOLIDATED, { cycleId: goal.cycleId });
    return goal;
  }

  /** Regista o resultado alcançado; o progresso (0-100) e o estado derivam do valor-alvo. */
  async updateProgress(
    goalId: number,
    dto: UpdatePerformanceGoalProgressDto,
    user: CurrentUserData,
  ) {
    const goal = await this.prisma.performanceGoal.findUnique({
      where: { id: goalId },
      select: { id: true, userId: true, cycleId: true, targetValue: true },
    });
    if (!goal) throw new NotFoundException('Meta não encontrada.');
    await this.assertCanSee(goal.userId, user, true);

    const progress = Math.min(100, Math.round((dto.currentValue / goal.targetValue) * 100));
    const data: Prisma.PerformanceGoalUpdateInput = {
      currentValue: dto.currentValue,
      progress,
      status: progress >= 100 ? 'COMPLETED' : 'ON_TRACK',
      ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
    };
    const updated = await this.prisma.performanceGoal.update({
      where: { id: goalId },
      data,
      select: { id: true, progress: true, status: true, currentValue: true },
    });
    await this.audit.log({
      action: 'PERFORMANCE_GOAL_PROGRESS_UPDATED',
      entity: 'PerformanceGoal',
      entityId: goalId,
      userId: user.id,
      metadata: { evaluatedUserId: goal.userId, cycleId: goal.cycleId, progress },
    });
    this.events.emit(NINE_BOX_EVENTS.GOAL_CONSOLIDATED, { cycleId: goal.cycleId });
    return updated;
  }

  async deleteGoal(goalId: number, user: CurrentUserData) {
    const goal = await this.prisma.performanceGoal.findUnique({
      where: { id: goalId },
      select: { id: true, userId: true, cycleId: true },
    });
    if (!goal) throw new NotFoundException('Meta não encontrada.');
    await this.assertCanSee(goal.userId, user, true);
    await this.prisma.performanceGoal.delete({ where: { id: goalId } });
    await this.audit.log({
      action: 'PERFORMANCE_GOAL_DELETED',
      entity: 'PerformanceGoal',
      entityId: goalId,
      userId: user.id,
      metadata: { evaluatedUserId: goal.userId, cycleId: goal.cycleId },
    });
    this.events.emit(NINE_BOX_EVENTS.GOAL_CONSOLIDATED, { cycleId: goal.cycleId });
    return { id: goalId };
  }

  /**
   * `write=false`: o próprio, o gestor directo ou RH/ADMIN.
   * `write=true`: só o gestor directo ou RH/ADMIN (o avaliado não edita as suas metas).
   * Qualquer outro caso → 404, sem revelar a existência.
   */
  private async assertCanSee(userId: number, user: CurrentUserData, write: boolean): Promise<void> {
    if (isPrivileged(user, HR)) return;
    if (!write && user.id === userId) return;
    const target = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { managerId: true },
    });
    if (target?.managerId === user.id) return;
    throw new NotFoundException('Recurso não encontrado.');
  }
}
