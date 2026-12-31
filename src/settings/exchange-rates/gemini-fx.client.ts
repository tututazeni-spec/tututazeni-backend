// Pede ao Gemini, com pesquisa Google, a taxa de câmbio entre duas moedas.
// Só o par de moedas é enviado. Sem fontes da pesquisa, a resposta é recusada.
// Formato: Interactions API (https://ai.google.dev/gemini-api/docs/google-search).
import { BadGatewayException, Injectable, ServiceUnavailableException } from '@nestjs/common';

export interface FxSource {
  title: string;
  url: string;
}

export interface FxSuggestion {
  rate: number;
  rateDate: string; // YYYY-MM-DD
  sources: FxSource[];
}

interface InteractionResponse {
  steps?: {
    type?: string;
    content?: {
      type?: string;
      text?: string;
      annotations?: { type?: string; url?: string; title?: string }[];
    }[];
  }[];
}

const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const TIMEOUT_MS = 30_000;
const MANUAL_HINT = 'Pode escrever a taxa à mão.';

@Injectable()
export class GeminiFxClient {
  async suggest(base: string, quote: string): Promise<FxSuggestion> {
    const key = process.env.GEMINI_API_KEY;
    if (!key) {
      throw new ServiceUnavailableException(`A IA de câmbios não está configurada. ${MANUAL_HINT}`);
    }
    const data = await this.call(key, base, quote);
    const content = (data.steps ?? [])
      .filter(s => s.type === 'model_output')
      .flatMap(s => s.content ?? []);
    const text = content.map(c => c.text ?? '').join('');
    const sources = new Map<string, FxSource>();
    for (const a of content.flatMap(c => c.annotations ?? [])) {
      if (a.type === 'url_citation' && a.url?.startsWith('https://')) {
        sources.set(a.url, { url: a.url, title: a.title || a.url });
      }
    }
    const answer = this.parseAnswer(text);
    if (!answer || sources.size === 0) {
      throw new BadGatewayException(`A IA não devolveu uma taxa com fonte. ${MANUAL_HINT}`);
    }
    return { ...answer, sources: [...sources.values()].slice(0, 5) };
  }

  private parseAnswer(text: string): { rate: number; rateDate: string } | null {
    const json = /\{[^{}]*\}/.exec(text)?.[0];
    if (!json) return null;
    try {
      const { rate, date } = JSON.parse(json) as { rate?: unknown; date?: unknown };
      if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
      return { rate, rateDate: date };
    } catch {
      return null;
    }
  }

  private async call(key: string, base: string, quote: string): Promise<InteractionResponse> {
    let res: Response;
    try {
      res = await fetch(URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          model: process.env.GEMINI_FX_MODEL || DEFAULT_MODEL,
          input:
            `Search for the most recent official exchange rate from ${base} to ${quote}. ` +
            `Answer only with JSON {"rate": <how many ${quote} is 1 ${base}>, "date": "YYYY-MM-DD"}.`,
          tools: [{ type: 'google_search' }],
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new BadGatewayException(`Não foi possível contactar a IA. ${MANUAL_HINT}`);
    }
    if (!res.ok) {
      throw new BadGatewayException(`A IA respondeu com o erro ${res.status}. ${MANUAL_HINT}`);
    }
    return (await res.json()) as InteractionResponse;
  }
}
