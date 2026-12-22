import { swallow } from '../common/logging/swallow';
import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer';
import { sanitizeForLog } from '../common/logging/sanitize';
import { IntegrationSettingsService } from '../settings/integration-settings.service';
import { EmailSettingsService } from '../settings/email-settings.service';
import { MAIL_CHANNEL, type MailChannel } from './mail-channel';

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const errMsg = (e: unknown) =>
  e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e);

@Injectable()
export class MailService implements OnModuleInit {
  private readonly logger = new Logger(MailService.name);
  private transporter: nodemailer.Transporter | null = null;
  private dbTransport: {
    at: number;
    key: string;
    transporter: nodemailer.Transporter | null;
    from?: string;
  } | null = null;

  // Definições §6: o SMTP guardado nas definições tem prioridade sobre as variáveis de ambiente.
  // Definições §12: templates e assinatura, com fallback para o texto fixo abaixo.
  constructor(
    @Optional() private readonly orgIntegrations?: IntegrationSettingsService,
    @Optional() private readonly emailSettings?: EmailSettingsService,
    // Módulo 19.7: conector de e-mail configurado em Integrações (opcional).
    @Optional() @Inject(MAIL_CHANNEL) private readonly channel?: MailChannel,
  ) {}

  private async resolveTransport(): Promise<{
    transporter: nodemailer.Transporter | null;
    from?: string;
  }> {
    if (this.orgIntegrations) {
      // Cache curto: evita reconstruir o transporter a cada email.
      if (this.dbTransport && Date.now() - this.dbTransport.at < 30_000) return this.dbTransport;
      const cfg = await this.orgIntegrations
        .getSmtp()
        .catch(
          swallow('mail.service', 'operação auxiliar falhou — a usar valor por omissão', null),
        );
      if (cfg) {
        const key = JSON.stringify(cfg);
        const reuse = this.dbTransport?.key === key ? this.dbTransport.transporter : null;
        this.dbTransport = {
          at: Date.now(),
          key,
          from: cfg.from,
          transporter:
            reuse ??
            nodemailer.createTransport({
              host: cfg.host,
              port: cfg.port,
              secure: cfg.secure,
              auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
            }),
        };
        return this.dbTransport;
      }
      this.dbTransport = null;
    }
    return { transporter: this.transporter };
  }

  /** Há um transporte SMTP utilizável (variáveis de ambiente ou definições da organização)? */
  async isConfigured(): Promise<boolean> {
    const { transporter } = await this.resolveTransport();
    return transporter !== null;
  }

  onModuleInit(): void {
    const host = process.env.SMTP_HOST;
    if (!host) {
      this.logger.warn('SMTP_HOST não definido — emails não serão enviados');
      return;
    }
    this.transporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }

  async sendPasswordReset(email: string, token: string): Promise<void> {
    const resetLink = `${process.env.APP_URL ?? ''}/auth/reset-password?token=${token}`;
    const rendered = await this.emailSettings
      ?.render('PASSWORD_RESET', { resetLink })
      .catch(swallow('mail.service', 'operação auxiliar falhou — a usar valor por omissão', null));
    await this.send({
      to: email,
      subject: rendered?.subject ?? 'INNOVA — Recuperação de password',
      text:
        rendered?.text ??
        [
          'Recebemos um pedido de recuperação de password.',
          '',
          `Use este link para redefinir a sua password: ${resetLink}`,
          '',
          'Se não solicitou este pedido, ignore este email.',
          '',
          '-- Sistema INNOVA',
        ].join('\n'),
    });
  }

  async sendUserInvite(
    email: string,
    fullName: string,
    setupToken: string,
    expiryDays?: number,
  ): Promise<void> {
    const setupLink = `${process.env.APP_URL ?? ''}/auth/reset-password?token=${setupToken}`;
    const rendered = await this.emailSettings
      ?.render('USER_INVITE', { fullName, email, setupLink, expiryDays: expiryDays ?? '' })
      .catch(swallow('mail.service', 'operação auxiliar falhou — a usar valor por omissão', null));
    await this.send({
      to: email,
      subject: rendered?.subject ?? 'Bem-vindo ao INNOVA — acesso à sua conta',
      text:
        rendered?.text ??
        [
          `Olá ${fullName},`,
          '',
          'A sua conta foi criada no sistema INNOVA.',
          `Email: ${email}`,
          '',
          `Defina a sua password através deste link (uso único): ${setupLink}`,
          ...(expiryDays ? [`Este convite é válido por ${expiryDays} dias.`] : []),
          '',
          '-- Sistema INNOVA',
        ].join('\n'),
    });
  }

  async sendLoginCode(
    email: string,
    fullName: string,
    code: string,
    purpose: 'LOGIN' | 'NEW_DEVICE',
  ): Promise<void> {
    await this.send({
      to: email,
      subject: 'O seu código de acesso — INNOVA',
      text: [
        `Olá ${fullName},`,
        '',
        `O seu código de acesso é: ${code}`,
        'É válido durante 10 minutos e só pode ser usado uma vez.',
        ...(purpose === 'NEW_DEVICE'
          ? ['', 'Este pedido veio de um dispositivo novo. Se não foi você, não partilhe o código.']
          : []),
        '',
        'Se não tentou iniciar sessão, ignore este email.',
        '',
        '-- Sistema INNOVA',
      ].join('\n'),
    });
  }

