// src/integrations/connectors/int-connector.tester.ts
// «Testar ligação» (§19.4). Conectores de ficheiro validam a configuração; os de rede fazem uma
// chamada leve ao fornecedor, sempre com proteção SSRF e tempo limite.
import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { assertSafeUrl, safeFetch } from '../lib/net-guard';
import { isValidIban } from '../lib/iban';
import type { ConnectorCatalogEntry } from '../int.constants';
import type { SecretMap } from '../lib/vault';

export interface TestResult {
  ok: boolean;
  message: string;
}

@Injectable()
export class IntConnectorTester {
  async run(
    entry: ConnectorCatalogEntry,
    config: Record<string, unknown>,
    secrets: SecretMap,
  ): Promise<TestResult> {
    const missing = entry.fields
      .filter(f => f.required)
      .filter(f =>
        f.secret ? !secrets[f.key] : config[f.key] === undefined || config[f.key] === '',
      )
      .map(f => f.label);
    if (missing.length > 0) {
      return { ok: false, message: `Campos em falta: ${missing.join(', ')}.` };
    }
    try {
      switch (entry.code) {
        case 'erp.api':
          return await this.http(String(config.baseUrl), {
            Authorization: `Bearer ${secrets.token}`,
          });
        case 'bank.file':
          return isValidIban(String(config.debitIban))
            ? { ok: true, message: 'Configuração válida.' }
            : { ok: false, message: 'O IBAN da conta ordenante é inválido.' };
        case 'email.smtp':
          return await this.smtp(config, secrets);
        case 'email.resend':
          return await this.http('https://api.resend.com/domains', {
            Authorization: `Bearer ${secrets.apiKey}`,
          });
        case 'email.sendgrid':
          return await this.http('https://api.sendgrid.com/v3/scopes', {
            Authorization: `Bearer ${secrets.apiKey}`,
          });
        default:
          return { ok: true, message: 'Configuração válida.' };
      }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'Falha na ligação.' };
    }
  }

  private async http(url: string, headers: Record<string, string>): Promise<TestResult> {
    const started = Date.now();
    const res = await safeFetch(url, { method: 'GET', headers }, 8000);
    const ms = Date.now() - started;
    // 3xx/401/403 provam que o servidor responde; só 401/403 com credenciais indicam recusa.
    if (res.status === 401 || res.status === 403) {
      return { ok: false, message: `Credenciais recusadas pelo servidor (HTTP ${res.status}).` };
    }
    if (res.status >= 500)
      return { ok: false, message: `O servidor respondeu HTTP ${res.status}.` };
    return { ok: true, message: `Ligação estabelecida (HTTP ${res.status}, ${ms} ms).` };
  }

  private async smtp(config: Record<string, unknown>, secrets: SecretMap): Promise<TestResult> {
    const host = String(config.host);
    await assertSafeUrl(`https://${host}`);
    const transporter = nodemailer.createTransport({
      host,
      port: Number(config.port),
      secure: config.secure === true,
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 8000,
      auth: config.user ? { user: String(config.user), pass: secrets.password ?? '' } : undefined,
    });
    await transporter.verify();
    return { ok: true, message: 'Servidor SMTP acessível e credenciais aceites.' };
  }
}
