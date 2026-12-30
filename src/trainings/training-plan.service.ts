// src/trainings/training-plan.service.ts
// docs/trainings-detalhado.md pt.2 — Plano de Formação. Serviço distinto de
// TrainingService: agrega necessidades/prioridades estratégicas e o conjunto
// de Formações previstas (Training.trainingPlanId) — "planeado vs. realizado"
// é sempre calculado a partir das Training ligadas (nunca guardado), mesmo
// padrão de computeTotalCost em trainings.service.ts.
import { formatAmount, formatMoney } from '../common/utils/money-format.util';
import { Injectable, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { applyExportLogo, resolveExportLogo } from '../common/helpers/export-branding';
import { PrismaService } from '../prisma/prisma.service';
import { assertCanAccess, isPrivileged } from '../common/authz/ownership';
import { CurrentUserData } from '../common/types/current-user';
import {
  PLAN_PERIOD_PT,
  PLAN_STATUS_PT,
  PRIORITY_PT,
  TRAINING_STATUS_PT,
  TRAINING_TYPE_PT,
  pt,
} from './training-plan.labels';
import { buildCsvString } from '../common/utils/csv-export.util';
import {
  CreateTrainingPlanDto,
  UpdateTrainingPlanDto,
  RejectTrainingPlanDto,
  AddTrainingToPlanDto,
  TrainingPlanFilterDto,
} from './trainings.dto';

import { ADMIN_RH_ROLES } from '../auth/enums/role-groups';

const PRIVILEGED_ROLES = ADMIN_RH_ROLES;

@Injectable()
export class TrainingPlanService {
  private readonly logger = new Logger(TrainingPlanService.name);

  constructor(private prisma: PrismaService) {}

  private async assertCanManage(id: number, user: CurrentUserData) {
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      select: { id: true, createdById: true },
    });
    if (!plan) throw new NotFoundException('Plano de formação não encontrado');
    assertCanAccess(plan, plan.createdById ?? -1, user, PRIVILEGED_ROLES);
    return plan;
  }

  async findAll(filters: TrainingPlanFilterDto, user: CurrentUserData) {
    const { page = 1, limit = 20, search, year, period, status } = filters;
    const skip = (page - 1) * limit;

    const where: Prisma.TrainingPlanWhereInput = {};
    if (year) where.year = year;
    if (period) where.period = period;
    if (status) where.status = status;
    if (search)
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
      ];
    if (!isPrivileged(user, PRIVILEGED_ROLES)) where.createdById = user.id;

    const [data, total] = await Promise.all([
      this.prisma.read.trainingPlan.findMany({
        where,
        skip,
        take: limit,
        include: {
          responsible: { select: { id: true, fullName: true } },
          approver: { select: { id: true, fullName: true } },
          _count: { select: { trainings: true } },
        },
        orderBy: [{ year: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.read.trainingPlan.count({ where }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async findOne(id: number) {
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      include: {
        responsible: { select: { id: true, fullName: true } },
        approver: { select: { id: true, fullName: true } },
        createdBy: { select: { id: true, fullName: true } },
        competencies: { include: { competency: { select: { id: true, name: true } } } },
        trainings: {
          select: {
            id: true,
            title: true,
            status: true,
            type: true,
            startDate: true,
            endDate: true,
            plannedBudget: true,
            cost: true,
            instructorCost: true,
            materialCost: true,
            transportCost: true,
            foodCost: true,
            lodgingCost: true,
            otherCosts: true,
            workloadHours: true,
            _count: { select: { participants: true } },
          },
        },
      },
    });
    if (!plan) throw new NotFoundException('Plano de formação não encontrado');
    return plan;
  }

  private async syncCompetencies(trainingPlanId: number, competencyIds?: number[]) {
    if (competencyIds === undefined) return;
    await this.prisma.trainingPlanCompetency.deleteMany({ where: { trainingPlanId } });
    if (competencyIds.length === 0) return;
    await this.prisma.trainingPlanCompetency.createMany({
      data: competencyIds.map(competencyId => ({ trainingPlanId, competencyId })),
      skipDuplicates: true,
    });
  }

  async create(dto: CreateTrainingPlanDto, creatorId: number) {
    const { competencyIds, ...data } = dto;
    const plan = await this.prisma.trainingPlan.create({
      data: {
        name: data.name,
        code: data.code,
        year: data.year,
        period: data.period ?? 'ANNUAL',
        imageUrl: data.imageUrl,
        description: data.description,
        objectives: data.objectives,
        identifiedNeeds: data.identifiedNeeds,
        strategicPriorities: data.strategicPriorities,
        targetDeptIds: data.targetDeptIds ?? [],
        targetUnitIds: data.targetUnitIds ?? [],
        targetPositionIds: data.targetPositionIds ?? [],
        targetAudience: data.targetAudience,
        expectedParticipants: data.expectedParticipants,
        expectedHours: data.expectedHours,
        modality: data.modality,
        plannedBudget: data.plannedBudget,
        priority: data.priority ?? 'MEDIUM',
        responsibleId: data.responsibleId,
        approverId: data.approverId,
        startDate: data.startDate ? new Date(data.startDate) : null,
        endDate: data.endDate ? new Date(data.endDate) : null,
        notes: data.notes,
        createdById: creatorId,
      },
    });
    await this.syncCompetencies(plan.id, competencyIds);
    return plan;
  }

  async update(id: number, dto: UpdateTrainingPlanDto, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const { competencyIds, ...data } = dto;
    const plan = await this.prisma.trainingPlan.update({
      where: { id },
      data: {
        ...data,
        targetDeptIds: data.targetDeptIds ?? undefined,
        targetUnitIds: data.targetUnitIds ?? undefined,
        targetPositionIds: data.targetPositionIds ?? undefined,
        startDate: data.startDate ? new Date(data.startDate) : undefined,
        endDate: data.endDate ? new Date(data.endDate) : undefined,
      },
    });
    if (competencyIds !== undefined) await this.syncCompetencies(id, competencyIds);
    return plan;
  }

  async duplicate(id: number, user: CurrentUserData) {
    const plan = await this.findOne(id);
    return this.create(
      {
        name: `${plan.name} (cópia)`,
        year: plan.year,
        period: plan.period,
        imageUrl: plan.imageUrl ?? undefined,
        description: plan.description ?? undefined,
        objectives: plan.objectives ?? undefined,
        identifiedNeeds: plan.identifiedNeeds ?? undefined,
        strategicPriorities: plan.strategicPriorities ?? undefined,
        targetDeptIds: plan.targetDeptIds,
        targetUnitIds: plan.targetUnitIds,
        targetPositionIds: plan.targetPositionIds,
        targetAudience: plan.targetAudience ?? undefined,
        competencyIds: plan.competencies.map(c => c.competencyId),
        expectedParticipants: plan.expectedParticipants ?? undefined,
        expectedHours: plan.expectedHours ?? undefined,
        modality: plan.modality ?? undefined,
        plannedBudget: plan.plannedBudget ?? undefined,
        priority: plan.priority,
        responsibleId: plan.responsibleId ?? undefined,
        approverId: plan.approverId ?? undefined,
        notes: plan.notes ?? undefined,
      },
      user.id,
    );
  }

  // ─── Workflow: submeter → aprovar/rejeitar → publicar → arquivar ─────────

  async submit(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!plan || (plan.status !== 'DRAFT' && plan.status !== 'REJECTED')) {
      throw new ConflictException('Só um plano em rascunho ou rejeitado pode ser submetido');
    }
    return this.prisma.trainingPlan.update({
      where: { id },
      data: { status: 'SUBMITTED', submittedAt: new Date() },
    });
  }

  async approve(id: number) {
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!plan) throw new NotFoundException('Plano de formação não encontrado');
    if (plan.status !== 'SUBMITTED') {
      throw new ConflictException('Só um plano submetido pode ser aprovado');
    }
    return this.prisma.trainingPlan.update({
      where: { id },
      data: { status: 'APPROVED', approvedAt: new Date() },
    });
  }

  async reject(id: number, dto: RejectTrainingPlanDto) {
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!plan) throw new NotFoundException('Plano de formação não encontrado');
    if (plan.status !== 'SUBMITTED') {
      throw new ConflictException('Só um plano submetido pode ser rejeitado');
    }
    return this.prisma.trainingPlan.update({
      where: { id },
      data: { status: 'REJECTED', rejectedAt: new Date(), rejectionReason: dto.reason },
    });
  }

  async publish(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const plan = await this.prisma.read.trainingPlan.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!plan || plan.status !== 'APPROVED') {
      throw new ConflictException('Só um plano aprovado pode ser publicado');
    }
    const published = await this.prisma.trainingPlan.update({
      where: { id },
      data: { status: 'PUBLISHED', publishedAt: new Date() },
    });
    await this.notifyPlanPublished(id, published.name);
    return published;
  }

  /**
   * Notifica todos os utilizadores incluídos no plano publicado: participantes
   * (não cancelados/rejeitados) das formações do plano e o responsável do plano.
   * Falhas aqui nunca impedem a publicação.
   */
  private async notifyPlanPublished(planId: number, planName: string) {
    try {
      const [participants, plan] = await Promise.all([
        this.prisma.read.trainingParticipant.findMany({
          where: {
            session: { training: { trainingPlanId: planId } },
            status: { notIn: ['CANCELLED', 'REJECTED'] },
          },
          select: { userId: true },
          distinct: ['userId'],
        }),
        this.prisma.read.trainingPlan.findUnique({
          where: { id: planId },
          select: { responsibleId: true },
        }),
      ]);
      const userIds = new Set(participants.map(p => p.userId));
      if (plan?.responsibleId) userIds.add(plan.responsibleId);
      if (userIds.size === 0) return;
      await this.prisma.notificationLog.createMany({
        data: [...userIds].map(userId => ({
          userId,
          type: 'TRAINING_PLAN_PUBLISHED',
          title: 'Plano de formação publicado',
          message: `O plano de formação "${planName}" foi publicado e estás incluído nele.`,
          category: 'LMS' as const,
          actionUrl: '/trainings',
          metadata: JSON.stringify({ trainingPlanId: planId }),
        })),
      });
    } catch (e) {
      this.logger.warn({
        planId,
        action: 'TRAINING_PLAN_PUBLISHED',
        err: { message: e instanceof Error ? e.message : String(e) },
        msg: 'Falha ao notificar utilizadores do plano publicado',
      });
    }
  }

  async archive(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    return this.prisma.trainingPlan.update({
      where: { id },
      data: { status: 'ARCHIVED', archivedAt: new Date() },
    });
  }

  /**
   * Elimina o plano. Só em rascunho, rejeitado ou arquivado — um plano em
   * aprovação/aprovado/publicado tem de ser arquivado primeiro. As formações
   * ligadas ficam sem plano (FK opcional, SET NULL); não são apagadas.
   */
  async remove(id: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const plan = await this.prisma.trainingPlan.findUnique({
      where: { id },
      select: { status: true },
    });
    if (!plan || !['DRAFT', 'REJECTED', 'ARCHIVED'].includes(plan.status)) {
      throw new ConflictException(
        'Só é possível eliminar planos em rascunho, rejeitados ou arquivados. Arquive o plano primeiro.',
      );
    }
    await this.prisma.trainingPlan.delete({ where: { id } });
    return { deleted: true };
  }

  // ─── Formações do plano ───────────────────────────────────────────────────

  async addTraining(id: number, dto: AddTrainingToPlanDto, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    const training = await this.prisma.read.training.findUnique({
      where: { id: dto.trainingId },
      select: { id: true },
    });
    if (!training) throw new NotFoundException('Treinamento não encontrado');
    await this.prisma.training.update({
      where: { id: dto.trainingId },
      data: { trainingPlanId: id },
    });
    return { message: 'Formação associada ao plano' };
  }

  async removeTraining(id: number, trainingId: number, user: CurrentUserData) {
    await this.assertCanManage(id, user);
    await this.prisma.training.updateMany({
      where: { id: trainingId, trainingPlanId: id },
      data: { trainingPlanId: null },
    });
    return { message: 'Formação desassociada do plano' };
  }

  // ─── Execução: planeado vs. realizado ─────────────────────────────────────

  async getExecution(id: number) {
    const plan = await this.findOne(id);

    let realizedBudget = 0;
    let realizedParticipants = 0;
    let realizedHours = 0;
    let completedTrainings = 0;

    for (const t of plan.trainings) {
      const costParts = [
        t.instructorCost,
        t.materialCost,
        t.transportCost,
        t.foodCost,
        t.lodgingCost,
        t.otherCosts,
      ];
      const anySet = costParts.some(p => p != null);
      realizedBudget += anySet
        ? costParts.reduce((sum: number, p) => sum + (p ?? 0), 0)
        : (t.cost ?? 0);
      realizedParticipants += t._count.participants;
      realizedHours += t.workloadHours ?? 0;
      if (t.status === 'COMPLETED') completedTrainings += 1;
    }

    return {
      planned: {
        participants: plan.expectedParticipants ?? 0,
        hours: plan.expectedHours ?? 0,
        budget: plan.plannedBudget ?? 0,
        trainingsCount: plan.trainings.length,
      },
      realized: {
        participants: realizedParticipants,
        hours: realizedHours,
        budget: realizedBudget,
        trainingsCount: plan.trainings.length,
        completedTrainings,
      },
      executionRate: {
        participants:
          plan.expectedParticipants && plan.expectedParticipants > 0
            ? Math.round((realizedParticipants / plan.expectedParticipants) * 100)
            : null,
        hours:
          plan.expectedHours && plan.expectedHours > 0
            ? Math.round((realizedHours / plan.expectedHours) * 100)
            : null,
        budget:
          plan.plannedBudget && plan.plannedBudget > 0
            ? Math.round((realizedBudget / plan.plannedBudget) * 100)
            : null,
        trainings:
          plan.trainings.length > 0
            ? Math.round((completedTrainings / plan.trainings.length) * 100)
            : null,
      },
    };
  }

  // ─── Exportar ──────────────────────────────────────────────────────────────

  async exportCsv(id: number): Promise<string> {
    const plan = await this.findOne(id);
    const rows = plan.trainings.map(t => ({
      formacao: t.title,
      estado: pt(TRAINING_STATUS_PT, t.status),
      tipo: pt(TRAINING_TYPE_PT, t.type),
      inicio: t.startDate?.toISOString().slice(0, 10) ?? '',
      fim: t.endDate?.toISOString().slice(0, 10) ?? '',
      participantes: t._count.participants,
      horas: t.workloadHours ?? 0,
      orcamentoPrevisto: t.plannedBudget ?? 0,
    }));
    return buildCsvString(rows, [
      'formacao',
      'estado',
      'tipo',
      'inicio',
      'fim',
      'participantes',
      'horas',
      'orcamentoPrevisto',
    ]);
  }
  /** Exporta o plano em PDF (A4 horizontal): cabeçalho do plano + tabela de formações. */
  async exportPdf(id: number): Promise<Buffer> {
    const plan = await this.findOne(id);
    const day = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : '—');
    const val = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
    const header: [string, string][] = [
      ['Código', val(plan.code)],
      ['Ano', val(plan.year)],
      ['Período', val(pt(PLAN_PERIOD_PT, plan.period))],
      ['Estado', val(pt(PLAN_STATUS_PT, plan.status))],
      ['Prioridade', val(pt(PRIORITY_PT, plan.priority))],
      ['Início', day(plan.startDate)],
      ['Fim', day(plan.endDate)],
      [
        'Orçamento previsto',
        plan.plannedBudget == null ? '—' : formatMoney(Number(plan.plannedBudget)),
      ],
      ['Participantes previstos', val(plan.expectedParticipants)],
      ['Horas previstas', val(plan.expectedHours)],
      ['Responsável', val(plan.responsible?.fullName)],
      ['Aprovador', val(plan.approver?.fullName)],
    ];
    const cols: {
      label: string;
      w: number;
      get: (t: (typeof plan.trainings)[number]) => string;
    }[] = [
      { label: 'Formação', w: 250, get: t => t.title },
      { label: 'Estado', w: 90, get: t => val(pt(TRAINING_STATUS_PT, t.status)) },
      { label: 'Tipo', w: 90, get: t => val(pt(TRAINING_TYPE_PT, t.type)) },
      { label: 'Início', w: 65, get: t => day(t.startDate) },
      { label: 'Fim', w: 65, get: t => day(t.endDate) },
      { label: 'Partic.', w: 50, get: t => String(t._count.participants) },
      { label: 'Horas', w: 45, get: t => String(t.workloadHours ?? 0) },
      { label: 'Orçamento', w: 70, get: t => formatMoney(Number(t.plannedBudget ?? 0)) },
    ];

    const logo = await resolveExportLogo(this.prisma);
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
      applyExportLogo(doc, logo);
      const chunks: Buffer[] = [];
      doc.on('data', (d: Buffer) => chunks.push(d));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const left = doc.page.margins.left;
      const bottom = () => doc.page.height - doc.page.margins.bottom;

      doc.font('Helvetica-Bold').fontSize(16).text(`Plano de Formação — ${plan.name}`);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#555555')
        .text(`Gerado em ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`)
        .fillColor('#000000')
        .moveDown(0.5);

      doc.fontSize(9);
      for (let i = 0; i < header.length; i += 3) {
        const y = doc.y;
        header.slice(i, i + 3).forEach(([k, v], j) => {
          doc
            .font('Helvetica-Bold')
            .text(`${k}: `, left + j * 260, y, { continued: true, width: 250 })
            .font('Helvetica')
            .text(v, { width: 250 });
        });
        doc.y = y + 14;
      }
      for (const [k, v] of [
        ['Objectivos', plan.objectives],
        ['Necessidades identificadas', plan.identifiedNeeds],
        ['Prioridades estratégicas', plan.strategicPriorities],
      ] as const) {
        if (v) {
          doc.moveDown(0.3).font('Helvetica-Bold').text(`${k}: `, left, doc.y, { continued: true });
          doc.font('Helvetica').text(v);
        }
      }
      doc.moveDown();

      const row = (cells: string[], bold: boolean) => {
        const h = 16;
        if (doc.y + h > bottom()) {
          doc.addPage();
        }
        const y = doc.y;
        let x = left;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
        cells.forEach((c, i) => {
          doc.text(c, x + 2, y + 3, {
            width: cols[i].w - 4,
            height: 10,
            ellipsis: true,
            lineBreak: false,
          });
          x += cols[i].w;
        });
        doc
          .moveTo(left, y + h)
          .lineTo(x, y + h)
          .strokeColor('#cccccc')
          .stroke();
        doc.y = y + h;
      };
      row(
        cols.map(c => c.label),
        true,
      );
      if (plan.trainings.length === 0)
        doc.font('Helvetica').text('Sem formações associadas.', left, doc.y + 4);
      for (const t of plan.trainings)
        row(
          cols.map(c => c.get(t)),
          false,
        );
      doc.end();
    });
  }
}
