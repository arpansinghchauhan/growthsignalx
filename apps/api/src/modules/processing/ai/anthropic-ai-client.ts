import Anthropic from '@anthropic-ai/sdk';
import type { AiClient, AiRequest, AiResponse } from './ai-client';

/** The real client. Built only when `ANTHROPIC_API_KEY` is set. */
export class AnthropicAiClient implements AiClient {
  private readonly sdk: Anthropic;

  constructor(apiKey: string) {
    this.sdk = new Anthropic({ apiKey });
  }

  async complete(request: AiRequest): Promise<AiResponse> {
    const message = await this.sdk.messages.create({
      model: request.model,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: [
        {
          role: 'user',
          content: [
            ...request.images.map((image) => ({
              type: 'image' as const,
              source: {
                type: 'base64' as const,
                media_type: image.mediaType,
                data: image.data,
              },
            })),
            { type: 'text' as const, text: request.text },
          ],
        },
      ],
    });
    const text = message.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
    return {
      text,
      tokensIn: message.usage.input_tokens,
      tokensOut: message.usage.output_tokens,
      stopReason: message.stop_reason,
    };
  }
}
