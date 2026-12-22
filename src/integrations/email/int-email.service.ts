// src/integrations/email/int-email.service.ts
// 19.7 Integração de e-mail. O MailService existente delega aqui (token MAIL_CHANNEL) só quando há
// um conector de e-mail ativo; sem conector, ou se o fornecedor falhar, mantém-se o SMTP anterior
// (§19.7 e §1.10). Limite diário, lista de supressão e histórico por empresa.
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import type { MailChannel, MailChannelMessage } from '../../mail/mail-channel';
import { PrismaService } from '../../prisma/prisma.service';
import { INT_AUDIT } from '../int.constants';
import { PageQueryDto, SuppressionDto } from '../int.dto';
import { IntAuditService } from '../int-audit.service';
import { paged } from '../lib/paged';
import { IntContextService } from '../int-context.service';
import { IntConnectorsService, type OpenConnector } from '../connectors/int-connectors.service';
import { safeFetch } from '../lib/net-guard';
import { scrub } from '../lib/vault';

const addr = (from: string): { name?: string; email: string } => {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  return m ? { name: m[1] || undefined, email: m[2] } : { email: from.trim() };
};

@Injectable()
export class IntEmailService implements MailChannel {
  private readonly logger = new Logger(IntEmailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: IntContextService,
    private readonly audit: IntAuditService,
    private readonly connectors: IntConnectorsService,
  ) {}

  // ─── Canal usado pelo MailService ──────────────────────────────────────
  async trySend(message: MailChannelMessage): Promise<boolean> {
    const connector = await this.connectors.getActive('EMAIL').catch((): null => null);
    if (!connector) return false;
    const tenantId = await this.ctx.tenantId();
    const suppressed = await this.prisma.intEmailSuppression.findMany({
      where: { tenantId, email: { in: message.to.map(t => t.toLowerCase()) } },
      select: { email: true },
    });
    const blocked = new Set(suppressed.map(s => s.email));
    const recipients = message.to.filter(t => !blocked.has(t.toLowerCase()));
    for (const t of message.to.filter(t => blocked.has(t.toLowerCase()))) {
      await this.log(tenantId, connector, t, message.subject, 'SUPPRESSED');
    }
    if (recipients.length === 0) return true;

    const limit = Number(connector.config.dailyLimit ?? 0);
    if (limit > 0 && (await this.sentToday(tenantId)) + recipients.length > limit) {
      await this.log(
        tenantId,
        connector,
        recipients.join(', '),
        message.subject,
        'FAILED',
        'Limite diário atingido',
      );
      return false; // cai para o SMTP normal: mensagens críticas (recuperação de acesso) não se perdem
    }
    try {
      await this.deliver(connector, { ...message, to: recipients });
      for (const t of recipients) await this.log(tenantId, connector, t, message.subject, 'SENT');
      await this.connectors.recordSuccess(connector.id);
      return true;
    } catch (e) {
      const msg = scrub(e instanceof Error ? e.message : 'erro', connector.secrets);
      this.logger.warn(`Conector de e-mail «${connector.name}» falhou: ${msg}`);
      for (const t of recipients)
        await this.log(tenantId, connector, t, message.subject, 'FAILED', msg);
      await this.connectors.recordFailure(connector.id, msg);
      return false;
    }
  }

  private async sentToday(tenantId: string): Promise<number> {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return this.prisma.intEmailLog.count({
      where: { tenantId, status: 'SENT', createdAt: { gte: start } },
    });
  }

  private async log(
    tenantId: string,
    c: OpenConnector,
    to: string,
    subject: string,
    status: string,
    error?: string,
  ) {
    await this.prisma.intEmailLog
      .create({
        data: {
          tenantId,
          connectorId: c.id,
          provider: c.code,
          toAddress: to.slice(0, 200),
          subject: subject.slice(0, 200),
          status,
          error: error?.slice(0, 300) ?? null,
        },
      })
      .catch((): void => undefined);
  }

