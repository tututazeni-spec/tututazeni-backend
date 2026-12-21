// src/health-safety/hs-reminders.service.ts
// Alertas de validade e de prazos do módulo de Saúde e Segurança via Automação (spec 3 e 5). Este
// serviço só EMITE eventos `hs.*`; quem os recebe e como notifica é decidido pelas regras da
// Automação. Os eventos levam só referências (ids, datas, dias em falta) — NUNCA dados clínicos nem
// nomes de diagnóstico. É idempotente: cada `eventId` inclui o escalão (30/15/7 dias, vencido) e a
// data-limite, por isso o mesmo aviso nunca se repete e prorrogar o prazo repõe os avisos.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  HsActionStatus,
  HsExamStatus,
  HsNotificationStatus,
  HsPpeAssignmentStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AutomationService } from '../automation/automation.service';
import { TriggerType } from '../automation/automation.dto';
import { HsSettingsService } from './settings/hs-settings.service';
import { HsTrainingService } from './safety-training/hs-training.service';

const DAY = 86_400_000;
const HOUR = 3_600_000;
const BATCH = 500;

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'erro desconhecido');

/** Escalão de alerta: o menor limiar (dias) que cobre o tempo restante; 'overdue' se já passou. (puro) */
export function alertBucket(msLeft: number, thresholdsDays: number[]): string | null {
  if (msLeft < 0) return 'overdue';
  const sorted = [...thresholdsDays].sort((a, b) => a - b);
  for (const d of sorted) if (msLeft <= d * DAY) return `d${d}`;
  return null;
}

export interface HsReminderRun {
  exams: number;
  examReminders: number;
  ppe: number;
  lowStock: number;
  training: number;
  actions: number;
  incidents: number;
  failed: number;
}

@Injectable()
export class HsRemindersService {
  private readonly logger = new Logger(HsRemindersService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: HsSettingsService,
    private readonly automation: AutomationService,
    private readonly training: HsTrainingService,
  ) {}

  /** Todos os dias às 06:30. */
  @Cron('30 6 * * *')
  async daily(): Promise<void> {
    try {
      await this.run();
    } catch (e) {
      this.logger.error({
        action: 'HS_REMINDERS',
        err: { message: errorMessage(e) },
        msg: 'Falha ao enviar alertas de Saúde e Segurança',
      });
    }
  }

  private async emit(
    run: HsReminderRun,
    event: TriggerType,
    recordType: string,
    recordId: string,
    eventId: string,
    payload: Record<string, unknown>,
  ): Promise<boolean> {
    try {
      await this.automation.triggerEvent({
        event,
        module: 'HEALTH_SAFETY',
        recordType,
        recordId,
        eventId,
        payload,
      });
      return true;
    } catch (e) {
      run.failed++;
      this.logger.warn({
        action: 'HS_REMINDER_EMIT',
        event,
        recordId,
        err: { message: errorMessage(e) },
        msg: 'Evento não emitido; volta a tentar na próxima execução',
      });
      return false;
    }
  }

