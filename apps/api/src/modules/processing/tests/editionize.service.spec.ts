import type { AppConfig } from '../../../core/config/app-config';
import type { Edition } from '../../../core/database/generated/client';
import type { QueueService } from '../../../core/queue/queue.service';
import type { EditionRepository } from '../../editions/repositories/edition.repository';
import { AiCallService } from '../ai/ai-call.service';
import { MockAiClient, type MockResponder } from '../ai/mock-ai-client';
import { bannedWordsIn, isSupported, figuresIn } from '../editionize/copy-checks';
import { RecordScoredEvent } from '../events/processing-events';
import { EditionizeJob } from '../jobs/editionize.job';
import { RecordScoredListener } from '../listeners/record-scored.listener';
import {
  isReplaceable,
  type EditionCopyRepository,
  type EditionizeRecord,
} from '../repositories/edition-copy.repository';
import { EditionizeService } from '../services/editionize.service';

const JB = {
  id: 'ed-jb',
  slug: 'jaankar-bano',
  nameLatin: 'Jaankar Bano',
  defaultLanguage: 'hi',
  voice: 'simple Hindi',
  contentTypeWeights: { benefit: 1, land: 0.3 },
  bannedWords: [],
  status: 'live',
} as unknown as Edition;

const GSX = {
  ...JB,
  id: 'ed-gsx',
  slug: 'growthsignalx',
  nameLatin: 'GrowthSignal X',
  defaultLanguage: 'en',
  voice: 'polished English',
  bannedWords: ['buy', 'guaranteed', 'returns', 'मुनाफा'],
  status: 'planned',
} as unknown as Edition;

const CAMP = [
  { fieldName: 'eventDate', value: '2027-01-12', quote: 'शिविर 12 जनवरी 2027 को' },
  { fieldName: 'benefitWhat', value: 'पंजीकरण', quote: 'श्रमिकों का पंजीकरण होगा' },
];

function record(overrides: Partial<EditionizeRecord> = {}): EditionizeRecord {
  return {
    id: 'rec-1',
    contentType: 'benefit',
    scope: 'city',
    issuingBody: 'श्रम विभाग',
    suggestedAudiences: ['workers'],
    lifecycle: 'draft',
    version: 2,
    piiCheckedAt: new Date('2026-12-20T00:00:00Z'),
    piiCheckedVersion: 2,
    evidence: CAMP,
    editionCopies: [],
    ...overrides,
  };
}

const line = (text: string, ...evidence: string[]) => ({ text, evidence });
const fitting = (copy: object) => JSON.stringify({ fits: true, fitReason: 'relevant', copy });
const notFitting = JSON.stringify({ fits: false, fitReason: 'not for these readers', copy: null });
const editionOf = (text: string): string =>
  (JSON.parse(text.split('\n\n')[0] as string) as { edition: { name: string } }).edition.name;

function harness(
  current: EditionizeRecord | null,
  responder: MockResponder,
  drafts = ['growthsignalx'],
) {
  const copies = { findRecord: jest.fn(async () => current), saveDraft: jest.fn(async () => true) };
  const editions = { findAll: jest.fn(async () => [JB, GSX]) };
  const client = new MockAiClient(responder);
  const config = { processing: { modelExtract: 'm-extract', draftEditions: drafts } };
  const service = new EditionizeService(
    copies as unknown as EditionCopyRepository,
    editions as unknown as EditionRepository,
    new AiCallService(client),
    config as unknown as AppConfig,
  );
  const saved = (editionId: string) =>
    (copies.saveDraft.mock.calls as unknown as [string, number, Record<string, unknown>][]).find(
      (call) => call[2].editionId === editionId,
    )?.[2];
  return { service, copies, client, saved };
}

