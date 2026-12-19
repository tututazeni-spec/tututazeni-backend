// src/labour-relations/disciplinary/lr-deadline-reminders.service.ts
// Lembretes de prazo dos processos disciplinares via Automação (docs §1.4). Este serviço só EMITE
// eventos (`labour.deadline_approaching` / `labour.deadline_overdue`); quem os recebe e como
// notifica é decidido pelas regras da Automação (há modelos prontos em Automação › Modelos).
// O evento leva só referência do processo, tipo e data do prazo e ids de destinatários — nunca
// factos nem nomes. É idempotente: cada prazo gera no máximo um aviso «a terminar» e um «ultrapassado»
// por data-limite (`eventId` inclui a data; prorrogar o prazo repõe os avisos).
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  LrCaseRole,
  LrCaseType,
  LrDeadlineKind,
  LrDisciplinaryDeadline,
  LrDisciplinaryStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AutomationService } from '../../automation/automation.service';
import { TriggerType } from '../../automation/automation.dto';
import { LrSettingsService } from '../settings/lr-settings.service';
import { LrAuditService } from '../lr-audit.service';
import { LR_AUDIT } from '../lr.constants';
import { caseRef } from './lr-disciplinary.service';
import { formatDate } from './lr-document-templates';

const DAY_MS = 86_400_000;

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'erro desconhecido');
const BATCH = 500;

export const DEADLINE_LABEL: Record<LrDeadlineKind, string> = {
  PRELIMINARY: 'Análise preliminar',
  CHARGE_RESPONSE: 'Resposta à nota de culpa',
  DECISION: 'Decisão',
  APPEAL: 'Recurso',
  PRESCRIPTION: 'Prescrição',
};

/** Tipos de prazo em que o colaborador visado também tem de ser avisado (defesa e recurso). */
const PARTY_KINDS: readonly LrDeadlineKind[] = [
  LrDeadlineKind.CHARGE_RESPONSE,
  LrDeadlineKind.APPEAL,
];

export interface ReminderRun {
  approaching: number;
  overdue: number;
  failed: number;
}

@Injectable()
export class LrDeadlineRemindersService {
  private readonly logger = new Logger(LrDeadlineRemindersService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: LrSettingsService,
    private readonly automation: AutomationService,
    private readonly audit: LrAuditService,
  ) {}

  /** Todos os dias às 07:00. */
  @Cron('0 7 * * *')
  async daily(): Promise<void> {
    try {
      await this.run();
    } catch (e) {
      this.logger.error({
        action: 'LR_DEADLINE_REMINDERS',
        err: { message: errorMessage(e) },
        msg: 'Falha ao enviar lembretes de prazos disciplinares',
      });
    }
  }

  async run(now = new Date(), actorId?: number): Promise<ReminderRun> {
    if (this.running) return { approaching: 0, overdue: 0, failed: 0 };
    this.running = true;
    try {
      const tenantId = await this.settings.resolveTenantId();
      const cfg = await this.settings.get(tenantId);
      const horizon = new Date(now.getTime() + cfg.reminderDaysBeforeDue * DAY_MS);
      const open: Prisma.LrDisciplinaryDeadlineWhereInput = {
        doneAt: null,
        pausedAt: null,
        case: {
          tenantId,
          status: {
            notIn: [
              LrDisciplinaryStatus.CLOSED,
              LrDisciplinaryStatus.ARCHIVED,
              LrDisciplinaryStatus.VOIDED,
            ],
          },
        },
      };
      const rows = await this.prisma.lrDisciplinaryDeadline.findMany({
        where: {
          ...open,
          OR: [
            { overdueNotifiedAt: null, dueAt: { lt: now } },
            { reminderSentAt: null, dueAt: { gte: now, lte: horizon } },
          ],
        },
        include: { case: true },
        orderBy: { dueAt: 'asc' },
        take: BATCH,
      });

      const out: ReminderRun = { approaching: 0, overdue: 0, failed: 0 };
      for (const d of rows) {
        const overdue = d.dueAt.getTime() < now.getTime();
        try {
          await this.emit(d, d.case, overdue, now);
          if (overdue) out.overdue++;
          else out.approaching++;
        } catch (e) {
          out.failed++;
          this.logger.warn({
            action: 'LR_DEADLINE_REMINDER_EMIT',
            deadlineId: d.id,
            err: { message: errorMessage(e) },
            msg: 'Evento de lembrete não emitido; volta a tentar na próxima execução',
          });
        }
      }
      if (rows.length && actorId) {
        await this.audit.log(actorId, 'EXECUTE', LR_AUDIT.DISCIPLINARY, 'reminders', { ...out });
      }
      return out;
    } finally {
      this.running = false;
    }
  }

  private async emit(
    d: LrDisciplinaryDeadline,
    c: {
      id: string;
      tenantId: string;
      seq: number;
      employeeId: number;
      instructorId: number | null;
      decisionMakerId: number | null;
    },
    overdue: boolean,
    now: Date,
  ): Promise<void> {
    const owner = await this.prisma.lrCaseAccess.findFirst({
      where: {
        tenantId: c.tenantId,
        caseType: LrCaseType.DISCIPLINARY,
        caseId: c.id,
        role: LrCaseRole.OWNER,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'asc' },
      select: { userId: true },
    });
    const kindKey = overdue ? 'overdue' : 'approaching';
    // Sem `userId` no evento: assim a Automação nunca recorre a um destinatário por omissão.
    await this.automation.triggerEvent({
      event: overdue
        ? TriggerType.LABOUR_DEADLINE_OVERDUE
        : TriggerType.LABOUR_DEADLINE_APPROACHING,
      module: 'LABOUR_RELATIONS',
      recordType: 'LrDisciplinaryDeadline',
      recordId: d.id,
      eventId: `lr.deadline.${kindKey}:${d.id}:${d.dueAt.getTime()}`,
      payload: {
        caseReference: caseRef(c.seq),
        deadlineKind: d.kind,
        deadlineLabel: DEADLINE_LABEL[d.kind],
        dueAt: d.dueAt.toISOString(),
        dueDate: formatDate(d.dueAt),
        daysLeft: Math.max(0, Math.ceil((d.dueAt.getTime() - now.getTime()) / DAY_MS)),
        ownerId: owner?.userId,
        assigneeId: c.instructorId ?? undefined,
        responsibleId: c.decisionMakerId ?? undefined,
        // Só nos prazos de defesa e de recurso o colaborador visado também é avisado.
        targetUserId: PARTY_KINDS.includes(d.kind) ? c.employeeId : undefined,
      },
    });
    await this.prisma.lrDisciplinaryDeadline.update({
      where: { id: d.id },
      data: overdue
        ? { overdueNotifiedAt: now, reminderSentAt: d.reminderSentAt ?? now }
        : { reminderSentAt: now },
    });
  }
}
