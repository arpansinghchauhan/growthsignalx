import type { AiClient, AiRequest, AiResponse } from './ai-client';

export type MockResponder = (request: AiRequest) => string | Promise<string>;

/** What the mock answers when nothing else is scripted: a city civic notice with no fields. */
export function defaultMockAnswer(request: AiRequest): string {
  if (request.task === 'triage') {
    return JSON.stringify({
      label: 'civic_notice',
      localRelevance: 'city',
      reason: 'mock client: no model configured',
    });
  }
  if (request.task === 'editionize') {
    return JSON.stringify({
      fits: false,
      fitReason: 'mock client: no model configured',
      copy: null,
    });
  }
  if (request.task === 'pii') {
    return JSON.stringify({ containsPersonalData: false, personalValues: [] });
  }
  return JSON.stringify({
    titleHi: 'नमूना सूचना',
    summaryHi: 'यह बिना मॉडल के चलाया गया नमूना उत्तर है।',
    whatToDoHi: null,
    issuingBody: null,
    tags: [],
    audiences: [],
    areas: [],
    visualPotential: false,
    fields: {},
  });
}

/**
 * Deterministic stand-in (Feature004 §7): runs in dev when no key is set and in every test.
 * Token counts are the character counts of the request and the answer, so they are stable.
 */
export class MockAiClient implements AiClient {
  readonly requests: AiRequest[] = [];

  constructor(private readonly responder: MockResponder = defaultMockAnswer) {}

  async complete(request: AiRequest): Promise<AiResponse> {
    this.requests.push(request);
    const text = await this.responder(request);
    return {
      text,
      tokensIn: request.system.length + request.text.length + request.images.length * 100,
      tokensOut: text.length,
    };
  }
}
