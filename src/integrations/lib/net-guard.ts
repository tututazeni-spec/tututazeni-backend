// src/integrations/lib/net-guard.ts
// Proteção SSRF para chamadas a destinos configurados pelas empresas (§10): só https (http só fora
// de produção), sem IPs/hostnames internos, e o DNS não pode resolver para IP interno.
import { lookup } from 'dns/promises';
import { BadRequestException } from '@nestjs/common';
import { isInternalHostname } from '../../common/validators/safe-file-url';

export function urlProblem(
  raw: string,
  allowHttp = process.env.NODE_ENV !== 'production',
): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return 'URL inválido';
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    return 'só são aceites ligações https';
  }
  if (url.username || url.password) return 'o URL não pode conter credenciais';
  if (isInternalHostname(url.hostname)) return 'aponta para um endereço interno não permitido';
  return null;
}

export async function assertSafeUrl(raw: string): Promise<URL> {
  const problem = urlProblem(raw);
  if (problem) throw new BadRequestException(`Destino recusado: ${problem}.`);
  const url = new URL(raw);
  try {
    const addrs = await lookup(url.hostname, { all: true });
    if (addrs.some(a => isInternalHostname(a.address))) {
      throw new BadRequestException('Destino recusado: o domínio resolve para um IP interno.');
    }
  } catch (e) {
    if (e instanceof BadRequestException) throw e;
    throw new BadRequestException('Destino recusado: o domínio não é resolvível.');
  }
  return url;
}

/** fetch com tempo limite; nunca segue redireções (evita saltar para destinos internos). */
export async function safeFetch(
  raw: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<Response> {
  const url = await assertSafeUrl(raw);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
