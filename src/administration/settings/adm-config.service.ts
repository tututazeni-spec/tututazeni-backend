// src/administration/settings/adm-config.service.ts
// Serviço central de configuração (§6.1): resolve empresa → global → defeito.
// Os outros módulos podem perguntar aqui, mas nenhum é obrigado a mudar já (migração gradual).
// Cache em memória com TTL curto e invalidação ao gravar (§6.2) — sem Redis.
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AdmContextService } from '../adm-context.service';
import { GLOBAL_SETTINGS_CATALOG, MODULE_SETTINGS_CATALOG, SettingDef } from '../adm.constants';

type Scalar = string | number | boolean;
const TTL_MS = 30_000;

@Injectable()
export class AdmConfigService {
  private cache = new Map<string, { at: number; value: unknown }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ctx: AdmContextService,
  ) {}

  invalidate(prefix?: string): void {
    if (!prefix) return this.cache.clear();
    for (const k of this.cache.keys()) if (k.startsWith(prefix)) this.cache.delete(k);
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value as T;
    const value = await load();
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  /** Valor global da plataforma: gravado → defeito do catálogo → `fallback`. */
  async getGlobal<T extends Scalar>(key: string, fallback?: T): Promise<T> {
    const row = await this.cached(`g:${key}`, () =>
      this.prisma.admPlatformSetting.findUnique({ where: { key } }),
    );
    if (row) return row.value as T;
    const def = GLOBAL_SETTINGS_CATALOG.find(d => d.key === key);
    return def ? (def.default as T) : fallback;
  }

  /**
   * Como get(), para a empresa de trabalho do pedido. Nunca lança: se a leitura falhar devolve
   * `fallback` — o módulo que consome mantém o comportamento que tinha antes da migração gradual.
   */
  async getHere<T extends Scalar>(module: string, key: string, fallback: T): Promise<T> {
    try {
      return await this.get<T>(await this.ctx.tenantId(), module, key, fallback);
    } catch {
      return fallback;
    }
  }

  /** Empresa → defeito do catálogo do módulo → `fallback` (exemplo: get(t,'LEAVE','annualDays',22)). */
  async get<T extends Scalar>(
    tenantId: string,
    module: string,
    key: string,
    fallback?: T,
  ): Promise<T> {
    const row = await this.cached(`m:${tenantId}:${module}:${key}`, () =>
      this.prisma.admModuleSetting.findUnique({
        where: { tenantId_module_key: { tenantId, module, key } },
      }),
    );
    if (row) return row.value as T;
    const def = MODULE_SETTINGS_CATALOG.find(m => m.module === module)?.settings.find(
      s => s.key === key,
    );
    return def ? (def.default as T) : fallback;
  }
}

/** Valida um valor contra a definição do catálogo. Devolve o valor normalizado ou a mensagem de erro. */
export function coerceSetting(
  def: Pick<SettingDef, 'type' | 'min' | 'max' | 'options' | 'pattern' | 'label'>,
  raw: unknown,
): { value?: Scalar; error?: string } {
  switch (def.type) {
    case 'NUMBER': {
      const n =
        typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(n)) return { error: `«${def.label}» tem de ser um número.` };
      if (def.min !== undefined && n < def.min)
        return { error: `«${def.label}» tem de ser pelo menos ${def.min}.` };
      if (def.max !== undefined && n > def.max)
        return { error: `«${def.label}» tem de ser no máximo ${def.max}.` };
      return { value: n };
    }
    case 'BOOLEAN':
      return typeof raw === 'boolean'
        ? { value: raw }
        : { error: `«${def.label}» tem de ser sim ou não.` };
    case 'ENUM':
      return typeof raw === 'string' && (def.options ?? []).includes(raw)
        ? { value: raw }
        : { error: `«${def.label}»: escolha uma das opções disponíveis.` };
    case 'STRING': {
      if (typeof raw !== 'string') return { error: `«${def.label}» tem de ser texto.` };
      const v = raw.trim();
      if (def.pattern && !new RegExp(def.pattern).test(v))
        return { error: `«${def.label}» tem um formato inválido.` };
      return { value: v };
    }
  }
}
