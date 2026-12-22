// src/integrations/int-notify.service.ts
// Alerta os administradores (ADMIN/RH ativos) de falhas de integração, reutilizando o serviço de
// notificações existente. Nunca lança: um alerta falhado não pode derrubar a integração (§1.10).
import { Injectable, Logger } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class IntNotifyService {
  private readonly logger = new Logger(IntNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async admins(title: string, message: string, roles: string[] = ['ADMIN']): Promise<void> {
    try {
      const users = await this.prisma.user.findMany({
        where: { active: true, role: { name: { in: roles } } },
        select: { id: true },
        take: 20,
      });
      await Promise.all(
        users.map(u =>
          this.notifications.sendToUser(u.id, {
            title,
            message: message.slice(0, 480),
            type: 'INTEGRATION_ALERT',
          }),
        ),
      );
    } catch (e) {
      this.logger.warn(
        `Alerta de integração não enviado: ${e instanceof Error ? e.message : 'erro'}`,
      );
    }
  }
}
