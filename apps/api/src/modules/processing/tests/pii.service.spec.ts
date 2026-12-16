import type { AppConfig } from '../../../core/config/app-config';
import type { StorageService } from '../../../core/storage/storage.service';
import type { DocumentRepository } from '../../collection/repositories/document.repository';
import { AiCallService } from '../ai/ai-call.service';
import { MockAiClient, type MockResponder } from '../ai/mock-ai-client';
import { PiiJob } from '../jobs/pii.job';
import { RecordDraftedListener } from '../listeners/record-drafted.listener';
import { RecordDraftedEvent } from '../events/processing-events';
import { hasPersonalData } from '../pii/personal-data';
import type { IntakeItemRepository } from '../repositories/intake-item.repository';
import type { PiiUpdate, RecordForPii, RecordRepository } from '../repositories/record.repository';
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
}) {
  const current = item({ status: 'linked', recordId: 'rec-1', rawText: options.rawText ?? null });
  const rec = options.record === undefined ? record() : options.record;
  const intakeRepo = {
    findById: jest.fn(async () => current),
    update: jest.fn(async () => undefined),
  };
  const documents = {
    findById: jest.fn(async () => document({ pageImageKeys: ['p/1.png'], pageCount: 1 })),
    markContainsPersonalData: jest.fn(async () => undefined),
  };
  const records = {
    findForPii: jest.fn(async () => rec),
    applyPii: jest.fn<Promise<void>, [string, PiiUpdate]>(async () => undefined),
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
    expect(h.documents.markContainsPersonalData).toHaveBeenCalledWith('doc-1');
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
    const call = h.intakeRepo.update.mock.calls[0] as unknown as [string, { rawText: string }];
    expect(call[1].rawText).not.toContain(NAME);
    expect(call[1].rawText).not.toContain(PHONE);
  });

  it('strips regex-detectable values even when the model reports nothing', async () => {
    const h = build({ responder: () => '{"containsPersonalData": false, "personalValues": []}' });
    await h.service.run('item-1');
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(everyText(update).join('\n')).not.toContain(PHONE);
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(h.documents.markContainsPersonalData).toHaveBeenCalled();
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
    expect(h.documents.markContainsPersonalData).not.toHaveBeenCalled();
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

  it('fails closed when the model answer is invalid: flags set, regex stripping still done', async () => {
    const h = build({ responder: () => 'not json' });
    await h.service.run('item-1');
    expect(h.client.requests).toHaveLength(3);
    const update = h.records.applyPii.mock.calls[0]![1];
    expect(update.hasPersonalDataRisk).toBe(true);
    expect(h.documents.markContainsPersonalData).toHaveBeenCalledWith('doc-1');
    expect(everyText(update).join('\n')).not.toContain(PHONE);
  });

  it('lets a transport error through so the queue retries, writing nothing', async () => {
    const h = build({
      responder: () => {
        throw new Error('rate limited');
      },
    });
    await expect(h.service.run('item-1')).rejects.toThrow('rate limited');
    expect(h.records.applyPii).not.toHaveBeenCalled();
    expect(h.documents.markContainsPersonalData).not.toHaveBeenCalled();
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
    const patch = (
      h.intakeRepo.update.mock.calls[0] as unknown as [string, Record<string, unknown>]
    )[1];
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
