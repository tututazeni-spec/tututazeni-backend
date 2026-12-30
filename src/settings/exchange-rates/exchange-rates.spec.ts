import { setDisplayConversion, setPlatformCurrency } from '../../common/utils/money-format.util';
import { ExchangeRatesService } from './exchange-rates.service';
import { GeminiFxClient } from './gemini-fx.client';

jest.mock('../../common/helpers/audit-chain', () => ({
  writeChainedAuditLog: jest.fn().mockResolvedValue(undefined),
}));

const reply = (text: string, url?: string) => ({
  ok: true,
  json: async () => ({
    steps: [
      {
        type: 'model_output',
        content: [{ type: 'text', text, annotations: url ? [{ type: 'url_citation', url }] : [] }],
      },
    ],
  }),
});

describe('GeminiFxClient', () => {
  const originalFetch = global.fetch;
  const client = new GeminiFxClient();

  beforeEach(() => (process.env.GEMINI_API_KEY = 'teste'));
  afterEach(() => {
    delete process.env.GEMINI_API_KEY;
    global.fetch = originalFetch;
  });

  it('devolve taxa, data e fontes', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue(reply('{"rate": 0.0011, "date": "2026-12-30"}', 'https://bna.ao/x'));
    await expect(client.suggest('AOA', 'USD')).resolves.toEqual({
      rate: 0.0011,
      rateDate: '2026-12-30',
      sources: [{ url: 'https://bna.ao/x', title: 'https://bna.ao/x' }],
    });
  });

  it.each([
    ['sem fontes', reply('{"rate": 1.2, "date": "2026-12-30"}')],
    ['taxa negativa', reply('{"rate": -1, "date": "2026-12-30"}', 'https://a.b')],
    ['texto sem JSON', reply('cerca de mil', 'https://a.b')],
  ])('recusa resposta %s', async (_, response) => {
    global.fetch = jest.fn().mockResolvedValue(response);
    await expect(client.suggest('AOA', 'USD')).rejects.toThrow('à mão');
  });

  it('sem chave não chama a rede', async () => {
    delete process.env.GEMINI_API_KEY;
    global.fetch = jest.fn();
    await expect(client.suggest('AOA', 'USD')).rejects.toThrow('não está configurada');
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe('ExchangeRatesService', () => {
  const prisma = {
    exchangeRate: { findFirst: jest.fn(), updateMany: jest.fn(), create: jest.fn() },
    $transaction: jest.fn(),
  };
  const ai = { suggest: jest.fn() };
  const currency = { refresh: jest.fn() };
  const service = new ExchangeRatesService(prisma as never, ai as never, currency as never);

  beforeEach(() => jest.clearAllMocks());
  afterEach(() => {
    setPlatformCurrency(null);
    setDisplayConversion(null);
  });

  it('calcula o desvio face à última taxa confirmada', async () => {
    ai.suggest.mockResolvedValue({ rate: 1.2, rateDate: '2026-12-30', sources: [] });
    prisma.exchangeRate.findFirst.mockResolvedValue({ rate: 1 });
    await expect(service.suggest('USD')).resolves.toMatchObject({ base: 'AOA', deviationPct: 20 });
  });

  it('recusa converter para a própria moeda da plataforma', async () => {
    await expect(service.suggest('AOA')).rejects.toThrow('moeda diferente');
    expect(ai.suggest).not.toHaveBeenCalled();
  });
});
