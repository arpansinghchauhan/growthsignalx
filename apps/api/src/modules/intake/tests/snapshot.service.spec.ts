import { Logger } from '@nestjs/common';
import { FetchError } from '../../collection/http/fetch-error';
import { sourceRow } from '../../collection/tests/collection-fakes';
import { RenderJobProducer } from '../../processing/jobs/render.definition';
import { DocumentStoreService } from '../services/document-store.service';
import { SnapshotService } from '../services/snapshot.service';
import { FakeDocuments, FakeIntake } from './fakes';

const URL = 'https://site.example.gov.in/n';

function setup() {
  Logger.overrideLogger(false);
  const intake = new FakeIntake();
  const documents = new FakeDocuments();
  const queued: object[] = [];
  const http = {
    get: jest.fn(async () => ({
      url: URL,
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: Buffer.from('<html>notice</html>'),
    })),
  };
  const store = new DocumentStoreService(documents as never, { put: async () => {} } as never);
  const service = new SnapshotService(
    intake as never,
    { findById: async () => sourceRow() } as never,
    documents as never,
    store,
    http as never,
    { enqueue: async (_job: unknown, data: object) => void queued.push(data) } as never,
    new RenderJobProducer(),
  );
  const add = (extra: object = {}) =>
    intake.createSubmitted({
      id: 'i1',
      route: 'manual_link',
      sourceId: 'src-1',
      submittedBy: 'u1',
      createdBy: 'u1',
      ...extra,
    });
  return { intake, documents, queued, http, service, add };
}

describe('SnapshotService', () => {
  it('archives the page, attaches it and queues the render', async () => {
    const { intake, documents, queued, service, add } = setup();
    await add();
    await service.run('i1', URL);
    expect(documents.rows[0]).toMatchObject({ originUrl: URL, mimeType: 'text/html' });
    expect(intake.rows[0]!.documentId).toBe(documents.rows[0]!.id);
    expect(queued).toEqual([{ intakeItemId: 'i1' }]);
  });

  it('keeps the screenshot as evidence and flags the page copy as unchecked', async () => {
    const { intake, documents, queued, service, add } = setup();
    await add({ documentId: 'shot', screenshotKey: 'k' });
    await service.run('i1', URL);
    expect(intake.rows[0]!.documentId).toBe('shot');
    expect(documents.marked).toEqual([documents.rows[0]!.id]);
    expect(documents.rows[0]!.originUrl).toBe(`${URL}#gsx-snapshot`);
    expect(queued).toEqual([]);
  });

  it('fails an item whose only page cannot be fetched politely', async () => {
    const { intake, http, service, add } = setup();
    http.get.mockRejectedValue(new FetchError('blocked', 'login wall'));
    await add();
    await service.run('i1', URL);
    expect(intake.rows[0]).toMatchObject({
      status: 'failed',
      error: 'snapshot_unfetchable:blocked',
    });
  });

  it('leaves an item with a screenshot alone when the page cannot be fetched', async () => {
    const { intake, http, service, add } = setup();
    http.get.mockRejectedValue(new FetchError('blocked', 'login wall'));
    await add({ documentId: 'shot', screenshotKey: 'k' });
    await service.run('i1', URL);
    expect(intake.rows[0]!.status).toBe('new');
  });

  it('only queues the render again on a retry after the page was attached', async () => {
    const { http, queued, service, add } = setup();
    await add({ documentId: 'page' });
    await service.run('i1', URL);
    expect(http.get).not.toHaveBeenCalled();
    expect(queued).toEqual([{ intakeItemId: 'i1' }]);
  });

  it('marks an item a duplicate when another item already has the same page', async () => {
    const { intake, service, add } = setup();
    await add();
    await service.run('i1', URL);
    await add({ id: 'i2' });
    await service.run('i2', URL);
    expect(intake.rows[1]).toMatchObject({ status: 'triaged_out', triageReason: 'duplicate' });
  });

  it('lets our own errors fail the job so it is retried', async () => {
    const { http, service, add } = setup();
    http.get.mockRejectedValue(new Error('storage down'));
    await add();
    await expect(service.run('i1', URL)).rejects.toThrow('storage down');
  });
});
