// src/ai-hr/core/ai-gateway.service.ts
// AI Gateway (1.3.1): ponto único por onde TODAS as abas falam com o fornecedor. Aplica, por
// esta ordem: interruptor de emergência → funcionalidade activa → privacidade → quota →
// prompt versionado → fornecedor (timeout, repetição com recuo, circuit breaker) → validação
// do JSON → auditoria. Falhas degradam graciosamente: nunca lança por causa da IA.
import { Injectable, Logger } from '@nestjs/common';
import { AiDataClass, AiFeature, AiRequestStatus, Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CurrentUserData } from '../../common/types/current-user';
import { AI_DEFAULTS } from './ai-hr.constants';
import { AiProviderPort } from './ai-provider.port';
import { CircuitBreaker } from './circuit-breaker';
import { AiSettingsService } from './ai-settings.service';
import { AiPromptsService } from './ai-prompts.service';
import { AiQuotaService, quotaDenied } from './ai-quota.service';
import { JsonSchema, parseAndValidate } from './ai-output';
import { checkOutbound, redact, restore } from './ai-privacy';

export interface AiRunInput {
  user: CurrentUserData;
  feature: AiFeature;
  /** Finalidade em linguagem simples (fica no registo de auditoria). */
  purpose: string;
  promptKey: string;
  /** Variáveis do prompt: entram delimitadas como dados e redigidas. */
  vars: Record<string, string>;
  dataClass: AiDataClass;
  /** Categorias de dados enviadas (ex.: 'cv_text', 'skills') — nunca o conteúdo. */
  dataCategories: readonly string[];
  schema: JsonSchema;
  /** Nomes conhecidos do contexto (colaborador, candidato) para pseudonimizar. */
  knownNames?: readonly string[];
  maxTokens?: number;
  temperature?: number;
  /** Cache de respostas repetíveis (só para pedidos sem dados pessoais em claro). */
  cache?: boolean;
}

/** Type guards: sem strictNullChecks o TS não estreita uniões por `ok: boolean`. */
export function aiOk<T>(r: AiRunResult<T>): r is Extract<AiRunResult<T>, { ok: true }> {
  return r.ok === true;
}
export function aiFailed<T>(r: AiRunResult<T>): r is Extract<AiRunResult<T>, { ok: false }> {
  return r.ok === false;
}

export type AiRunFailure = Exclude<AiRequestStatus, 'OK'>;

export type AiRunResult<T> =
  | { ok: true; data: T; requestLogId: string; cached: boolean; provider: string; model: string }
  | { ok: false; status: AiRunFailure; message: string; requestLogId: string };

interface CacheEntry {
  expiresAt: number;
  data: unknown;
  provider: string;
  model: string;
}

const MESSAGES: Record<AiRunFailure, string> = {
  ERROR: 'A IA está temporariamente indisponível. Pode continuar sem ela.',
  BLOCKED: 'Este pedido não pode ser tratado por IA.',
  QUOTA: 'Limite de utilização de IA atingido.',
  DEGRADED: 'A IA está temporariamente indisponível. Pode continuar sem ela.',
  INVALID: 'A IA devolveu uma resposta que não foi possível validar. Tente de novo.',
};

@Injectable()
export class AiGatewayService {
  private readonly logger = new Logger(AiGatewayService.name);
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly cache = new Map<string, CacheEntry>();
  /** Base do recuo exponencial entre tentativas (ajustável nos testes). */
  retryBaseMs: number = AI_DEFAULTS.retryBaseMs;

  constructor(
    private readonly prisma: PrismaService,
    private readonly provider: AiProviderPort,
    private readonly settings: AiSettingsService,
    private readonly prompts: AiPromptsService,
    private readonly quota: AiQuotaService,
  ) {}

