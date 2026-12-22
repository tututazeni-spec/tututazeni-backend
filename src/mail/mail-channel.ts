// src/mail/mail-channel.ts
// Ponto de extensão do MailService (módulo 19.7): se existir um conector de e-mail ativo, o envio
// passa por ele; senão (ou se falhar) mantém-se o comportamento anterior (SMTP das definições/env).
export const MAIL_CHANNEL = Symbol('MAIL_CHANNEL');

export interface MailChannelMessage {
  to: string[];
  subject: string;
  text?: string;
  html?: string;
}

export interface MailChannel {
  /** true = a mensagem foi tratada pelo conector (enviada ou suprimida); false = usar o SMTP normal. */
  trySend(message: MailChannelMessage): Promise<boolean>;
}
