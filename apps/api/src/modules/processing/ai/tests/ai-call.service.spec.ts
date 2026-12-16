import { z } from 'zod';
import { AiCallService, AiOutputInvalidError, MAX_ATTEMPTS } from '../ai-call.service';
import type { AiRequest } from '../ai-client';
import { MockAiClient } from '../mock-ai-client';
import { extractPrompt, triagePrompt } from '../prompt-loader';

const schema = z.object({ ok: z.literal(true) });
const request: AiRequest = {
  task: 'triage',
  model: 'm',
  system: 's',
  text: 'hello',
  images: [],
  maxTokens: 10,
};

describe('AiCallService', () => {
  it('returns a valid answer on the first attempt', async () => {
    const client = new MockAiClient(() => '{"ok":true}');
    const result = await new AiCallService(client).run(request, schema);
    expect(result.data).toEqual({ ok: true });
    expect(result.attempts).toBe(1);
    expect(result.tokensIn).toBeGreaterThan(0);
  });

  it('retries an invalid answer and tells the model what was wrong', async () => {
    const answers = ['not json', '{"ok":false}', '{"ok":true}'];
    const client = new MockAiClient(() => answers.shift() ?? '');
    const result = await new AiCallService(client).run(request, schema);
    expect(result.attempts).toBe(3);
    expect(client.requests).toHaveLength(3);
    expect(client.requests[0]?.text).toBe('hello');
    expect(client.requests[2]?.text).toContain('Your previous answer was rejected');
    expect(result.tokensIn).toBe(
      client.requests.reduce((n, r) => n + r.system.length + r.text.length, 0),
    );
  });

  it('rejects an answer cut off at max_tokens even when the text parses', async () => {
    const client = {
      complete: jest.fn(async () => ({
        text: '{"ok":true}',
        tokensIn: 1,
        tokensOut: 1,
        stopReason: 'max_tokens',
      })),
    };
    await expect(new AiCallService(client).run(request, schema)).rejects.toBeInstanceOf(
      AiOutputInvalidError,
    );
    expect(client.complete).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it('gives up with AI_OUTPUT_INVALID after the first try and two retries', async () => {
    const client = new MockAiClient(() => '{"ok":false}');
    const promise = new AiCallService(client).run(request, schema);
    await expect(promise).rejects.toBeInstanceOf(AiOutputInvalidError);
    await expect(promise).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' });
    expect(client.requests).toHaveLength(MAX_ATTEMPTS);
    expect(MAX_ATTEMPTS).toBe(3);
  });

  it('reports the tokens spent on the rejected attempts', async () => {
    const client = new MockAiClient(() => 'x');
    const error = await new AiCallService(client).run(request, schema).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiOutputInvalidError);
    expect((error as AiOutputInvalidError).tokensOut).toBe(3);
    expect((error as AiOutputInvalidError).tokensIn).toBeGreaterThan(0);
  });

  it('lets a transport error through so the job is retried', async () => {
    const client = new MockAiClient(() => {
      throw new Error('429');
    });
    await expect(new AiCallService(client).run(request, schema)).rejects.toThrow('429');
  });
});

describe('prompts', () => {
  it('loads the triage prompt', () => {
    expect(triagePrompt()).toContain('internal_admin');
  });

  it('fills the content type and the field list into the extract prompt', () => {
    const prompt = extractPrompt('deadline');
    expect(prompt).toContain('"deadline"');
    expect(prompt).toContain('- lastDate:');
    expect(prompt).not.toContain('{{');
    expect(prompt).not.toContain('- benefitAmount:');
  });
});
