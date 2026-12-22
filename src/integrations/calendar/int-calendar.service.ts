// src/integrations/calendar/int-calendar.service.ts
// 19.8 Integração de calendário — feed ICS assinável (sincronização unidirecional INNOVA → calendário).
// O feed é um URL privado com token (guardado só como hash, revogável). Privacidade (§19.8): uma
// ausência aparece como «Ausente», nunca com o motivo nem o tipo de licença.
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { IntAuditService } from '../int-audit.service';
import { IntContextService } from '../int-context.service';
import { newToken, sha256 } from '../lib/bio';
import { buildIcs, type IcsEvent } from '../lib/ics';

const MAX_FEEDS_PER_USER = 3;
const COMPANY_FEED_ROLES = ['ADMIN', 'RH', 'DIRECTOR'];

@Injectable()
export class IntCalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
  ) {}

  async myFeeds(userId: number) {
    const tenantId = await this.ctx.tenantId();
    return this.prisma.intCalendarFeed.findMany({
      where: { tenantId, userId, revokedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, scope: true, createdAt: true, lastUsedAt: true },
    });
  }

  async createFeed(userId: number, roleName: string | undefined, scope: 'MINE' | 'COMPANY') {
    if (scope === 'COMPANY' && !COMPANY_FEED_ROLES.includes(roleName ?? '')) {
      throw new ForbiddenException(
        'O calendário da empresa não está disponível para o seu perfil.',
      );
    }
    const tenantId = await this.ctx.tenantId();
    const count = await this.prisma.intCalendarFeed.count({
      where: { tenantId, userId, revokedAt: null },
    });
    if (count >= MAX_FEEDS_PER_USER) {
      throw new BadRequestException(
        `Pode ter no máximo ${MAX_FEEDS_PER_USER} ligações ativas. Revogue uma.`,
      );
    }
    const token = newToken('ics');
    const feed = await this.prisma.intCalendarFeed.create({
      data: { tenantId, userId, scope, tokenHash: token.hash },
    });
    await this.audit.log(userId, 'CALENDAR_FEED_CREATED', INT_AUDIT.CALENDAR_FEED, feed.id, {
      scope,
    });
    // O token só é mostrado agora; o URL público é montado com ele.
    return { id: feed.id, scope, path: `/integrations/calendar/ics/${token.raw}` };
  }

  async revokeFeed(userId: number, id: string) {
    const tenantId = await this.ctx.tenantId();
    const feed = await this.prisma.intCalendarFeed.findFirst({
      where: { id, tenantId, userId, revokedAt: null },
    });
    if (!feed) throw new NotFoundException('Ligação não encontrada.');
    await this.prisma.intCalendarFeed.update({ where: { id }, data: { revokedAt: new Date() } });
    await this.audit.log(userId, 'CALENDAR_FEED_REVOKED', INT_AUDIT.CALENDAR_FEED, id);
    return { revoked: true };
  }

  /** Resumo para a aba (administração): feeds ativos e utilizadores ligados. */
  async summary() {
    const tenantId = await this.ctx.tenantId();
    const [active, users, recent] = await Promise.all([
      this.prisma.intCalendarFeed.count({ where: { tenantId, revokedAt: null } }),
      this.prisma.intCalendarFeed.groupBy({ by: ['userId'], where: { tenantId, revokedAt: null } }),
      this.prisma.intCalendarFeed.count({
        where: {
          tenantId,
          revokedAt: null,
          lastUsedAt: { gte: new Date(Date.now() - 7 * 24 * 3600 * 1000) },
        },
      }),
    ]);
    return { activeFeeds: active, users: users.length, usedLast7Days: recent };
  }

  /** Conteúdo ICS — endpoint público; o token é a única credencial. */
  async render(rawToken: string): Promise<string> {
    const feed = await this.prisma.intCalendarFeed.findUnique({
      where: { tokenHash: sha256(rawToken) },
    });
    if (!feed || feed.revokedAt) throw new NotFoundException('Calendário não encontrado.');
    await this.prisma.intCalendarFeed
      .update({ where: { id: feed.id }, data: { lastUsedAt: new Date() } })
      .catch((): void => undefined);

    const from = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const to = new Date(Date.now() + 365 * 24 * 3600 * 1000);
    const events: IcsEvent[] = [];

    const eventWhere =
      feed.scope === 'COMPANY'
        ? {
            status: { in: ['PUBLISHED', 'LIVE'] as ('PUBLISHED' | 'LIVE')[] },
            visibility: { not: 'RESTRICTED' as const },
          }
        : {
            status: { in: ['PUBLISHED', 'LIVE'] as ('PUBLISHED' | 'LIVE')[] },
            participants: { some: { userId: feed.userId, status: { not: 'CANCELLED' as never } } },
          };
    const evs = await this.prisma.event.findMany({
      where: { ...eventWhere, endAt: { gte: from }, startAt: { lte: to } },
      orderBy: { startAt: 'asc' },
      take: 500,
      select: { id: true, title: true, startAt: true, endAt: true, location: true },
    });
    for (const e of evs) {
      events.push({
        uid: `event-${e.id}@innova`,
        title: e.title,
        start: e.startAt,
        end: e.endAt,
        location: e.location,
      });
    }
    if (feed.scope === 'MINE') {
      const leaves = await this.prisma.leaveRequest.findMany({
        where: {
          userId: feed.userId,
          status: 'APPROVED',
          endDate: { gte: from },
          startDate: { lte: to },
        },
        select: { id: true, startDate: true, endDate: true },
        take: 200,
      });
      for (const l of leaves) {
        events.push({
          uid: `leave-${l.id}@innova`,
          title: 'Ausente', // nunca o motivo nem o tipo
          start: l.startDate,
          end: l.endDate,
          allDay: true,
        });
      }
    }
    return buildIcs(
      feed.scope === 'COMPANY' ? 'INNOVA — Empresa' : 'INNOVA — O meu calendário',
      events,
    );
  }
}
