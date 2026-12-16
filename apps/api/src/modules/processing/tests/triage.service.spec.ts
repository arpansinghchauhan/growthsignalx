import { DocumentRenderedListener } from '../listeners/document-rendered.listener';
import { TriageJob } from '../jobs/triage.job';
import { aiHarness } from './ai-harness';
import { item } from './fakes';

const triage = (label: string, localRelevance = 'city') =>
  JSON.stringify({ label, localRelevance, reason: 'because' });

describe('TriageService (Feature004 §4 step 2)', () => {
  it('records the label, model, prompt version and tokens, then queues extraction', async () => {
    const h = aiHarness({ responder: () => triage('benefit') });
    await h.triage.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({
        triageLabel: 'benefit',
        triageReason: 'because',
        localRelevance: 'city',
        promptVersion: 'triage_v1',
        model: 'm-triage',
        tokensIn: expect.any(Number),
        tokensOut: expect.any(Number),
      }),
    );
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.extractJob, { intakeItemId: 'item-1' });
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.intakeItem.triaged',
      expect.objectContaining({ label: 'benefit', triagedOut: false }),
    );
  });

  it('sends the first two page images only', async () => {
    const h = aiHarness({ responder: () => triage('benefit') });
    await h.triage.run('item-1');
    expect(h.client.requests[0]?.images).toHaveLength(2);
    expect(h.client.requests[0]?.model).toBe('m-triage');
  });

  it.each([
    ['internal_admin', 'city'],
    ['irrelevant', 'city'],
    ['benefit', 'none'],
  ])('keeps %s / %s as triaged_out and does not extract', async (label, relevance) => {
    const h = aiHarness({ responder: () => triage(label, relevance) });
    await h.triage.run('item-1');
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', { status: 'triaged_out' });
    expect(h.queue.enqueue).not.toHaveBeenCalled();
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.intakeItem.triaged',
      expect.objectContaining({ triagedOut: true }),
    );
  });

  it('fails the item with AI_OUTPUT_INVALID after two retries and keeps the token count', async () => {
    const h = aiHarness({ responder: () => 'garbage' });
    await h.triage.run('item-1');
    expect(h.client.requests).toHaveLength(3);
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({ promptVersion: 'triage_v1', model: 'm-triage' }),
    );
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'AI_OUTPUT_INVALID',
    });
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.intakeItem.failed',
      expect.objectContaining({ step: 'triage', reason: 'AI_OUTPUT_INVALID' }),
    );
    expect(h.queue.enqueue).not.toHaveBeenCalled();
  });

  it('lets a model transport error propagate so the job is retried', async () => {
    const h = aiHarness({
      responder: () => {
        throw new Error('overloaded');
      },
    });
    await expect(h.triage.run('item-1')).rejects.toThrow('overloaded');
    expect(h.intakeRepo.update).not.toHaveBeenCalled();
  });

  it('does not ask the model again for an item that is already triaged', async () => {
    const h = aiHarness({
      responder: () => triage('benefit'),
      item: item({ status: 'in_processing', triageLabel: 'alert', localRelevance: 'city' }),
    });
    await h.triage.run('item-1');
    expect(h.client.requests).toHaveLength(0);
    expect(h.queue.enqueue).toHaveBeenCalledTimes(1);
  });

  it('skips an item that is not in processing, and fails one with no pages', async () => {
    const skipped = aiHarness({
      responder: () => triage('benefit'),
      item: item({ status: 'new' }),
    });
    await skipped.triage.run('item-1');
    expect(skipped.client.requests).toHaveLength(0);

    const none = aiHarness({
      responder: () => triage('benefit'),
      document: null,
    });
    await none.triage.run('item-1');
    expect(none.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'no_pages',
    });
  });

  it('passes page text of an HTML item to the model', async () => {
    const h = aiHarness({
      responder: () => triage('alert'),
      item: item({ status: 'in_processing', rawText: 'बिजली बंद रहेगी' }),
    });
    await h.triage.run('item-1');
    expect(h.client.requests[0]?.text).toContain('बिजली बंद रहेगी');
  });
});

describe('triage wiring', () => {
  it('has a job keyed by item and step', () => {
    const job = new TriageJob({ run: jest.fn() } as never);
    expect(job.name).toBe('processing.triage');
    expect(job.idempotencyKey({ intakeItemId: 'x' })).toBe('x:triage');
  });

  it('queues triage when a document is rendered, and survives a queue error', async () => {
    const enqueue = jest.fn(async () => 'j');
    const job = new TriageJob({ run: jest.fn() } as never);
    const listener = new DocumentRenderedListener({ enqueue } as never, job);
    await listener.onRendered({ intakeItemId: 'item-1' } as never);
    expect(enqueue).toHaveBeenCalledWith(job, { intakeItemId: 'item-1' });
    enqueue.mockRejectedValueOnce(new Error('db down'));
    await expect(listener.onRendered({ intakeItemId: 'item-1' } as never)).resolves.toBeUndefined();
  });
});
