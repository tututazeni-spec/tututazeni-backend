import { AiDataClass, AiFeature } from '@prisma/client';
import { AiGatewayService, aiFailed, aiOk, AiRunInput } from './ai-gateway.service';
import { AiProviderPort } from './ai-provider.port';
import { AI_DEFAULTS } from './ai-hr.constants';
import { CurrentUserData } from '../../common/types/current-user';

const user = { id: 7, role: { id: 1, name: 'RH' } } as CurrentUserData;

class MockProvider extends AiProviderPort {
  readonly name = 'mock';
  calls = 0;
  lastUser = '';
  constructor(private readonly responder: (n: number) => string | Error) {
    super();
  }
  async complete(req: { user: string }) {
    this.calls++;
    this.lastUser = req.user;
    const r = this.responder(this.calls);
    if (r instanceof Error) throw r;
    return { text: r, tokens: 10, provider: 'mock', model: 'm1' };
  }
}

function build(
  provider: MockProvider,
  opts: { kill?: boolean; enabled?: boolean; max?: AiDataClass; quotaOk?: boolean } = {},
) {
  const logs: Record<string, unknown>[] = [];
  const prisma = {
    aiRequestLog: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        logs.push(data);
        return { id: `log${logs.length}` };
      }),
    },
  };
  const settings = {
    resolveTenantId: async () => 't1',
    get: async () => ({ killSwitch: opts.kill ?? false }),
    getFeature: async () => ({
      enabled: opts.enabled ?? true,
      maxDataClass: opts.max ?? AiDataClass.PSEUDONYMIZED,
      modelOverride: null,
    }),
    providerMax: async () => AiDataClass.PSEUDONYMIZED,
  };
  const prompts = {
    render: async (_t: string, key: string, vars: Record<string, string>) => ({
      key,
      version: 3,
      system: 's',
      user: `U:${vars.cv}`,
    }),
  };
  const quota = {
    check: async () =>
      opts.quotaOk === false ? { ok: false, scope: 'USER_DAILY', message: 'q' } : { ok: true },
    record: jest.fn(async () => undefined),
  };
  const gw = new AiGatewayService(
    prisma as never,
    provider,
    settings as never,
    prompts as never,
    quota as never,
  );
  gw.retryBaseMs = 0;
  return { gw, logs, quota };
}

const input = (over: Partial<AiRunInput> = {}): AiRunInput => ({
  user,
  feature: AiFeature.RECRUITMENT,
  purpose: 'resumo de CV',
  promptKey: 'recruitment.cv-summary',
  vars: { cv: 'Contacto ana@x.ao' },
  dataClass: AiDataClass.PSEUDONYMIZED,
  dataCategories: ['cv_text'],
  schema: { type: 'object', props: { summary: { type: 'string' } } },
  ...over,
});

describe('AiGatewayService', () => {
  it('caminho feliz: redige antes de enviar, repõe na resposta e audita sem conteúdo', async () => {
    const p = new MockProvider(() => '{"summary":"Contacto [[EMAIL_1]]"}');
    const { gw, logs, quota } = build(p);
    const r = await gw.run<{ summary: string }>(input());
    expect(aiOk(r)).toBe(true);
    if (aiOk(r)) expect(r.data.summary).toBe('Contacto ana@x.ao');
    expect(p.lastUser).not.toContain('ana@x.ao');
    expect(logs[0]).toMatchObject({ status: 'OK', redactions: 1, promptVersion: 3, tokens: 10 });
    expect(JSON.stringify(logs[0])).not.toContain('ana@x.ao');
    expect(quota.record).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['kill switch', { kill: true }, 'KILL_SWITCH'],
    ['funcionalidade desligada', { enabled: false }, 'FEATURE_DISABLED'],
  ])('bloqueia sem chamar o fornecedor: %s', async (_n, opts, code) => {
    const p = new MockProvider(() => '{}');
    const { gw, logs } = build(p, opts);
    const r = await gw.run(input());
    expect(aiFailed(r) && r.status).toBe('BLOCKED');
    expect(p.calls).toBe(0);
    expect(logs[0].errorCode).toBe(code);
  });

  it('bloqueia dados sensíveis, categorias proibidas e classe acima do limite', async () => {
    const p = new MockProvider(() => '{}');
    const { gw } = build(p);
    expect(aiFailed(await gw.run(input({ dataClass: AiDataClass.SENSITIVE })))).toBe(true);
    expect(aiFailed(await gw.run(input({ dataCategories: ['clinical'] })))).toBe(true);
    expect(aiFailed(await gw.run(input({ dataClass: AiDataClass.PERSONAL })))).toBe(true);
    expect(p.calls).toBe(0);
  });

  it('quota esgotada → QUOTA', async () => {
    const p = new MockProvider(() => '{}');
    const { gw } = build(p, { quotaOk: false });
    const r = await gw.run(input());
    expect(aiFailed(r) && r.status).toBe('QUOTA');
  });

  it('repete após falha do fornecedor e recupera', async () => {
    const p = new MockProvider(n => (n === 1 ? new Error('boom') : '{"summary":"ok"}'));
    const { gw } = build(p);
    const r = await gw.run(input());
    expect(aiOk(r)).toBe(true);
    expect(p.calls).toBe(2);
  });

  it('resposta inválida em todas as tentativas → INVALID (nunca texto livre)', async () => {
    const p = new MockProvider(() => 'não é json');
    const { gw } = build(p);
    const r = await gw.run(input());
    expect(aiFailed(r) && r.status).toBe('INVALID');
    expect(p.calls).toBe(1 + AI_DEFAULTS.maxRetries);
  });

  it('degrada graciosamente quando o fornecedor falha sempre e abre o circuit breaker', async () => {
    const p = new MockProvider(() => new Error('down'));
    const { gw } = build(p);
    const r = await gw.run(input());
    expect(aiFailed(r) && r.status).toBe('ERROR');
    expect(gw.health()[0]).toEqual({ provider: 'mock', circuitOpen: false });
    for (let i = 0; i < 3; i++) await gw.run(input());
    const open = await gw.run(input());
    expect(aiFailed(open) && open.status).toBe('DEGRADED');
  });

  it('cache devolve a resposta repetível sem nova chamada', async () => {
    const p = new MockProvider(() => '{"summary":"x"}');
    const { gw } = build(p);
    await gw.run(input({ cache: true }));
    const r = await gw.run(input({ cache: true }));
    expect(aiOk(r) && r.cached).toBe(true);
    expect(p.calls).toBe(1);
  });
});