describe('EditionizeService', () => {
  it('suggests Jaankar Bano only for a labour-board camp', async () => {
    const h = harness(record(), (r) =>
      editionOf(r.text) === 'Jaankar Bano'
        ? fitting({
            title: line('श्रमिक पंजीकरण शिविर', 'benefitWhat'),
            summary: [line('शिविर 12 जनवरी को लगेगा।', 'eventDate')],
          })
        : notFitting,
    );
    await h.service.run('rec-1');
    expect(h.copies.saveDraft).toHaveBeenCalledWith('rec-1', 2, expect.anything());
    expect(h.saved('ed-jb')).toEqual({
      editionId: 'ed-jb',
      fits: true,
      fitReason: 'relevant',
      title: 'श्रमिक पंजीकरण शिविर',
      summary: 'शिविर 12 जनवरी को लगेगा।',
      whyItMatters: null,
      whatToDo: null,
      language: 'hi',
    });
    expect(h.saved('ed-gsx')).toMatchObject({ fits: false, title: null, summary: null });
  });

  it('drafts two different copies of a master-plan change', async () => {
    const plan = record({
      contentType: 'land',
      evidence: [{ fieldName: 'area', value: 'कल्याणपुर', quote: 'कल्याणपुर का भू-उपयोग बदला' }],
    });
    const h = harness(plan, (r) =>
      fitting({
        summary: [
          line(
            editionOf(r.text) === 'Jaankar Bano'
              ? 'कल्याणपुर की ज़मीन का उपयोग बदला है।'
              : 'Land use in Kalyanpur has changed.',
            'area',
          ),
        ],
      }),
    );
    await h.service.run('rec-1');
    expect(h.saved('ed-jb')).toMatchObject({ fits: true, language: 'hi' });
    expect(h.saved('ed-gsx')).toMatchObject({
      fits: true,
      language: 'en',
      summary: 'Land use in Kalyanpur has changed.',
    });
    expect(h.client.requests).toHaveLength(2);
    expect(h.client.requests[0]?.model).toBe('m-extract');
  });

  it('keeps no sentence without evidence', async () => {
    const h = harness(
      record(),
      () =>
        fitting({
          title: line('बिना प्रमाण'),
          summary: [
            line('पंजीकरण होगा।', 'benefitWhat'),
            line('सबको लाभ मिलेगा।'),
            line('गढ़ा हुआ।', 'noSuchField'),
            line('शिविर 15 जनवरी को है।', 'eventDate'),
            line('फोन 9876543210 पर करें।', 'benefitWhat'),
          ],
        }),
      [],
    );
    await h.service.run('rec-1');
    expect(h.saved('ed-jb')).toMatchObject({ title: null, summary: 'पंजीकरण होगा।' });
    expect(h.saved('ed-gsx')).toBeUndefined();
  });

  it('flags a fitting copy in which nothing was supported', async () => {
    const h = harness(record(), () => fitting({ summary: [line('कुछ भी।')] }), []);
    await h.service.run('rec-1');
    expect(h.saved('ed-jb')?.fitReason).toBe('CHECK (no sentence had evidence). relevant');
  });

  it('rewrites a banned word once', async () => {
    const h = harness(record(), (r) => {
      if (editionOf(r.text) !== 'GrowthSignal X') return notFitting;
      const text = r.text.includes('banned words: buy')
        ? 'Registration opens at the camp.'
        : 'Buy your place through registration.';
      return fitting({ summary: [line(text, 'benefitWhat')] });
    });
    await h.service.run('rec-1');
    expect(h.saved('ed-gsx')).toMatchObject({
      fitReason: 'relevant',
      summary: 'Registration opens at the camp.',
    });
    expect(h.client.requests).toHaveLength(3);
  });

  it.each([
    ['still uses it', fitting({ summary: [line('Guaranteed registration.', 'benefitWhat')] })],
    ['is empty', fitting({ summary: [] })],
    ['is unreadable', 'not json'],
  ])('flags the copy when the rewrite %s', async (_case, rewrite) => {
    const h = harness(record(), (r) => {
      if (editionOf(r.text) !== 'GrowthSignal X') return notFitting;
      return r.text.includes('banned words')
        ? rewrite
        : fitting({ summary: [line('Guaranteed registration.', 'benefitWhat')] });
    });
    await h.service.run('rec-1');
    expect(h.saved('ed-gsx')).toMatchObject({
      summary: 'Guaranteed registration.',
      fitReason: 'CHECK (banned words: guaranteed). relevant',
    });
  });

  it('leaves a not-yet-live edition alone unless drafting is enabled', async () => {
    const h = harness(record(), () => notFitting, []);
    await h.service.run('rec-1');
    expect(h.client.requests).toHaveLength(1);
    expect(h.saved('ed-gsx')).toBeUndefined();
  });

  it('skips an edition whose answer is never valid and still drafts the other', async () => {
    const h = harness(record(), (r) =>
      editionOf(r.text) === 'Jaankar Bano' ? '{"fits":true,"fitReason":"x"}' : notFitting,
    );
    await h.service.run('rec-1');
    expect(h.saved('ed-jb')).toBeUndefined();
    expect(h.saved('ed-gsx')).toMatchObject({ fits: false });
  });

  it('clears an older draft, flagged, when the new answer is unreadable', async () => {
    const h = harness(
      record({ editionCopies: [{ editionId: 'ed-jb', status: 'draft', updatedBy: null }] }),
      () => 'not json',
      [],
    );
    await h.service.run('rec-1');
    expect(h.saved('ed-jb')).toMatchObject({
      summary: null,
      fitReason: 'CHECK (no usable model answer; write or re-run this copy)',
    });
  });

  it('lets a network error reach the queue', async () => {
    const h = harness(record(), () => {
      throw new Error('socket hang up');
    });
    await expect(h.service.run('rec-1')).rejects.toThrow('socket hang up');
  });

  it.each([
    ['missing', null],
    ['not certified', record({ piiCheckedVersion: 1 })],
    ['rejected', record({ lifecycle: 'rejected' })],
    [
      'editor-owned',
      record({
        editionCopies: [
          { editionId: 'ed-jb', status: 'approved', updatedBy: null },
          { editionId: 'ed-gsx', status: 'draft', updatedBy: 'user-1' },
        ],
      }),
    ],
  ])('makes no model call for a record that is %s', async (_case, current) => {
    const h = harness(current, () => notFitting);
    await h.service.run('rec-1');
    expect(h.client.requests).toHaveLength(0);
    expect(h.copies.saveDraft).not.toHaveBeenCalled();
  });

  it('only replaces its own untouched drafts', () => {
    expect(isReplaceable({ editionId: 'e', status: 'draft', updatedBy: null })).toBe(true);
    expect(isReplaceable({ editionId: 'e', status: 'published', updatedBy: null })).toBe(false);
  });
});

