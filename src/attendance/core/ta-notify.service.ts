// src/attendance/core/ta-notify.service.ts
// Notificações do módulo (na app) via NotificationsService. Uma falha a notificar nunca
// deve impedir a operação de negócio: tudo é try/catch e fica no log.
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';

@Injectable()
export class TaNotifyService {
  private readonly logger = new Logger(TaNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async notify(
    userIds: number[],
    title: string,
    message: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    for (const userId of [...new Set(userIds)]) {
      try {
        await this.notifications.sendToUser(userId, {
          title,
          message,
          type: 'ATTENDANCE',
          metadata,
        });
      } catch (e) {
        this.logger.warn(`Notificação não enviada a ${userId}: ${(e as Error).message}`);
      }
    }
  }

  /** Gestor directo; na falta, o chefe do departamento. */
  async managersOf(userId: number): Promise<number[]> {
    const u = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { managerId: true, department: { select: { headId: true, directManagerId: true } } },
    });
    const ids = [u?.managerId, u?.department?.headId, u?.department?.directManagerId].filter(
      (v): v is number => typeof v === 'number' && v !== userId,
    );
    return [...new Set(ids.length ? ids.slice(0, 1) : [])];
  }

  /** Utilizadores ADMIN/RH activos (destino de pedidos que precisam de RH). */
  async hrUserIds(): Promise<number[]> {
    const rows = await this.prisma.user.findMany({
      where: { active: true, role: { name: { in: ['ADMIN', 'RH'] } } },
      select: { id: true },
      take: 50,
    });
    return rows.map(r => r.id);
  }
}