  private async deliver(c: OpenConnector, m: MailChannelMessage): Promise<void> {
    const from = String(c.config.from ?? '');
    if (!from) throw new Error('Remetente não configurado.');
    switch (c.code) {
      case 'email.smtp': {
        const t = nodemailer.createTransport({
          host: String(c.config.host),
          port: Number(c.config.port),
          secure: c.config.secure === true,
          connectionTimeout: 10_000,
          socketTimeout: 15_000,
          auth: c.config.user
            ? { user: String(c.config.user), pass: c.secrets.password ?? '' }
            : undefined,
        });
        await t.sendMail({ from, to: m.to, subject: m.subject, text: m.text, html: m.html });
        return;
      }
      case 'email.resend': {
        const res = await safeFetch(
          'https://api.resend.com/emails',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${c.secrets.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from,
              to: m.to,
              subject: m.subject,
              text: m.text,
              html: m.html,
            }),
          },
          15_000,
        );
        if (!res.ok) throw new Error(`Resend respondeu HTTP ${res.status}`);
        return;
      }
      case 'email.sendgrid': {
        const f = addr(from);
        const content = [
          ...(m.text ? [{ type: 'text/plain', value: m.text }] : []),
          ...(m.html ? [{ type: 'text/html', value: m.html }] : []),
        ];
        const res = await safeFetch(
          'https://api.sendgrid.com/v3/mail/send',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${c.secrets.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              personalizations: [{ to: m.to.map(email => ({ email })) }],
              from: f,
              subject: m.subject,
              content: content.length ? content : [{ type: 'text/plain', value: ' ' }],
            }),
          },
          15_000,
        );
        if (!res.ok) throw new Error(`SendGrid respondeu HTTP ${res.status}`);
        return;
      }
      default:
        throw new Error('Fornecedor de e-mail não suportado.');
    }
  }

  // ─── API da aba ────────────────────────────────────────────────────────
  async testSend(userId: number, connectorId: string, to: string) {
    const c = await this.connectors.open(connectorId);
    if (c.category !== 'EMAIL') throw new BadRequestException('O conector não é de e-mail.');
    const tenantId = await this.ctx.tenantId();
    const subject = 'INNOVA — e-mail de teste';
    try {
      await this.deliver(c, {
        to: [to],
        subject,
        text: 'Este é um e-mail de teste enviado pelas Integrações do INNOVA. Se o recebeu, o canal está a funcionar.',
      });
      await this.log(tenantId, c, to, subject, 'SENT');
      await this.audit.log(userId, 'EMAIL_TEST_SENT', INT_AUDIT.EMAIL, connectorId);
      return { ok: true, message: 'E-mail de teste enviado.' };
    } catch (e) {
      const msg = scrub(e instanceof Error ? e.message : 'erro', c.secrets);
      await this.log(tenantId, c, to, subject, 'FAILED', msg);
      return { ok: false, message: msg };
    }
  }

  async history(q: PageQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 25;
    const [items, total] = await Promise.all([
      this.prisma.intEmailLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intEmailLog.count({ where: { tenantId } }),
    ]);
    return paged(items, total, page, limit);
  }

  async summary() {
    const tenantId = await this.ctx.tenantId();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const [sentToday, failedToday, suppressed, active] = await Promise.all([
      this.prisma.intEmailLog.count({
        where: { tenantId, status: 'SENT', createdAt: { gte: start } },
      }),
      this.prisma.intEmailLog.count({
        where: { tenantId, status: 'FAILED', createdAt: { gte: start } },
      }),
      this.prisma.intEmailSuppression.count({ where: { tenantId } }),
      this.connectors.getActive('EMAIL').catch((): null => null),
    ]);
    const from = active ? String(active.config.from ?? '') : '';
    const domain = from.split('@')[1]?.replace(/>$/, '') ?? null;
    return {
      activeConnector: active ? { id: active.id, name: active.name, code: active.code } : null,
      sentToday,
      failedToday,
      suppressed,
      dailyLimit: active ? Number(active.config.dailyLimit ?? 0) || null : null,
      dnsHints: domain
        ? [
            {
              type: 'TXT',
              host: domain,
              purpose: 'SPF',
              example: 'v=spf1 include:<fornecedor> ~all',
            },
            {
              type: 'TXT',
              host: `<seletor>._domainkey.${domain}`,
              purpose: 'DKIM',
              example: 'Chave pública fornecida pelo fornecedor',
            },
            {
              type: 'TXT',
              host: `_dmarc.${domain}`,
              purpose: 'DMARC',
              example: `v=DMARC1; p=none; rua=mailto:dmarc@${domain}`,
            },
          ]
        : [],
    };
  }

  async suppressions(q: PageQueryDto) {
    const tenantId = await this.ctx.tenantId();
    const page = q.page ?? 1;
    const limit = q.limit ?? 50;
    const [items, total] = await Promise.all([
      this.prisma.intEmailSuppression.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.intEmailSuppression.count({ where: { tenantId } }),
    ]);
    return paged(items, total, page, limit);
  }

  async suppress(userId: number, dto: SuppressionDto) {
    const tenantId = await this.ctx.tenantId();
    const email = dto.email.trim().toLowerCase();
    const row = await this.prisma.intEmailSuppression.upsert({
      where: { tenantId_email: { tenantId, email } },
      create: { tenantId, email, reason: dto.reason ?? 'MANUAL' },
      update: { reason: dto.reason ?? 'MANUAL' },
    });
    await this.audit.log(userId, 'EMAIL_SUPPRESSED', INT_AUDIT.EMAIL, row.id);
    return row;
  }

  async unsuppress(userId: number, id: string) {
    const tenantId = await this.ctx.tenantId();
    const row = await this.prisma.intEmailSuppression.findFirst({ where: { id, tenantId } });
    if (!row) throw new NotFoundException('Endereço não encontrado na lista de supressão.');
    await this.prisma.intEmailSuppression.delete({ where: { id } });
    await this.audit.log(userId, 'EMAIL_UNSUPPRESSED', INT_AUDIT.EMAIL, id);
    return { deleted: true };
  }

  /** Retenção dos logs de envio (90 dias). */
  async purge(): Promise<number> {
    const r = await this.prisma.intEmailLog.deleteMany({
      where: {
        createdAt: { lt: new Date(Date.now() - 90 * 24 * 3600 * 1000) },
      } as Prisma.IntEmailLogWhereInput,
    });
    return r.count;
  }
}