describe('copy checks', () => {
  const facts = new Map([
    ['fee', { fieldName: 'fee', value: 1200, quote: 'शुल्क ₹१,२०० तारीख 05.01.2027' }],
  ]);

  it('reads Devanagari digits, separators and leading zeros', () => {
    expect(figuresIn('₹१,२०० 05.01.2027')).toEqual({ numbers: ['5', '2027', '1200'], months: [1] });
    expect(isSupported(line('Fee is ₹1,200 by 5 January 2027.', 'fee'), facts)).toBe(true);
    expect(isSupported(line('Fee is ₹1,500.', 'fee'), facts)).toBe(false);
    expect(isSupported(line('   ', 'fee'), facts)).toBe(false);
  });

  it.each([
    ['7.05%', 'Rate is 7.5%.', false],
    ['7.1%', 'Rate is 1.7%.', false],
    ['7.10%', 'Rate is 7.1%.', true],
    ['2027-01-12', 'Last date is 1 December.', false],
    ['2027-01-12', 'Last date is 12 December 2027.', false],
    ['2027-01-12', 'The fee is ₹1.', false],
    ['2027-01-12', 'Last date is 12 Jan 2027.', true],
    ['12 जनवरी 2027', 'Last date is 12/01/2027.', true],
    ['12/01/2027', 'अंतिम तिथि 12 मार्च है।', false],
    ['5 May 2027', 'You may apply by 5 May.', true],
  ])('evidence %s and the sentence "%s"', (quote, sentence, supported) => {
    const only = new Map([['f', { fieldName: 'f', value: null, quote }]]);
    expect(isSupported(line(sentence, 'f'), only)).toBe(supported);
  });

  it('matches banned words as whole words in either script', () => {
    expect(bannedWordsIn(['Invest   now for मुनाफा'], ['invest now', 'मुनाफा', ''])).toEqual([
      'invest now',
      'मुनाफा',
    ]);
    expect(bannedWordsIn(['The seller resells'], ['sell'])).toEqual([]);
  });
});

describe('editionize job and listener', () => {
  const job = new EditionizeJob({ run: jest.fn() } as unknown as EditionizeService);

  it('queues one job per record when it is scored, and survives a queue failure', async () => {
    const queue = { enqueue: jest.fn(async () => 'id') };
    const listener = new RecordScoredListener(queue as unknown as QueueService, job);
    const event = new RecordScoredEvent('rec-1', 50, 'open');
    await listener.onScored(event);
    expect(queue.enqueue).toHaveBeenCalledWith(job, { recordId: 'rec-1' });
    queue.enqueue.mockRejectedValueOnce(new Error('down'));
    await expect(listener.onScored(event)).resolves.toBeUndefined();
    expect(job.idempotencyKey({ recordId: 'rec-1' })).toBe('rec-1:editionize');
  });

  it('runs the service', async () => {
    const run = jest.fn();
    await new EditionizeJob({ run } as unknown as EditionizeService).handle({ recordId: 'rec-1' });
    expect(run).toHaveBeenCalledWith('rec-1');
  });
});