  async run<T>(input: AiRunInput): Promise<AiRunResult<T>> {
    const started = Date.now();
    const tenantId = await this.settings.resolveTenantId();
    const base = {
      tenantId,
      userId: input.user.id,
      feature: input.feature,
      purpose: input.purpose.slice(0, 200),
      dataCategories: [...input.dataCategories],
      dataClass: input.dataClass,
      promptKey: input.promptKey,
    };
    const fail = async (
      status: AiRunFailure,
      errorCode: string,
      extra: Partial<Prisma.AiRequestLogUncheckedCreateInput> = {},
      message?: string,
    ): Promise<AiRunResult<T>> => {
      const log = await this.log({
        ...base,
        status,
        errorCode,
        durationMs: Date.now() - started,
        ...extra,
      });
      return { ok: false, status, message: message ?? MESSAGES[status], requestLogId: log };
    };

    // 1. Interruptor de emergência e funcionalidade activa (opt-in).
    const s = await this.settings.get(tenantId);
    if (s.killSwitch)
      return fail('BLOCKED', 'KILL_SWITCH', {}, 'A IA está desactivada pelo administrador.');
    const feat = await this.settings.getFeature(input.feature, tenantId);
    if (!feat.enabled)
      return fail('BLOCKED', 'FEATURE_DISABLED', {}, 'Esta funcionalidade de IA não está activa.');

    // 2. Privacidade: SENSITIVE/categorias proibidas nunca saem; classe dentro dos limites.
    const providerMax = await this.settings.providerMax(this.provider.name, tenantId);
    const verdict = checkOutbound(
      input.dataClass,
      input.dataCategories,
      feat.maxDataClass,
      providerMax,
    );
    if (!verdict.allowed) return fail('BLOCKED', verdict.reason ?? 'PRIVACY', {});

    // 3. Quota.
    const q = await this.quota.check(tenantId, input.user.id);
    if (quotaDenied(q)) return fail('QUOTA', q.scope, {}, q.message);

    // 4. Prompt versionado + redacção das variáveis.
    let redactionCount = 0;
    const maps: Map<string, string>[] = [];
    const vars: Record<string, string> = {};
    for (const [k, v] of Object.entries(input.vars)) {
      const r = redact(v, input.knownNames);
      vars[k] = r.text;
      redactionCount += r.count;
      maps.push(r.map);
    }
    const merged = new Map<string, string>();
    for (const m of maps) for (const [k, v] of m) merged.set(k, v);

    let rendered;
    try {
      rendered = await this.prompts.render(tenantId, input.promptKey, vars);
    } catch {
      return fail('ERROR', 'PROMPT_MISSING');
    }
    const logExtra = { promptVersion: rendered.version, redactions: redactionCount };

    // 5. Cache (a chave usa o texto já redigido: nunca contém dados pessoais em claro).
    const cacheKey = input.cache
      ? createHash('sha256')
          .update(
            [
              tenantId,
              input.feature,
              rendered.key,
              rendered.version,
              rendered.system,
              rendered.user,
            ].join('\u0000'),
          )
          .digest('hex')
      : null;
    if (cacheKey) {
      const hit = this.cache.get(cacheKey);
      if (hit && hit.expiresAt > Date.now()) {
        const id = await this.log({
          ...base,
          ...logExtra,
          status: 'OK',
          provider: hit.provider,
          model: hit.model,
          cached: true,
          durationMs: Date.now() - started,
        });
        return {
          ok: true,
          data: restoreDeep(hit.data, merged) as T,
          requestLogId: id,
          cached: true,
          provider: hit.provider,
          model: hit.model,
        };
      }
    }

    // 6. Fornecedor com circuit breaker, timeout e repetição com recuo.
    const breaker = this.breakerFor(this.provider.name);
    if (!breaker.canPass()) return fail('DEGRADED', 'CIRCUIT_OPEN', logExtra);

    let lastError = 'PROVIDER_ERROR';
    let status: AiRunFailure = 'ERROR';
    const attempts = 1 + AI_DEFAULTS.maxRetries;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const out = await this.callWithTimeout(
          {
            system: rendered.system,
            user: rendered.user,
            maxTokens: input.maxTokens ?? 1024,
            temperature: input.temperature ?? 0.2,
            model: feat.modelOverride ?? undefined,
          },
          AI_DEFAULTS.providerTimeoutMs,
        );
        const parsed = parseAndValidate<T>(out.text, input.schema);
        if (!parsed.ok) {
          // Resposta inválida: conta como tentativa falhada mas o fornecedor respondeu.
          breaker.success();
          status = 'INVALID';
          lastError = 'INVALID_OUTPUT';
          await this.quota.record(tenantId, input.user.id, input.feature, out.tokens);
          continue;
        }
        breaker.success();
        await this.quota.record(tenantId, input.user.id, input.feature, out.tokens);
        const id = await this.log({
          ...base,
          ...logExtra,
          status: 'OK',
          provider: out.provider,
          model: out.model,
          tokens: out.tokens,
          durationMs: Date.now() - started,
        });
        if (cacheKey) this.cachePut(cacheKey, parsed.value, out.provider, out.model);
        return {
          ok: true,
          data: restoreDeep(parsed.value, merged) as T,
          requestLogId: id,
          cached: false,
          provider: out.provider,
          model: out.model,
        };
      } catch (e) {
        breaker.failure();
        status = 'ERROR';
        lastError = e instanceof Error && e.message === 'TIMEOUT' ? 'TIMEOUT' : 'PROVIDER_ERROR';
        this.logger.warn(
          `Fornecedor de IA falhou (${lastError}), tentativa ${attempt}/${attempts}`,
        );
        if (breaker.isOpen) break;
        if (attempt < attempts) await sleep(this.retryBaseMs * 2 ** (attempt - 1));
      }
    }
    return fail(status, lastError, { ...logExtra, provider: this.provider.name });
  }

  /** Estado dos fornecedores para o painel de governação. */
  health(): { provider: string; circuitOpen: boolean }[] {
    return [...this.breakers.entries()].map(([provider, b]) => ({
      provider,
      circuitOpen: b.isOpen,
    }));
  }

  private breakerFor(name: string): CircuitBreaker {
    let b = this.breakers.get(name);
    if (!b) {
      b = new CircuitBreaker(AI_DEFAULTS.breakerThreshold, AI_DEFAULTS.breakerCooldownMs);
      this.breakers.set(name, b);
    }
    return b;
  }

  private cachePut(key: string, data: unknown, provider: string, model: string): void {
    if (this.cache.size >= AI_DEFAULTS.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { data, provider, model, expiresAt: Date.now() + AI_DEFAULTS.cacheTtlMs });
  }

  private async callWithTimeout(
    req: Omit<Parameters<AiProviderPort['complete']>[0], 'signal'>,
    ms: number,
  ) {
    const ctrl = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ctrl.abort();
        reject(new Error('TIMEOUT'));
      }, ms);
    });
    try {
      return await Promise.race([this.provider.complete({ ...req, signal: ctrl.signal }), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Auditoria: categorias, nunca o conteúdo. Falhar a gravar o log não derruba o pedido. */
  private async log(data: Prisma.AiRequestLogUncheckedCreateInput): Promise<string> {
    try {
      const row = await this.prisma.aiRequestLog.create({ data });
      return row.id;
    } catch (e) {
      this.logger.error(
        `Falha a gravar AiRequestLog: ${e instanceof Error ? e.message : 'erro desconhecido'}`,
      );
      return '';
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}

/** Repõe marcadores em todas as strings da resposta validada. */
export function restoreDeep(value: unknown, map: Map<string, string>): unknown {
  if (map.size === 0) return value;
  if (typeof value === 'string') return restore(value, map);
  if (Array.isArray(value)) return value.map(v => restoreDeep(v, map));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>))
      out[k] = restoreDeep(v, map);
    return out;
  }
  return value;
}
