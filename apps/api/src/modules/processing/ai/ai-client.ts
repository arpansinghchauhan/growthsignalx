/** DI token for the model client (Feature004 §7). Tests and keyless dev use `MockAiClient`. */
export const AI_CLIENT = Symbol('AI_CLIENT');

export type AiTask = 'triage' | 'extract' | 'pii' | 'editionize';

export interface AiImage {
  mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  /** Base64, no data-URL prefix. */
  data: string;
}

export interface AiRequest {
  task: AiTask;
  model: string;
  system: string;
  /** Text part of the user turn, placed after the images. */
  text: string;
  images: AiImage[];
  maxTokens: number;
}

export interface AiResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  /** Why the model stopped, when the client knows (`max_tokens` means the answer is cut off). */
  stopReason?: string | null;
}

/**
 * One request, one text answer. Validation of the answer is not the client's job. A network or
 * rate-limit failure is thrown so the job queue retries it.
 */
export interface AiClient {
  complete(request: AiRequest): Promise<AiResponse>;
}
