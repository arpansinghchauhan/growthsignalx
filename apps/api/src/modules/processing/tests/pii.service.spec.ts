import type { AppConfig } from '../../../core/config/app-config';
import type { StorageService } from '../../../core/storage/storage.service';
import type { DocumentRepository } from '../../collection/repositories/document.repository';
import { AiCallService } from '../ai/ai-call.service';
import { MockAiClient, type MockResponder } from '../ai/mock-ai-client';
import { PiiIncompleteError } from '../services/pii.service';
import { PiiJob } from '../jobs/pii.job';
import { RecordDraftedListener } from '../listeners/record-drafted.listener';
import { PiiCheckedEvent, RecordDraftedEvent } from '../events/processing-events';
import type { DedupeJob } from '../jobs/dedupe.job';
import { hasPersonalData } from '../pii/personal-data';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import type {
  PiiSideEffects,
  PiiUpdate,
  RecordForPii,
  RecordRepository,
} from '../repositories/record.repository';
import { PiiStaleSnapshotError } from '../repositories/record.repository';
import { PiiFailedError, PiiService } from '../services/pii.service';
import { document, item } from './fakes';

// Synthetic data only: invented names and numbers.
const NAME = 'Testnaam Kumar';
const NAME_HI = 'टेस्टनाम देवी';
const PHONE = '9876543210';
const AADHAAR = '2345 6789 0123';
const config = {
  processing: { renderMaxPages: 30, modelTriage: 'm-triage' },
} as AppConfig;

function record(overrides: Partial<RecordForPii> = {}): RecordForPii {
  return {
    id: 'rec-1',
    slug: 'record-rec-1xxx',
    lifecycle: 'draft',
    publishedAt: null,
    version: 1,
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    piiCheckedAt: null,
    piiCheckedVersion: null,
    titleHi: 'आवंटन सूची',
    summaryHi: `सूची में ${NAME} और ${NAME_HI} के नाम हैं, फोन ${PHONE}।`,
    whatToDoHi: `${NAME_HI} से संपर्क करें`,
    issuingBody: 'कानपुर विकास प्राधिकरण',
    tags: ['आवंटन', NAME],
    suggestedAudiences: [],
    suggestedAreas: ['टेस्ट नगर'],
    hasPersonalDataRisk: false,
    sourceDocumentIds: ['doc-1'],
    evidence: [
      {
        id: 'e1',
        fieldName: 'lastDate',
        value: '2026-12-31',
        quote: `अंतिम तिथि 31/12/2026, ${PHONE}`,
      },
      { id: 'e2', fieldName: 'contact', value: PHONE, quote: `संपर्क ${PHONE}` },
      { id: 'e3', fieldName: 'applicantName', value: NAME, quote: NAME },
      { id: 'e4', fieldName: 'fee', value: 1500, quote: 'शुल्क ₹1,500' },
    ],
    ...overrides,
  };
}

function build(options: {
  record?: RecordForPii | null;
  responder: MockResponder;
  rawText?: string | null;
  pageKeys?: string[];
  pageCount?: number;
  itemError?: string | null;
  reservation?: { status: 'reserved'; attempt: number } | { status: 'obsolete' | 'terminal' };
}) {
  const current = item({
    status: 'linked',
    recordId: 'rec-1',
    rawText: options.rawText ?? null,
    error: options.itemError ?? null,
  });
  const rec = options.record === undefined ? record() : options.record;
  const intakeRepo = {
    findById: jest.fn(async () => current),
    findByRecordId: jest.fn(async () => [current]),
    update: jest.fn(async () => undefined),
  };
  const documents = {
    findById: jest.fn(async () =>
      document({
        pageImageKeys: options.pageKeys ?? ['p/1.png'],
        pageCount: options.pageCount ?? 1,
      }),
    ),
  };
  const records = {
    findForPii: jest.fn(async () => rec),
    applyPii: jest.fn<Promise<void>, [string, PiiUpdate, PiiSideEffects]>(async () => undefined),
    reserveAttempt: jest.fn(async () => options.reservation ?? { status: 'reserved', attempt: 1 }),
    recordPiiOutcome: jest.fn(async () => true),
  };
  const storage = { get: jest.fn(async () => Buffer.from('png')) };
  const events = { emit: jest.fn() };
  const client = new MockAiClient(options.responder);
  const service = new PiiService(
    intakeRepo as unknown as IntakeItemRepository,
    documents as unknown as DocumentRepository,
    records as unknown as RecordRepository,
    storage as unknown as StorageService,
    new AiCallService(client),
    config,
    events as never,
  );
  return { service, intakeRepo, documents, records, events, client };
}