  async sendNewDeviceAlert(email: string, fullName: string, userAgent?: string): Promise<void> {
    await this.send({
      to: email,
      subject: 'Novo dispositivo registado na sua conta — INNOVA',
      text: [
        `Olá ${fullName},`,
        '',
        'Um novo dispositivo foi registado na sua conta de instrutor e o anterior deixou de ser confiável.',
        ...(userAgent ? [`Dispositivo: ${userAgent}`] : []),
        '',
        'Se não foi você, contacte já o administrador.',
        '',
        '-- Sistema INNOVA',
      ].join('\n'),
    });
  }

  async sendInstructorInvite(
    email: string,
    fullName: string,
    token: string,
    accessDays: number,
  ): Promise<void> {
    // A página é do frontend: FRONTEND_URL (primeiro valor se houver vários), senão APP_URL.
    const base = (
      process.env.FRONTEND_URL?.split(',')[0]?.trim() ||
      process.env.APP_URL ||
      ''
    ).replace(/\/+$/, '');
    const link = `${base}/auth/instructor-invite?token=${token}`;
    await this.send({
      to: email,
      subject: 'Convite de instrutor — INNOVA',
      text: [
        `Olá ${fullName},`,
        '',
        'Foi convidado(a) para dar formação na plataforma INNOVA.',
        `Defina a sua palavra-passe através deste link (uso único, válido por 72 horas): ${link}`,
        `O seu acesso fica ativo durante ${accessDays} dias.`,
        '',
        'Se não esperava este convite, ignore este email.',
        '',
        '-- Sistema INNOVA',
      ].join('\n'),
    });
  }

  /** Envio genérico (ex: canal "email" de notificações/automação) — as duas
   *  acima ficam com o template próprio por já terem consumidores fixos. */
  async sendNotification(to: string, subject: string, text: string): Promise<void> {
    await this.send({ to, subject, text });
  }

  /**
   * E-mail de certificado: leva só a ligação de verificação (a página pública mostra
   * os dados e permite descarregar o PDF). Nunca anexa o PDF.
   */
  async sendCertificateLink(
    to: string,
    fullName: string,
    title: string,
    verifyUrl: string,
  ): Promise<void> {
    const text = [
      `Olá ${fullName},`,
      '',
      `O seu certificado "${title}" está disponível.`,
      'Para o ver e descarregar, abra esta ligação:',
      verifyUrl,
      '',
      '-- Sistema INNOVA',
    ].join('\n');
    const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0F1F3D">
  <div style="background:#0F1F3D;padding:20px 24px;border-bottom:4px solid #D4A017">
    <span style="color:#fff;font-size:20px;font-weight:bold">INNOVA</span>
  </div>
  <div style="padding:24px">
    <p>Olá ${escapeHtml(fullName)},</p>
    <p>O seu certificado <strong>${escapeHtml(title)}</strong> está disponível.</p>
    <p style="margin:28px 0"><a href="${escapeHtml(verifyUrl)}" style="background:#0F1F3D;color:#fff;padding:12px 24px;border-radius:6px;text-decoration:none;font-weight:bold;border-bottom:3px solid #D4A017">Ver e descarregar o meu certificado</a></p>
    <p style="font-size:13px;color:#555">Se o botão não funcionar, copie esta ligação para o navegador:<br>${escapeHtml(verifyUrl)}</p>
  </div>
</div>`;
    await this.send({
      to,
      subject: `O seu certificado: ${title}`,
      text,
      html,
    });
  }

  private async send(options: Mail.Options): Promise<void> {
    if (this.channel && typeof options.subject === 'string') {
      const to = (Array.isArray(options.to) ? options.to : [options.to]).filter(
        (t): t is string => typeof t === 'string',
      );
      const handled =
        to.length > 0 &&
        (await this.channel
          .trySend({
            to,
            subject: options.subject,
            text: typeof options.text === 'string' ? options.text : undefined,
            html: typeof options.html === 'string' ? options.html : undefined,
          })
          .catch(() => false));
      if (handled) return;
    }
    const { transporter, from } = await this.resolveTransport();
    if (!transporter) {
      this.logger.warn({
        to: sanitizeForLog(options.to),
        subject: sanitizeForLog(options.subject),
        msg: 'Email não enviado — SMTP não configurado',
      });
      return;
    }
    try {
      const info = await transporter.sendMail({
        from: from ?? process.env.SMTP_FROM ?? 'INNOVA <noreply@innova.ao>',
        ...options,
      });
      // Resultado de cada envio, para diagnóstico de entrega (ID atribuído pelo servidor SMTP).
      this.logger.log({
        to: sanitizeForLog(options.to),
        subject: sanitizeForLog(options.subject),
        messageId: sanitizeForLog(info?.messageId),
        accepted: info?.accepted?.length ?? 0,
        rejected: info?.rejected?.length ?? 0,
        msg: 'Email enviado',
      });
    } catch (err: unknown) {
      this.logger.error({
        to: sanitizeForLog(options.to),
        subject: sanitizeForLog(options.subject),
        err: { message: errMsg(err) },
        msg: 'Falha ao enviar email via SMTP',
      });
      throw err;
    }
  }
}
