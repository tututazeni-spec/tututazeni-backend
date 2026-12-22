// src/integrations/int-notify.service.ts
// Alerta os administradores (ADMIN ativos) de falhas de integração, reutilizando o serviço de
// notificações existente. Nunca lança: um alerta falhado não pode derrubar a integração (§1.10).
// O NotificationsService resolve-se só no momento do envio (ModuleRef): injetá-lo no construtor
// fecha um ciclo MailService → MAIL_CHANNEL → IntEmailService → … → NotificationsService → MailService.
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class IntNotifyService {
  private readonly logger = new Logger(IntNotifyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {}

  async admins(title: string, message: string, roles: string[] = ['ADMIN']): Promise<void> {
    try {
      const notifications = this.moduleRef.get(NotificationsService, { strict: false });
      const users = await this.prisma.user.findMany({
        where: { active: true, role: { name: { in: roles } } },
        select: { id: true },
        take: 20,
      });
      await Promise.all(
        users.map(u =>
          notifications.sendToUser(u.id, {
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
