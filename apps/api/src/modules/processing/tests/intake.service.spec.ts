import { DocumentArchivedListener } from '../listeners/document-archived.listener';
import { RenderJob } from '../jobs/render.job';
import { IntakeService } from '../services/intake.service';
import type { RenderService } from '../services/render.service';
import { item } from './fakes';

function setup(method: 'rss' | 'html_list' = 'html_list', created = true) {
  const intake = {
    createForDocumentIfNew: jest.fn(async () => created),
    findByDocumentId: jest.fn(async () => item()),
  };
  const sources = { findById: jest.fn(async () => ({ id: 'src-1', method })) };
  const queue = { enqueue: jest.fn(async () => 'job-1') };
  const renders = { run: jest.fn(async () => undefined) };
  const job = new RenderJob(renders as unknown as RenderService);
  const service = new IntakeService(intake as never, sources as never, queue as never, job);
  return { service, intake, sources, queue, renders, job };
}

describe('IntakeService', () => {
  it('opens one scraper item for an archived document and queues its render', async () => {
    const s = setup();
    await expect(s.service.openForDocument('doc-1', 'src-1')).resolves.toBe('item-1');
    expect(s.intake.createForDocumentIfNew).toHaveBeenCalledWith(
      expect.objectContaining({ route: 'scraper', sourceId: 'src-1', documentId: 'doc-1' }),
    );
    expect(s.queue.enqueue).toHaveBeenCalledWith(s.job, { intakeItemId: 'item-1' });
  });

  it('uses the feed route for an RSS source', async () => {
    const s = setup('rss');
    await s.service.openForDocument('doc-1', 'src-1');
    expect(s.intake.createForDocumentIfNew).toHaveBeenCalledWith(
      expect.objectContaining({ route: 'feed' }),
    );
  });

  it('is safe to repeat: an existing item is reused and the render job key stays the same', async () => {
    const s = setup('html_list', false);
    await s.service.openForDocument('doc-1', 'src-1');
    expect(s.queue.enqueue).toHaveBeenCalledWith(s.job, { intakeItemId: 'item-1' });
    expect(s.job.idempotencyKey({ intakeItemId: 'item-1' })).toBe('item-1:render');
  });
});

describe('DocumentArchivedListener', () => {
  it('opens an intake item for the archived document', async () => {
    const openForDocument = jest.fn(async () => 'item-1');
    const listener = new DocumentArchivedListener({ openForDocument } as unknown as IntakeService);
    await listener.onArchived({ documentId: 'doc-1', sourceId: 'src-1' } as never);
    expect(openForDocument).toHaveBeenCalledWith('doc-1', 'src-1');
  });

  it('swallows a failure so the fetch run that emitted the event is not broken', async () => {
    const openForDocument = jest.fn(async () => {
      throw new Error('queue down');
    });
    const listener = new DocumentArchivedListener({ openForDocument } as unknown as IntakeService);
    await expect(
      listener.onArchived({ documentId: 'doc-1', sourceId: 'src-1' } as never),
    ).resolves.toBeUndefined();
  });
});

describe('RenderJob', () => {
  it('is idempotent per intake item and step, and retries twice', () => {
    const s = setup();
    expect(s.job.name).toBe('processing.render');
    expect(s.job.idempotencyKey({ intakeItemId: 'a' })).toBe('a:render');
    expect(s.job.retry).toEqual({ retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true });
  });

  it('hands the item to the render service', async () => {
    const s = setup();
    await s.job.handle({ intakeItemId: 'a' });
    expect(s.renders.run).toHaveBeenCalledWith('a');
  });
});
