// src/ai-hr/core/ai-provider.port.ts
// Abstracção de fornecedor (1.3.1). As abas nunca chamam fornecedores directamente: passam pelo
// AiGatewayService, que usa esta porta. Trocar/acrescentar fornecedor não mexe nas abas.
import { Injectable } from '@nestjs/common';
import { AiProvidersService } from '../../ai-tutor/ai-providers.service';

export interface AiCompletionRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature: number;
  model?: string;
  signal?: AbortSignal;
}

export interface AiCompletion {
  text: string;
  tokens: number;
  provider: string;
  model: string;
}

export abstract class AiProviderPort {
  /** Nome estável do fornecedor, usado em AiProviderConfig.provider. */
  abstract readonly name: string;
  abstract complete(req: AiCompletionRequest): Promise<AiCompletion>;
}

/**
 * Adaptador sobre a integração existente (Groq/Gemini/Ollama via AI_PROVIDER) — reutiliza-a em
 * vez de criar outra (0.2). O fornecedor efectivo vem do ambiente.
 */
@Injectable()
export class ExistingProviderAdapter extends AiProviderPort {
  constructor(private readonly providers: AiProvidersService) {
    super();
  }

  get name(): string {
    return this.providers.getProviderInfo().provider.toLowerCase();
  }

  async complete(req: AiCompletionRequest): Promise<AiCompletion> {
    const res = await this.providers.chat(
      req.system,
      [{ role: 'user', content: req.user }],
      req.maxTokens,
      req.temperature,
      undefined,
      req.model,
    );
    return {
      text: res.text,
      tokens: res.tokensUsed ?? 0,
      provider: res.provider.toLowerCase(),
      model: res.model,
    };
  }
}
