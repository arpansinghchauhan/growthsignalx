import type { AppConfig } from '../../../core/config/app-config';
import type { StorageService } from '../../../core/storage/storage.service';
import type { DocumentRepository } from '../../collection/repositories/document.repository';
import { AiCallService } from '../ai/ai-call.service';
import { MockAiClient, type MockResponder } from '../ai/mock-ai-client';
import { PiiIncompleteError } from '../services/pii.service';
import { PiiJob } from '../jobs/pii.job';
import { RecordDraftedListener } from '../listeners/record-drafted.listener';
import { RecordDraftedEvent } from '../events/processing-events';
import { hasPersonalData } from '../pii/personal-data';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import type {
  PiiSideEffects,
  PiiUpdate,
  RecordForPii,
  RecordRepository,
} from '../repositories/record.repository';
import { PiiService } from '../services/pii.service';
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
    titleHi: 'आवंटन सूची',
    summaryHi: `सूची में ${NAME} और ${NAME_HI} के नाम हैं, फोन ${PHONE}।`,
    whatToDoHi: `${NAME_HI} से संपर्क करें`,
    issuingBody: 'कानपुर विकास प्राधिकरण',
    tags: ['आवंटन', NAME],
    suggestedAudiences: [],
    suggestedAreas: ['टेस्ट नगर'],
    hasPersonalDataRisk: false,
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
}) {
  const current = item({ status: 'linked', recordId: 'rec-1', rawText: options.rawText ?? null });
  const rec = options.record === undefined ? record() : options.record;
  const intakeRepo = {
    findById: jest.fn(async () => current),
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
    expect(h.records.applyPii.mock.calls[0]![2].flagDocument).toBe(true);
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
    const patch = h.records.applyPii.mock.calls[0]![2].intakeUpdate;
    expect(patch.rawText).not.toContain(NAME);
    expect(patch.rawText).not.toContain(PHONE);
  });

  it('strips regex-detectable values even when the model reports nothing', async () => {
    const h = build({ responder: () => '{"containsPersonalData": false, "personalValues": []}' });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(everyText(update).join('\n')).not.toContain(PHONE);
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(h.records.applyPii.mock.calls[0]![2].flagDocument).toBe(true);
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
    expect(h.records.applyPii.mock.calls[0]![2].flagDocument).toBe(false);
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
    expect(side).toMatchObject({ flagDocument: true, complete: false });
    expect(side.intakeUpdate.error).toBe('pii_incomplete:model_output_invalid');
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
    expect(side.intakeUpdate.error).toBeNull();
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
    const patch = h.records.applyPii.mock.calls[0]![2].intakeUpdate;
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
  it('keys the job by intake item and step', () => {
    const job = new PiiJob({ run: jest.fn() } as unknown as PiiService);
    expect(job.name).toBe('processing.pii');
    expect(job.idempotencyKey({ intakeItemId: 'item-9' })).toBe('item-9:pii');
  });

  it('queues the pii job when a record is drafted, and survives a queue failure', async () => {
    const job = new PiiJob({ run: jest.fn() } as unknown as PiiService);
    const queue = { enqueue: jest.fn(async () => 'j') };
    const listener = new RecordDraftedListener(queue as never, job);
    await listener.onDrafted(new RecordDraftedEvent('rec-1', 'item-1'));
    expect(queue.enqueue).toHaveBeenCalledWith(job, { intakeItemId: 'item-1' });
    queue.enqueue.mockRejectedValueOnce(new Error('down'));
    await expect(
      listener.onDrafted(new RecordDraftedEvent('rec-1', 'item-1')),
    ).resolves.toBeUndefined();
  });
});