  async run(now = new Date()): Promise<HsReminderRun> {
    const out: HsReminderRun = {
      exams: 0,
      examReminders: 0,
      ppe: 0,
      lowStock: 0,
      training: 0,
      actions: 0,
      incidents: 0,
      failed: 0,
    };
    if (this.running) return out;
    this.running = true;
    try {
      const tenantId = await this.settings.resolveTenantId();
      const cfg = await this.settings.get(tenantId);
      const days = cfg.expiryAlertDays;
      const horizon = new Date(now.getTime() + Math.max(...days, 1) * DAY);

      // 1) Aptidão a vencer/vencida (sem qualquer dado clínico).
      const records = await this.prisma.hsOccupationalRecord.findMany({
        where: { tenantId, fitness: { not: null }, nextDueAt: { not: null, lte: horizon } },
        take: BATCH,
      });
      const managers = await this.managersOf(records.map(r => r.userId));
      for (const r of records) {
        const due = r.nextDueAt as Date;
        const bucket = alertBucket(due.getTime() - now.getTime(), days);
        if (!bucket) continue;
        const ok = await this.emit(
          out,
          TriggerType.HS_EXAM_EXPIRING,
          'HsOccupationalRecord',
          r.id,
          `hs.exam.${r.id}.${due.getTime()}.${bucket}`,
          {
            targetUserId: r.userId,
            managerId: managers.get(r.userId),
            dueDate: due.toISOString().slice(0, 10),
            daysLeft: Math.ceil((due.getTime() - now.getTime()) / DAY),
            overdue: bucket === 'overdue',
          },
        );
        if (ok) out.exams++;
      }

      // 2) Lembrete de exame agendado (colaborador e chefia) — sem revelar o motivo.
      const soon = new Date(now.getTime() + 3 * DAY);
      const scheduled = await this.prisma.hsExamSchedule.findMany({
        where: {
          tenantId,
          status: HsExamStatus.SCHEDULED,
          reminderSentAt: null,
          scheduledAt: { gte: now, lte: soon },
        },
        take: BATCH,
      });
      const schedManagers = await this.managersOf(scheduled.map(s => s.userId));
      for (const s of scheduled) {
        const ok = await this.emit(
          out,
          TriggerType.HS_EXAM_REMINDER,
          'HsExamSchedule',
          s.id,
          `hs.exam.reminder.${s.id}.${s.scheduledAt.getTime()}`,
          {
            targetUserId: s.userId,
            managerId: schedManagers.get(s.userId),
            scheduledAt: s.scheduledAt.toISOString(),
            location: s.location ?? undefined,
          },
        );
        if (ok) {
          out.examReminders++;
          await this.prisma.hsExamSchedule.update({
            where: { id: s.id },
            data: { reminderSentAt: now },
          });
        }
      }

      // 3) EPI a expirar.
      const ppe = await this.prisma.hsPpeAssignment.findMany({
        where: {
          tenantId,
          status: HsPpeAssignmentStatus.ACTIVE,
          expiresAt: { not: null, lte: horizon },
        },
        include: { type: { select: { name: true } } },
        take: BATCH,
      });
      for (const a of ppe) {
        const due = a.expiresAt as Date;
        const bucket = alertBucket(due.getTime() - now.getTime(), days);
        if (!bucket) continue;
        const ok = await this.emit(
          out,
          TriggerType.HS_PPE_EXPIRING,
          'HsPpeAssignment',
          a.id,
          `hs.ppe.${a.id}.${due.getTime()}.${bucket}`,
          {
            targetUserId: a.userId,
            ppeName: a.type.name,
            dueDate: due.toISOString().slice(0, 10),
            overdue: bucket === 'overdue',
          },
        );
        if (ok) out.ppe++;
      }

      // 4) Stock abaixo do mínimo (uma vez por dia e item).
      const stocks = await this.prisma.hsPpeStock.findMany({
        where: { tenantId },
        include: { type: { select: { name: true } } },
      });
      const day = now.toISOString().slice(0, 10);
      for (const s of stocks.filter(x => x.quantity < x.minQuantity)) {
        const ok = await this.emit(
          out,
          TriggerType.HS_PPE_LOW_STOCK,
          'HsPpeStock',
          s.id,
          `hs.ppe.stock.${s.id}.${day}`,
          {
            ppeName: s.type.name,
            location: s.location,
            quantity: s.quantity,
            minQuantity: s.minQuantity,
          },
        );
        if (ok) out.lowStock++;
      }

      // 5) Formação a caducar/caducada.
      const rows = await this.training.complianceForTenant(tenantId, null);
      for (const r of rows) {
        for (const c of r.cells) {
          if ((c.status !== 'EXPIRING' && c.status !== 'EXPIRED') || !c.validUntil) continue;
          const bucket = alertBucket(c.validUntil.getTime() - now.getTime(), days);
          if (!bucket) continue;
          const ok = await this.emit(
            out,
            TriggerType.HS_TRAINING_EXPIRING,
            'HsTrainingRequirement',
            c.requirementId,
            `hs.training.${c.requirementId}.${r.userId}.${c.validUntil.getTime()}.${bucket}`,
            {
              targetUserId: r.userId,
              trainingName: c.name,
              dueDate: c.validUntil.toISOString().slice(0, 10),
              overdue: bucket === 'overdue',
            },
          );
          if (ok) out.training++;
          if (out.training >= BATCH) break;
        }
      }

      // 6) Ações corretivas em atraso.
      const late = await this.prisma.hsCorrectiveAction.findMany({
        where: {
          tenantId,
          status: { in: [HsActionStatus.OPEN, HsActionStatus.IN_PROGRESS] },
          dueAt: { lt: now },
          overdueNotifiedAt: null,
        },
        take: BATCH,
      });
      for (const a of late) {
        const ok = await this.emit(
          out,
          TriggerType.HS_ACTION_OVERDUE,
          'HsCorrectiveAction',
          a.id,
          `hs.action.${a.id}.${a.dueAt.getTime()}`,
          {
            assigneeId: a.responsibleId,
            title: a.title,
            dueDate: a.dueAt.toISOString().slice(0, 10),
          },
        );
        if (ok) {
          out.actions++;
          await this.prisma.hsCorrectiveAction.update({
            where: { id: a.id },
            data: { overdueNotifiedAt: now },
          });
        }
      }

      // 7) Comunicações a entidades com prazo a expirar (≤ 24 h) ou expirado.
      const pending = await this.prisma.hsIncidentNotification.findMany({
        where: {
          tenantId,
          status: HsNotificationStatus.PENDING,
          dueAt: { not: null, lte: new Date(now.getTime() + 24 * HOUR) },
        },
        include: { entity: { select: { name: true } }, incident: { select: { seq: true } } },
        take: BATCH,
      });
      for (const n of pending) {
        const due = n.dueAt as Date;
        const overdue = due.getTime() < now.getTime();
        const ok = await this.emit(
          out,
          TriggerType.HS_INCIDENT_DEADLINE,
          'HsIncidentNotification',
          n.id,
          `hs.incident.deadline.${n.id}.${due.getTime()}.${overdue ? 'overdue' : 'soon'}`,
          {
            entity: n.entity.name,
            incidentRef: `SST-${String(n.incident.seq).padStart(5, '0')}`,
            dueAt: due.toISOString(),
            overdue,
          },
        );
        if (ok) {
          out.incidents++;
          await this.prisma.hsIncidentNotification.update({
            where: { id: n.id },
            data: { alertedAt: now },
          });
        }
      }
      return out;
    } finally {
      this.running = false;
    }
  }

  private async managersOf(userIds: number[]): Promise<Map<number, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: userIds }, managerId: { not: null } },
      select: { id: true, managerId: true },
    });
    return new Map(rows.map(r => [r.id, r.managerId as number]));
  }
}
