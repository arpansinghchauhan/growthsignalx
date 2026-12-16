import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ZodType, ZodTypeDef } from 'zod';
import { AppException } from '../../../core/exceptions/app.exception';
import { AI_CLIENT, type AiClient, type AiRequest } from './ai-client';
import { parseJsonAnswer } from './schemas';

/** The model answered three times and never in the required shape (ADR-0007, Feature004 §9). */
export class AiOutputInvalidError extends AppException {
  constructor(
    readonly tokensIn: number,
    readonly tokensOut: number,
  ) {
    super('AI_OUTPUT_INVALID', 'The model output did not match the required schema', 502);
  }
}

export interface AiResult<T> {
  data: T;
  tokensIn: number;
  tokensOut: number;
  attempts: number;
}

/** First try plus two retries (Feature004 §9). */
export const MAX_ATTEMPTS = 3;

function describeProblem(error: unknown): string {
  if (error instanceof Error && 'issues' in error) {
    const issues = (error as { issues: { path: (string | number)[]; message: string }[] }).issues;
    return issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
  }
  return error instanceof Error ? error.message : 'invalid answer';
}

/** Calls the model and checks the answer against a zod schema, retrying a bad answer twice. */
@Injectable()
export class AiCallService {
  private readonly logger = new Logger(AiCallService.name);

  constructor(@Inject(AI_CLIENT) private readonly client: AiClient) {}

  async run<T>(request: AiRequest, schema: ZodType<T, ZodTypeDef, unknown>): Promise<AiResult<T>> {
    let tokensIn = 0;
    let tokensOut = 0;
    let text = request.text;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      // A network or rate-limit error is thrown from here on purpose: the job queue retries it.
      const response = await this.client.complete({ ...request, text });
      tokensIn += response.tokensIn;
      tokensOut += response.tokensOut;
      try {
        // A cut-off answer is never trusted, even if what was printed happens to parse.
        if (response.stopReason === 'max_tokens') throw new Error('answer cut off at max_tokens');
        const data = schema.parse(parseJsonAnswer(response.text));
        return { data, tokensIn, tokensOut, attempts: attempt };
      } catch (error) {
        const problem = describeProblem(error);
        // The problem text can quote the document, so it goes to the model but not to the log.
        this.logger.warn({ message: 'model output rejected', task: request.task, attempt });
        text = `${request.text}\n\nYour previous answer was rejected: ${problem}. Reply with one valid JSON object only.`;
      }
    }
    throw new AiOutputInvalidError(tokensIn, tokensOut);
  }
}
