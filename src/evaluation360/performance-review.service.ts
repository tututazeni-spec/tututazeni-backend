// ============================================================
// INNOVA — AVALIAÇÃO DE DESEMPENHO DO GESTOR (alimenta a matriz 9 box)
// O gestor submete e publica no mesmo passo (PENDING_MANAGER → PUBLISHED);
// RH/ADMIN finalizam (PUBLISHED → FINALIZED). Só avaliações `type=MANAGER`.
// Os eventos só são emitidos depois de a escrita ter sucesso e disparam o
// recálculo da matriz (nine-box-recalc.service.ts).
// ============================================================

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/services/audit.service';
import { isPrivileged } from '../common/authz/ownership';
import { Role } from '../auth/enums/role.enum';
import { CurrentUserData } from '../common/types/current-user';
import { SubmitManagerReviewDto } from './performance-review.dto';
import { NINE_BOX_EVENTS } from './nine-box-recalc.service';

const POTENTIAL_FIELDS = [
  'potentialScore',
  'learningAgilityScore',
  'adaptabilityScore',
  'ambitionScore',
  'responsibilityReadinessScore',
  'mobilityFlexibilityScore',
  'futureRoleReadinessScore',
] as const;

@Injectable()
export class PerformanceReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Resposta mínima de propósito: a nota só é visível a RH/ADMIN, por isso o
   * gestor que submete não recebe de volta a pontuação.
   */
  async submitManagerReview(reviewId: number, dto: SubmitManagerReviewDto, user: CurrentUserData) {
    const review = await this.findManagerReview(reviewId);
    this.assertReviewer(review, user);

    if (review.status !== 'PENDING_MANAGER')
      throw new ConflictException('Esta avaliação não está à espera do gestor.');

    const scale = review.cycle.scoreScale || 5;
    if (dto.score > scale) throw new BadRequestException(`A nota tem de estar entre 0 e ${scale}.`);

    const evals = dto.competencyEvaluations ?? [];
    const ids = evals.map(e => e.competencyId);
    if (new Set(ids).size !== ids.length)
      throw new BadRequestException('Competência repetida na avaliação.');
    if (ids.length) {
      const found = await this.prisma.competency.count({ where: { id: { in: ids } } });
      if (found !== ids.length) throw new BadRequestException('Competência inexistente.');
    }

    const potentialCompleted = POTENTIAL_FIELDS.some(f => dto[f] !== undefined);

    await this.prisma.$transaction(async tx => {
      // updateMany com o estado esperado: duas submissões em simultâneo → só uma ganha.
      const res = await tx.performanceReview.updateMany({
        where: { id: reviewId, status: 'PENDING_MANAGER' },
        data: {
          status: 'PUBLISHED',
          score: dto.score,
          feedback: dto.feedback ?? null,
          justification: dto.justification ?? null,
          submittedAt: new Date(),
          reviewerId: review.reviewerId ?? user.id,
          ...Object.fromEntries(POTENTIAL_FIELDS.map(f => [f, dto[f] ?? null])),
        },
      });
      if (res.count === 0) throw new ConflictException('A avaliação já foi submetida.');
      await tx.competencyEvaluation.deleteMany({ where: { reviewId } });
      if (evals.length)
        await tx.competencyEvaluation.createMany({
          data: evals.map(e => ({
            reviewId,
            competencyId: e.competencyId,
            evaluatedLevel: e.evaluatedLevel,
            feedback: e.feedback ?? null,
          })),
        });
    });

    await this.audit.log({
      action: 'PERFORMANCE_REVIEW_SUBMITTED',
      entity: 'PerformanceReview',
      entityId: reviewId,
      userId: user.id,
      // Sem pontuações no registo de auditoria: só o que mudou de estado.
      metadata: { cycleId: review.cycleId, evaluatedUserId: review.userId, potentialCompleted },
    });

    const payload = { cycleId: review.cycleId };
    this.events.emit(NINE_BOX_EVENTS.REVIEW_APPROVED, payload);
    if (potentialCompleted) this.events.emit(NINE_BOX_EVENTS.POTENTIAL_COMPLETED, payload);
    if (evals.length) this.events.emit(NINE_BOX_EVENTS.COMPETENCY_UPDATED, payload);

    return { id: reviewId, status: 'PUBLISHED' as const };
  }

  async finalize(reviewId: number, user: CurrentUserData) {
    const review = await this.findManagerReview(reviewId);
    if (review.status !== 'PUBLISHED')
      throw new ConflictException('Só avaliações publicadas podem ser finalizadas.');

    const res = await this.prisma.performanceReview.updateMany({
      where: { id: reviewId, status: 'PUBLISHED' },
      data: { status: 'FINALIZED' },
    });
    if (res.count === 0) throw new ConflictException('A avaliação já foi finalizada.');

    await this.audit.log({
      action: 'PERFORMANCE_REVIEW_FINALIZED',
      entity: 'PerformanceReview',
      entityId: reviewId,
      userId: user.id,
      metadata: { cycleId: review.cycleId, evaluatedUserId: review.userId },
    });
    // PUBLISHED e FINALIZED contam igual na matriz; o evento serve só para
    // manter o histórico coerente se o ciclo tiver mudado entretanto.
    this.events.emit(NINE_BOX_EVENTS.REVIEW_APPROVED, { cycleId: review.cycleId });
    return { id: reviewId, status: 'FINALIZED' as const };
  }

  private async findManagerReview(reviewId: number) {
    const review = await this.prisma.performanceReview.findFirst({
      where: { id: reviewId, type: 'MANAGER' },
      select: {
        id: true,
        userId: true,
        cycleId: true,
        reviewerId: true,
        status: true,
        cycle: { select: { scoreScale: true } },
        user: { select: { managerId: true } },
      },
    });
    if (!review) throw new NotFoundException('Avaliação não encontrada.');
    return review;
  }

  /** Avaliador designado, gestor directo do avaliado, ou ADMIN/RH. Senão 404 (não revela existência). */
  private assertReviewer(
    review: { reviewerId: number | null; user: { managerId: number | null } },
    user: CurrentUserData,
  ): void {
    if (isPrivileged(user, [Role.ADMIN, Role.RH])) return;
    const designated = review.reviewerId !== null ? review.reviewerId === user.id : false;
    const directManager = review.reviewerId === null && review.user.managerId === user.id;
    if (!designated && !directManager) throw new NotFoundException('Avaliação não encontrada.');
  }
}
