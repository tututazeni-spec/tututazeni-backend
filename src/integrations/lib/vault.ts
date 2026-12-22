// src/integrations/lib/vault.ts
// Cofre de segredos dos conectores (§1.9 e §10): AES-256-GCM via pii-crypto (chave em
// PII_ENCRYPTION_KEY, nunca no repositório). Os segredos nunca saem da API: devolve-se a máscara.
import { decryptPii, encryptPii } from '../../common/security/pii-crypto';
import { SECRET_MASK, type ConnectorField } from '../int.constants';

export type SecretMap = Record<string, string>;

export function sealSecrets(secrets: SecretMap): string | null {
  const clean = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v !== ''));
  if (Object.keys(clean).length === 0) return null;
  return encryptPii(JSON.stringify(clean));
}

export function openSecrets(sealed: string | null | undefined): SecretMap {
  const plain = decryptPii(sealed);
  if (!plain) return {};
  try {
    const parsed: unknown = JSON.parse(plain);
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
    );
  } catch {
    return {};
  }
}

/** Separa o que o cliente enviou em parâmetros públicos e segredos, segundo os campos do catálogo. */
export function splitConfig(
  fields: readonly ConnectorField[],
  input: Record<string, unknown>,
): { config: Record<string, unknown>; secrets: SecretMap } {
  const secretKeys = new Set(fields.filter(f => f.secret).map(f => f.key));
  const config: Record<string, unknown> = {};
  const secrets: SecretMap = {};
  for (const f of fields) {
    const v = input[f.key];
    if (v === undefined || v === null) continue;
    if (secretKeys.has(f.key)) {
      secrets[f.key] = String(v);
    } else if (f.type === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) config[f.key] = n;
    } else if (f.type === 'boolean') {
      config[f.key] = v === true || v === 'true';
    } else {
      config[f.key] = String(v).trim();
    }
  }
  return { config, secrets };
}

/** Um segredo vazio ou igual à máscara mantém o valor guardado ("Substituir" só se escrever). */
export function mergeSecrets(existing: SecretMap, incoming: SecretMap): SecretMap {
  const out: SecretMap = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    if (v === '' || v === SECRET_MASK) continue;
    out[k] = v;
  }
  return out;
}

export function maskSecrets(
  fields: readonly ConnectorField[],
  secrets: SecretMap,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) if (f.secret) out[f.key] = secrets[f.key] ? SECRET_MASK : '';
  return out;
}

/** Remove segredos de texto livre (erros de fornecedores) antes de gravar em logs. */
export function scrub(text: string, secrets: SecretMap): string {
  let out = text;
  for (const v of Object.values(secrets)) {
    if (v.length >= 4) out = out.split(v).join('••••');
  }
  return out.slice(0, 500);
}