const allottees = () =>
  JSON.stringify({ containsPersonalData: true, personalValues: [NAME, NAME_HI, PHONE, AADHAAR] });

function everyText(update: PiiUpdate): string[] {
  return [
    update.titleHi,
    update.summaryHi ?? '',
    update.whatToDoHi ?? '',
    update.issuingBody ?? '',
    ...update.tags,
    ...update.suggestedAudiences,
    ...update.suggestedAreas,
    ...update.evidenceQuotes.map((row) => row.quote),
  ];
}

describe('PiiService', () => {
  it('sets both flags for a document with an allottee list (acceptance criterion)', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    expect(h.records.applyPii.mock.calls[0]![2].flagDocuments).toBe(true);
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(update.hasPersonalDataRisk).toBe(true);
  });

  it('leaves no name or phone from the list in any record text or evidence quote', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    const joined = everyText(update).join('\n');
    for (const secret of [NAME, NAME_HI, PHONE, AADHAAR]) expect(joined).not.toContain(secret);
    expect(hasPersonalData(joined, [NAME, NAME_HI, PHONE, AADHAAR])).toBe(false);
  });

  it('removes evidence rows whose value is personal and keeps the public ones', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect([...update.evidenceDeleteIds].sort()).toEqual(['e2', 'e3']);
    expect(update.evidenceQuotes.map((row) => row.id)).toEqual(['e1']);
    expect(update.evidenceQuotes[0]!.quote).toContain('अंतिम तिथि 31/12/2026');
  });

  it('keeps the Hindi public text that carries no personal data', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(update.titleHi).toBe('आवंटन सूची');
    expect(update.issuingBody).toBe('कानपुर विकास प्राधिकरण');
    expect(update.suggestedAreas).toEqual(['टेस्ट नगर']);
  });

  it('strips the page text kept on the intake item', async () => {
    const h = build({ responder: allottees, rawText: `सूची: ${NAME} ${PHONE}` });
    await h.service.run('item-1');
    const patch = h.records.applyPii.mock.calls[0]![2].intakeUpdates[0]!.data;
    expect(patch.rawText).not.toContain(NAME);
    expect(patch.rawText).not.toContain(PHONE);
  });

  it('strips regex-detectable values even when the model reports nothing', async () => {
    const h = build({ responder: () => '{"containsPersonalData": false, "personalValues": []}' });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(everyText(update).join('\n')).not.toContain(PHONE);
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(h.records.applyPii.mock.calls[0]![2].flagDocuments).toBe(true);
  });

  it('sets no flag for a notice with no personal data', async () => {
    const clean = record({
      summaryHi: 'अंतिम तिथि बढ़ाई गई।',
      whatToDoHi: null,
      tags: ['सूचना'],
      evidence: [
        { id: 'e1', fieldName: 'lastDate', value: '2026-12-31', quote: 'अंतिम तिथि 31/12/2026' },
      ],
    });
    const h = build({
      record: clean,
      responder: () => '{"containsPersonalData": false, "personalValues": []}',
    });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(update.hasPersonalDataRisk).toBe(false);
    expect(update.evidenceDeleteIds).toEqual([]);
    expect(h.records.applyPii.mock.calls[0]![2].flagDocuments).toBe(false);
  });

  it('never clears a flag that is already set', async () => {
    const h = build({
      record: record({
        hasPersonalDataRisk: true,
        summaryHi: null,
        whatToDoHi: null,
        tags: [],
        evidence: [],
      }),
      responder: () => '{"containsPersonalData": false, "personalValues": []}',
    });
    await h.service.run('item-1');
    expect(h.records.applyPii.mock.calls[0]![1].hasPersonalDataRisk).toBe(true);
  });

  it('fails closed when the model answer is invalid: stripped and flagged, never completed', async () => {
    const h = build({ responder: () => 'not json' });
    await expect(h.service.run('item-1')).rejects.toThrow('model_output_invalid');
    expect(h.client.requests).toHaveLength(3);
    const [, update, side] = h.records.applyPii.mock.calls[0]!;
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(side).toMatchObject({ flagDocuments: true, complete: false });
    expect(side.outcome).toEqual({ reason: 'model_output_invalid', attempts: 1 });
    expect(everyText(update).join('\n')).not.toContain(PHONE);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it.each([
    ['a missing personalValues list', '{"containsPersonalData": false}'],
    ['a missing flag', '{"personalValues": []}'],
    [
      'a flag with no values and nothing else found',
      '{"containsPersonalData": true, "personalValues": []}',
    ],
    [
      'values listed under a false flag',
      '{"containsPersonalData": false, "personalValues": ["Testnaam Kumar"]}',
    ],
  ])('is incomplete for %s: no completion, no checked event', async (_name, answer) => {
    const clean = record({
      summaryHi: 'अंतिम तिथि बढ़ाई गई।',
      whatToDoHi: null,
      tags: [],
      evidence: [],
    });
    const h = build({ record: clean, responder: () => answer });
    await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
    const [, update, side] = h.records.applyPii.mock.calls[0]!;
    expect(side.complete).toBe(false);
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('is incomplete when the pages read do not cover the document', async () => {
    const limited = build({
      responder: allottees,
      pageKeys: ['p/1.png', 'p/2.png', 'p/3.png'],
      pageCount: 3,
    });
    (limited.service as unknown as { config: AppConfig }).config = {
      processing: { renderMaxPages: 2, modelTriage: 'm-triage' },
    } as AppConfig;
    await expect(limited.service.run('item-1')).rejects.toThrow('pages_not_covered');
    expect(limited.records.applyPii.mock.calls[0]![2].complete).toBe(false);
    const truncated = build({ responder: allottees, pageCount: 5 });
    await expect(truncated.service.run('item-1')).rejects.toThrow('pages_not_covered');
    expect(truncated.events.emit).not.toHaveBeenCalled();
  });

  it('marks a complete check as completed and clears any earlier error', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    const side = h.records.applyPii.mock.calls[0]![2];
    expect(side.complete).toBe(true);
    expect(side.outcome).toBeNull();
  });

  it('stays incomplete when the model flags personal data with no values, even if a phone is found', async () => {
    const h = build({ responder: () => '{"containsPersonalData": true, "personalValues": []}' });
    await expect(h.service.run('item-1')).rejects.toThrow('model_flagged_without_values');
    const [, update, side] = h.records.applyPii.mock.calls[0]!;
    expect(side.complete).toBe(false);
    expect(everyText(update).join('\n')).not.toContain(PHONE);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('rejects a truncated model answer as incomplete', async () => {
    const h = build({ responder: allottees });
    const truncating = {
      complete: async (request: Parameters<MockAiClient['complete']>[0]) => ({
        ...(await h.client.complete(request)),
        stopReason: 'max_tokens',
      }),
    };
    (h.service as unknown as { ai: AiCallService }).ai = new AiCallService(truncating);
    await expect(h.service.run('item-1')).rejects.toThrow('model_output_invalid');
    expect(h.records.applyPii.mock.calls[0]![2].complete).toBe(false);
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('passes the analysed version and publication state to persistence', async () => {
    const h = build({ responder: allottees, record: record({ version: 7 }) });
    await h.service.run('item-1');
    expect(h.records.applyPii.mock.calls[0]![2].expected).toEqual({
      version: 7,
      lifecycle: 'draft',
      updatedAt: new Date('2026-12-01T00:00:00Z'),
      publishedAt: null,
    });
  });

  describe('public slug', () => {
    it('keeps an opaque slug while the check is incomplete, even for a clean title', async () => {
      const h = build({ responder: () => 'not json', record: record({ titleHi: 'आवंटन सूची' }) });
      await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
      expect(h.records.applyPii.mock.calls[0]![1].slug).toBe('record-rec-1');
    });

    it('keeps an opaque slug for an incomplete check on a title with a synthetic name', async () => {
      const h = build({
        responder: () => 'not json',
        record: record({ titleHi: `${NAME} सूची ${PHONE}` }),
      });
      await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
      const slug = h.records.applyPii.mock.calls[0]![1].slug!;
      expect(slug).toBe('record-rec-1');
    });

    const none = () => '{"containsPersonalData": false, "personalValues": []}';
    const slugOf = async (titleHi: string, extra: Partial<RecordForPii> = {}) => {
      const h = build({
        record: record({
          titleHi,
          summaryHi: null,
          whatToDoHi: null,
          tags: [],
          evidence: [],
          ...extra,
        }),
        responder: none,
      });
      await h.service.run('item-1');
      return h.records.applyPii.mock.calls[0]![1].slug;
    };

    it('derives a readable slug from the stripped title of an unpublished draft', async () => {
      expect(await slugOf('आवंटन सूची')).toBe('avantan-suchi-rec-1');
    });

    it('never lets a phone number or name in a Hindi or Latin title reach the slug', async () => {
      for (const title of [
        `Testnaam Kumar ${PHONE} सूची`,
        `${NAME_HI} ${PHONE}`,
        `सूची ${AADHAAR}`,
      ]) {
        const slug = await slugOf(title);
        expect(slug).toMatch(/^record-/);
        expect(slug).not.toContain('9876');
        expect(slug).not.toContain('testnaam');
      }
    });

    it('remediates an existing unpublished draft whose slug already holds the number', async () => {
      const slug = await slugOf('सूची', { slug: `list-${PHONE}-rec-1xxx` });
      expect(slug).not.toContain(PHONE);
    });

    it('never rewrites a published URL', async () => {
      const h = build({
        record: record({
          lifecycle: 'published',
          publishedAt: new Date(),
          summaryHi: null,
          whatToDoHi: null,
          tags: [],
          evidence: [],
        }),
        responder: none,
      });
      await h.service.run('item-1');
      expect(h.records.applyPii.mock.calls[0]![1].slug).toBeUndefined();
    });

    it('treats a published record whose slug already carries a number as incomplete', async () => {
      const h = build({
        record: record({
          lifecycle: 'published',
          publishedAt: new Date(),
          slug: `list-${PHONE}-aaaaaaaa`,
          summaryHi: null,
          whatToDoHi: null,
          tags: [],
          evidence: [],
        }),
        responder: none,
      });
      await expect(h.service.run('item-1')).rejects.toThrow('published_slug_unsafe');
      expect(h.records.applyPii.mock.calls[0]![1].slug).toBeUndefined();
    });
  });

  it('lets a transport error through so the queue retries, writing nothing', async () => {
    const h = build({
      responder: () => {
        throw new Error('rate limited');
      },
    });
    await expect(h.service.run('item-1')).rejects.toThrow('rate limited');
    expect(h.records.applyPii).not.toHaveBeenCalled();
  });

  it('sends the page images to the pii task and logs no value', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    expect(h.client.requests[0]).toMatchObject({ task: 'pii', model: 'm-triage' });
    expect(h.client.requests[0]!.images).toHaveLength(1);
    expect(h.client.requests[0]!.text).not.toContain(NAME);
  });

  it('records prompt, model and tokens on the intake item and emits the checked event', async () => {
    const h = build({ responder: allottees });
    await h.service.run('item-1');
    const patch = h.records.applyPii.mock.calls[0]![2].intakeUpdates[0]!.data;
    expect(patch).toMatchObject({ promptVersion: 'pii_v1', model: 'm-triage' });
    expect(patch.tokensIn).toBeGreaterThan(0);
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.pii.checked',
      expect.objectContaining({ recordId: 'rec-1', containsPersonalData: true }),
    );
  });

  it('is safe to run again on already-stripped text', async () => {
    const first = build({ responder: allottees });
    await first.service.run('item-1');
    const stripped = first.records.applyPii.mock.calls[0]![1];
    const second = build({
      responder: allottees,
      record: record({
        titleHi: stripped.titleHi,
        summaryHi: stripped.summaryHi,
        whatToDoHi: stripped.whatToDoHi,
        issuingBody: stripped.issuingBody,
        tags: stripped.tags,
        suggestedAreas: stripped.suggestedAreas,
        hasPersonalDataRisk: true,
        evidence: [],
      }),
    });
    await second.service.run('item-1');
    const again = second.records.applyPii.mock.calls[0]![1];
    expect(again.summaryHi).toBe(stripped.summaryHi);
    expect(again.hasPersonalDataRisk).toBe(true);
  });

  it('skips an item with no record and reports a missing record as a failure', async () => {
    const none = build({ record: null, responder: allottees });
    await none.service.run('item-1');
    expect(none.records.applyPii).not.toHaveBeenCalled();
    expect(none.events.emit).toHaveBeenCalledWith(
      'processing.intakeItem.failed',
      expect.objectContaining({ step: 'pii', reason: 'record_or_document_missing' }),
    );
  });
});

describe('PiiJob and RecordDraftedListener', () => {
  const dedupeJob = { name: 'processing.dedupe' } as DedupeJob;

  it('keys the job by intake item and step, and by record version for a re-check', () => {
    const job = new PiiJob({ run: jest.fn() } as unknown as PiiService);
    expect(job.name).toBe('processing.pii');
    expect(job.idempotencyKey({ intakeItemId: 'item-9' })).toBe('item-9:pii');
    // A check for a new version is never suppressed by older work on the same item still queued or running.
    expect(job.idempotencyKey({ intakeItemId: 'item-9', recordVersion: 4 })).toBe('item-9:pii:v4');
    expect(job.idempotencyKey({ intakeItemId: 'item-9', recordVersion: 4 })).not.toBe(
      job.idempotencyKey({ intakeItemId: 'item-9', recordVersion: 3 }),
    );
  });

  it('a drafted record goes to the pii check and NOT straight to dedupe; a queue failure is survived', async () => {
    const job = new PiiJob({ run: jest.fn() } as unknown as PiiService);
    const queue = { enqueue: jest.fn(async () => 'j') };
    const listener = new RecordDraftedListener(queue as never, job, dedupeJob);
    await listener.onDrafted(new RecordDraftedEvent('rec-1', 'item-1'));
    expect(queue.enqueue).toHaveBeenCalledTimes(1);
    expect(queue.enqueue).toHaveBeenCalledWith(job, {
      intakeItemId: 'item-1',
      recordId: 'rec-1',
    });
    expect(queue.enqueue).not.toHaveBeenCalledWith(dedupeJob, expect.anything());
    queue.enqueue.mockRejectedValueOnce(new Error('down'));
    await expect(
      listener.onDrafted(new RecordDraftedEvent('rec-1', 'item-1')),
    ).resolves.toBeUndefined();
  });

  it('only a completed check (processing.pii.checked) queues dedupe, and a failure there is survived', async () => {
    const job = new PiiJob({ run: jest.fn() } as unknown as PiiService);
    const queue = { enqueue: jest.fn(async () => 'j') };
    const listener = new RecordDraftedListener(queue as never, job, dedupeJob);
    await listener.onPiiChecked(new PiiCheckedEvent('rec-1', 'item-1', false));
    expect(queue.enqueue).toHaveBeenCalledWith(dedupeJob, { recordId: 'rec-1' });
    queue.enqueue.mockRejectedValueOnce(new Error('down'));
    await expect(
      listener.onPiiChecked(new PiiCheckedEvent('rec-1', 'item-1', false)),
    ).resolves.toBeUndefined();
  });

  it('a failed or incomplete check emits no checked event, so dedupe is never queued', async () => {
    const h = build({ responder: () => 'not json' });
    await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
    expect(h.events.emit).not.toHaveBeenCalledWith('processing.pii.checked', expect.anything());
  });
});

describe('PiiService on a record with several source documents (after a merge)', () => {
  const second = '9123456780';
  function buildMulti(
    responder: MockResponder,
    failSecondDocument = false,
    sourceDocumentIds = ['doc-1', 'doc-2'],
    missingDocuments: string[] = [],
  ) {
    const first = item({
      id: 'item-1',
      documentId: 'doc-1',
      recordId: 'rec-1',
      rawText: `सूची ${NAME}`,
    });
    const moved = item({
      id: 'item-2',
      documentId: 'doc-2',
      recordId: 'rec-1',
      rawText: `संपर्क ${second}`,
    });
    const items = [first, moved];
    const documents = {
      findById: jest.fn(async (id: string) =>
        missingDocuments.includes(id)
          ? null
          : document({
              id,
              pageImageKeys: failSecondDocument && id === 'doc-2' ? [] : ['p/1.png'],
              pageCount: 1,
            }),
      ),
    };
    const records = {
      findForPii: jest.fn(async () =>
        record({ summaryHi: `सूची में ${NAME} का फोन ${second}`, evidence: [], sourceDocumentIds }),
      ),
      applyPii: jest.fn<Promise<void>, [string, PiiUpdate, PiiSideEffects]>(async () => undefined),
      reserveAttempt: jest.fn(async () => ({ status: 'reserved', attempt: 1 })),
      recordPiiOutcome: jest.fn(async () => true),
    };
    const intake = {
      findById: jest.fn(async (id: string) => items.find((row) => row.id === id) ?? null),
      findByRecordId: jest.fn(async () => items),
      update: jest.fn(async () => undefined),
    };
    const events = { emit: jest.fn() };
    const client = new MockAiClient(responder);
    const service = new PiiService(
      intake as unknown as IntakeItemRepository,
      documents as unknown as DocumentRepository,
      records as unknown as RecordRepository,
      { get: jest.fn(async () => Buffer.from('png')) } as unknown as StorageService,
      new AiCallService(client),
      config,
      events as never,
    );
    return { service, records, events, client, intake };
  }

  it('reads every source document and strips the union of what each lists', async () => {
    let call = 0;
    const h = buildMulti(() =>
      JSON.stringify({
        containsPersonalData: true,
        personalValues: ++call === 1 ? [NAME] : [second],
      }),
    );
    await h.service.run('item-1');
    expect(h.client.requests.filter((r) => r.task === 'pii')).toHaveLength(2);
    const [, update, side] = h.records.applyPii.mock.calls[0]!;
    expect(everyText(update).join(' ')).not.toContain(NAME);
    expect(everyText(update).join(' ')).not.toContain(second);
    expect(side.documentIds).toEqual(['doc-1', 'doc-2']);
    expect(side.intakeUpdates.map((row) => row.intakeItemId)).toEqual(['item-1', 'item-2']);
    for (const row of side.intakeUpdates) {
      expect(row.data.rawText ?? '').not.toContain(NAME);
      expect(row.data.rawText ?? '').not.toContain(second);
    }
    expect(side.complete).toBe(true);
    expect(h.events.emit).toHaveBeenCalledWith('processing.pii.checked', expect.anything());
  });

  it('a document that flags personal data with no values cannot be masked by another document that lists names', async () => {
    let call = 0;
    const h = buildMulti(() =>
      JSON.stringify(
        ++call === 1
          ? { containsPersonalData: true, personalValues: [NAME] }
          : { containsPersonalData: true, personalValues: [] },
      ),
    );
    await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
    const side = h.records.applyPii.mock.calls[0]![2];
    expect(side.complete).toBe(false);
    expect(side.flagDocuments).toBe(true);
    expect(side.outcome).toEqual({ reason: 'model_flagged_without_values', attempts: 1 });
    expect(h.events.emit).not.toHaveBeenCalledWith('processing.pii.checked', expect.anything());
  });

  it('also reads a document the record rests on through its sources or evidence that no intake item links to', async () => {
    const h = buildMulti(
      () => JSON.stringify({ containsPersonalData: true, personalValues: [NAME] }),
      false,
      ['doc-1', 'doc-2', 'doc-orphan'],
    );
    await h.service.run('item-1');
    expect(h.client.requests.filter((r) => r.task === 'pii')).toHaveLength(3);
    const side = h.records.applyPii.mock.calls[0]![2];
    expect(side.documentIds).toEqual(['doc-1', 'doc-2', 'doc-orphan']);
    expect(side.intakeUpdates.map((row) => row.intakeItemId)).toEqual(['item-1', 'item-2']);
    expect(side.complete).toBe(true);
  });

  it('a source document that cannot be found fails the check and certifies nothing', async () => {
    const h = buildMulti(
      () => JSON.stringify({ containsPersonalData: false, personalValues: [] }),
      false,
      ['doc-1', 'doc-2', 'doc-gone'],
      ['doc-gone'],
    );
    await h.service.run('item-1');
    expect(h.records.applyPii).not.toHaveBeenCalled();
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.intakeItem.failed',
      expect.objectContaining({ step: 'pii', reason: 'record_or_document_missing' }),
    );
    expect(h.events.emit).not.toHaveBeenCalledWith('processing.pii.checked', expect.anything());
    // Durable and terminal at this version, so no sweep or retry repeats it.
    expect(h.records.recordPiiOutcome).toHaveBeenCalledWith(
      { recordId: 'rec-1', version: 1, attempt: 1 },
      { kind: 'failed', reason: 'record_or_document_missing', attempts: 3 },
    );
    expect(h.client.requests).toHaveLength(0);
  });

  it('is never certified when ANY source document could not be read completely', async () => {
    const h = buildMulti(
      () => JSON.stringify({ containsPersonalData: true, personalValues: [NAME] }),
      true,
    );
    await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiIncompleteError);
    const side = h.records.applyPii.mock.calls[0]![2];
    expect(side.complete).toBe(false);
    expect(side.flagDocuments).toBe(true);
    expect(h.events.emit).not.toHaveBeenCalledWith('processing.pii.checked', expect.anything());
  });
});

describe('PiiService: obsolete, certified, published and bounded work', () => {
  const clean = () => JSON.stringify({ containsPersonalData: false, personalValues: [] });
  const cleanRecord = (overrides: Partial<RecordForPii> = {}) =>
    record({
      summaryHi: 'सूचना',
      whatToDoHi: null,
      tags: [],
      suggestedAreas: [],
      evidence: [],
      ...overrides,
    });

  it('a record already certified at its current version costs no model call and no write', async () => {
    const h = build({
      responder: clean,
      record: cleanRecord({ version: 4, piiCheckedAt: new Date(), piiCheckedVersion: 4 }),
    });
    await h.service.run('item-1');
    expect(h.client.requests).toHaveLength(0);
    expect(h.records.applyPii).not.toHaveBeenCalled();
    expect(h.events.emit).not.toHaveBeenCalled();
  });

  it('a job queued for an older record version is a no-op: the current version has its own check', async () => {
    const h = build({ responder: clean, record: cleanRecord({ version: 5 }) });
    await h.service.run('item-1', { recordVersion: 4 });
    expect(h.client.requests).toHaveLength(0);
    expect(h.records.applyPii).not.toHaveBeenCalled();
    await h.service.run('item-1', { recordVersion: 5 });
    expect(h.client.requests.length).toBeGreaterThan(0);
  });

  it.each([
    ['published', { lifecycle: 'published', publishedAt: new Date('2026-12-01T00:00:00Z') }],
    [
      'unpublished after publication',
      { lifecycle: 'unpublished', publishedAt: new Date('2026-12-01T00:00:00Z') },
    ],
  ])(
    'a %s record whose public text or evidence carries the listed names is never rewritten',
    async (_n, state) => {
      const h = build({ responder: allottees, record: record(state) });
      await expect(h.service.run('item-1')).rejects.toMatchObject({
        reason: 'published_content_needs_review',
        terminal: true,
      });
      const side = h.records.applyPii.mock.calls[0]![2];
      expect(side.contentFrozen).toBe(true);
      expect(side.complete).toBe(false);
      expect(side.flagDocuments).toBe(true);
      expect(h.records.applyPii.mock.calls[0]![1].hasPersonalDataRisk).toBe(true);
      expect(side.outcome).toEqual({ reason: 'published_content_needs_review', attempts: 3 });
      expect(h.events.emit).not.toHaveBeenCalledWith('processing.pii.checked', expect.anything());
    },
  );

  it('a published record with nothing to change is certified, content frozen', async () => {
    const h = build({
      responder: clean,
      record: cleanRecord({
        lifecycle: 'published',
        publishedAt: new Date('2026-12-01T00:00:00Z'),
      }),
    });
    await h.service.run('item-1');
    const side = h.records.applyPii.mock.calls[0]![2];
    expect(side).toMatchObject({ contentFrozen: true, complete: true });
    expect(h.events.emit).toHaveBeenCalledWith('processing.pii.checked', expect.anything());
  });

  it('reserves the attempt before any document or model work, for the record and version it read', async () => {
    const h = build({ responder: clean, record: cleanRecord({ version: 6 }) });
    await h.service.run('item-1');
    expect(h.records.reserveAttempt).toHaveBeenCalledWith('rec-1', 'item-1', 6, 3);
    expect(h.records.reserveAttempt.mock.invocationCallOrder[0]!).toBeLessThan(
      h.client.requests.length ? h.records.applyPii.mock.invocationCallOrder[0]! : Infinity,
    );
  });

  it.each([
    ['terminal (the attempts at this version are used up)', { status: 'terminal' as const }],
    [
      'obsolete (the record moved, was relinked or certified meanwhile)',
      { status: 'obsolete' as const },
    ],
  ])(
    'a reservation that is %s ends the run before any model call or write',
    async (_n, reservation) => {
      const h = build({ responder: clean, reservation });
      await h.service.run('item-1');
      expect(h.client.requests).toHaveLength(0);
      expect(h.documents.findById).not.toHaveBeenCalled();
      expect(h.records.applyPii).not.toHaveBeenCalled();
      expect(h.events.emit).not.toHaveBeenCalled();
    },
  );

  it('a job whose intake item now belongs to another record is a no-op (relinked by a merge)', async () => {
    const h = build({ responder: clean });
    await h.service.run('item-1', { recordId: 'rec-other' });
    expect(h.records.reserveAttempt).not.toHaveBeenCalled();
    expect(h.client.requests).toHaveLength(0);
  });

  it('the reserved attempt number is what the outcome records; the last attempt is terminal', async () => {
    const first = build({
      responder: () => 'not json',
      reservation: { status: 'reserved', attempt: 1 },
    });
    await expect(first.service.run('item-1')).rejects.toMatchObject({ terminal: false });
    expect(first.records.applyPii.mock.calls[0]![2].outcome).toEqual({
      reason: 'model_output_invalid',
      attempts: 1,
    });
    const last = build({
      responder: () => 'not json',
      reservation: { status: 'reserved', attempt: 3 },
    });
    await expect(last.service.run('item-1')).rejects.toMatchObject({ terminal: true });
    expect(last.records.applyPii.mock.calls[0]![2].outcome).toEqual({
      reason: 'model_output_invalid',
      attempts: 3,
    });
  });

  it.each([
    [2, false],
    [3, true],
  ])(
    'a failure before persistence on attempt %i is charged to the PINNED record and version (terminal: %s)',
    async (attempt, terminal) => {
      const h = build({
        responder: () => {
          throw new Error('model down');
        },
        reservation: { status: 'reserved', attempt },
        record: cleanRecord({ version: 4 }),
      });
      await expect(h.service.run('item-1')).rejects.toMatchObject({ terminal });
      expect(h.records.recordPiiOutcome).toHaveBeenCalledWith(
        { recordId: 'rec-1', version: 4, attempt },
        { kind: 'failed', reason: 'Error', attempts: attempt },
      );
      expect(h.records.applyPii).not.toHaveBeenCalled();
    },
  );

  it('a failure that cannot be recorded still surfaces the original failure', async () => {
    const h = build({
      responder: () => {
        throw new Error('model down');
      },
    });
    h.records.recordPiiOutcome.mockRejectedValueOnce(new Error('db down'));
    await expect(h.service.run('item-1')).rejects.toMatchObject({ failure: expect.any(Error) });
  });

  it('a stale snapshot is contention: no failure is recorded', async () => {
    const h = build({ responder: allottees });
    h.records.applyPii.mockRejectedValueOnce(new PiiStaleSnapshotError());
    await expect(h.service.run('item-1')).rejects.toBeInstanceOf(PiiStaleSnapshotError);
    expect(h.records.recordPiiOutcome).not.toHaveBeenCalled();
  });
});

describe('PiiJob.handle: bounded, record-scoped, terminal', () => {
  const make = (run: jest.Mock) => ({ job: new PiiJob({ run } as unknown as PiiService), run });

  it('one record-scoped key for every producer, versioned when a version is known', () => {
    const job = make(jest.fn()).job;
    expect(job.idempotencyKey({ intakeItemId: 'i1', recordId: 'r1' })).toBe('r1:pii');
    expect(job.idempotencyKey({ intakeItemId: 'i2', recordId: 'r1' })).toBe('r1:pii');
    expect(job.idempotencyKey({ intakeItemId: 'i1', recordId: 'r1', recordVersion: 3 })).toBe(
      'r1:pii:v3',
    );
    expect(job.idempotencyKey({ intakeItemId: 'i2', recordId: 'r1', recordVersion: 3 })).toBe(
      'r1:pii:v3',
    );
    expect(job.idempotencyKey({ intakeItemId: 'old' })).toBe('old:pii');
  });

  it('passes the queued record identity on to the service', async () => {
    const h = make(jest.fn(async () => undefined));
    await h.job.handle({ intakeItemId: 'i', recordId: 'r', recordVersion: 7 });
    expect(h.run).toHaveBeenCalledWith('i', { recordId: 'r', recordVersion: 7 });
  });

  it('a terminal outcome ends the job (durable on the items) and a non-terminal one is retried', async () => {
    const terminalIncomplete = make(
      jest.fn(async () => {
        throw new PiiIncompleteError('published_content_needs_review', true);
      }),
    );
    await expect(terminalIncomplete.job.handle({ intakeItemId: 'i' })).resolves.toBeUndefined();
    const terminalFailure = make(
      jest.fn(async () => {
        throw new PiiFailedError(new Error('model down'), true);
      }),
    );
    await expect(terminalFailure.job.handle({ intakeItemId: 'i' })).resolves.toBeUndefined();
    const retryable = make(
      jest.fn(async () => {
        throw new PiiIncompleteError('model_output_invalid', false);
      }),
    );
    await expect(retryable.job.handle({ intakeItemId: 'i' })).rejects.toBeInstanceOf(
      PiiIncompleteError,
    );
    const failing = make(
      jest.fn(async () => {
        throw new PiiFailedError(new Error('model down'), false);
      }),
    );
    await expect(failing.job.handle({ intakeItemId: 'i' })).rejects.toThrow('model down');
  });

  it('a stale snapshot is contention and is retried', async () => {
    const h = make(
      jest.fn(async () => {
        throw new PiiStaleSnapshotError();
      }),
    );
    await expect(h.job.handle({ intakeItemId: 'i' })).rejects.toBeInstanceOf(PiiStaleSnapshotError);
  });
});
