// Executa os agendamentos da Central de Relatórios. Nunca anexa dados: avisa o
// autor e envia uma ligação (só abre com sessão e permissões) aos destinatários
// que são utilizadores activos.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ScheduleFrequency } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { MailService } from '../mail/mail.service';
import { ADMIN_RH_LEADERSHIP_ROLES } from '../auth/enums/role-groups';

const MONTHS: Partial<Record<ScheduleFrequency, number>> = {
  MONTHLY: 1,
  QUARTERLY: 3,
};
const DAYS: Partial<Record<ScheduleFrequency, number>> = { DAILY: 1, WEEKLY: 7 };

/** Próxima execução depois de `last` (ou a data de início); `null` = não volta a correr. */
export function nextRun(frequency: ScheduleFrequency, start: Date, last: Date | null): Date | null {
  if (!last) return start;
  if (frequency === 'ONCE') return null;
  const next = new Date(last);
  const days = DAYS[frequency];
  if (days) next.setUTCDate(next.getUTCDate() + days);
  else {
    const day = next.getUTCDate();
    next.setUTCDate(1);
    next.setUTCMonth(next.getUTCMonth() + (MONTHS[frequency] ?? 1));
    const end = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
    next.setUTCDate(Math.min(day, end));
  }
  return next;
}

@Injectable()
export class ReportScheduleRunner {
  private readonly logger = new Logger(ReportScheduleRunner.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailService,
  ) {}

  @Cron('0 * * * *')
  async runDue(now = new Date()) {
    const schedules = await this.prisma.reportSchedule.findMany({
      where: {
        active: true,
        startDate: { lte: now },
        OR: [{ endDate: null }, { endDate: { gte: now } }],
      },
      include: {
        savedReport: { select: { name: true } },
        createdBy: { select: { active: true, role: { select: { name: true } } } },
      },
    });
    let processed = 0;
    for (const s of schedules) {
      const due = nextRun(s.frequency, s.startDate, s.lastRunAt);
      if (!due || due > now) continue;
      // Quem deixou de ter acesso aos relatórios deixa de os receber.
      const role = s.createdBy.role?.name ?? '';
      if (!s.createdBy.active || !ADMIN_RH_LEADERSHIP_ROLES.map(String).includes(role)) continue;
      // Reclamação atómica: só uma instância avança o lastRunAt e executa.
      const claim = await this.prisma.reportSchedule.updateMany({
        where: { id: s.id, active: true, lastRunAt: s.lastRunAt },
        data: { lastRunAt: now },
      });
      if (claim.count !== 1) continue;
      processed++;
      await this.deliver(s.createdById, s.savedReport.name, s.recipients).catch((e: unknown) =>
        this.logger.error({
          action: 'REPORT_SCHEDULE_RUN',
          scheduleId: s.id,
          err: { message: e instanceof Error ? e.message : String(e) },
          msg: 'Falha na entrega do relatório agendado',
        }),
      );
    }
    return { processed };
  }

  private async deliver(authorId: number, name: string, recipients: string[]) {
    const link = `${process.env.FRONTEND_URL ?? ''}/reports`;
    await this.notifications.sendToUser(authorId, {
      title: 'Relatório agendado disponível',
      message: `O relatório "${name}" está pronto a consultar na Central de Relatórios.`,
      type: 'SCHEDULED_REPORT',
      metadata: { link: '/reports' },
    });
    if (!recipients.length) return;
    const users = await this.prisma.read.user.findMany({
      where: { email: { in: recipients }, active: true },
      select: { email: true },
    });
    for (const u of users) {
      await this.mail.sendNotification(
        u.email,
        `Relatório agendado: ${name}`,
        `O relatório "${name}" está disponível. Inicie sessão para o consultar: ${link}`,
      );
    }
  }
}
