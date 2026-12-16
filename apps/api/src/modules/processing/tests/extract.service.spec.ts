import { aiHarness } from './ai-harness';
import { item } from './fakes';

const ready = (over = {}) =>
  item({
    status: 'in_processing',
    triageLabel: 'deadline',
    triageReason: 'a last date',
    localRelevance: 'city',
    promptVersion: 'triage_v1',
    model: 'm-triage',
    tokensIn: 10,
    tokensOut: 5,
    ...over,
  });

const answer = (fields: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    titleHi: 'आवेदन की अंतिम तिथि',
    summaryHi: 'सारांश',
    whatToDoHi: 'आवेदन करें',
    issuingBody: 'जिलाधिकारी कार्यालय',
    tags: ['yojana'],
    audiences: ['students'],
    areas: ['जाजमऊ'],
    visualPotential: true,
    fields,
    ...extra,
  });

const lastDate = { value: '2026-12-31', pageNumber: 2, quote: 'अंतिम तिथि 31 दिसंबर' };

describe('ExtractService (Feature004 §4 step 3, ADR-0007)', () => {
  it('writes a draft record with evidence, a primary source link and the model bookkeeping', async () => {
    const h = aiHarness({
      item: ready(),
      responder: () =>
        answer({
          lastDate,
          officialLink: { value: 'https://x.gov.in/a', pageNumber: 1, quote: 'x.gov.in/a' },
        }),
    });
    await h.extractService.run('item-1');
    expect(h.records.createDraft).toHaveBeenCalledTimes(1);
    const [record, evidence, link] = h.records.createDraft.mock.calls[0] as unknown as [
      Record<string, unknown>,
      Record<string, unknown>[],
      Record<string, unknown>,
    ];
    expect(record).toMatchObject({
      contentType: 'deadline',
      pillar: 'opportunity',
      scope: 'city',
      titleHi: 'आवेदन की अंतिम तिथि',
      issuingBody: 'जिलाधिकारी कार्यालय',
      suggestedAudiences: ['students'],
      suggestedAreas: ['जाजमऊ'],
    });
    expect(String(record.slug)).toMatch(/^[a-z0-9-]+-[0-9a-f]{8}$/);
    expect(evidence.map((e) => e.fieldName).sort()).toEqual(['lastDate', 'officialLink']);
    expect(link).toMatchObject({
      intakeItemId: 'item-1',
      documentId: 'doc-1',
      sourceId: 'src-1',
      tier: 'A',
    });
    const update = link.intakeUpdate as Record<string, unknown>;
    expect(update).toMatchObject({
      promptVersion: 'triage_v1,extract_v1',
      model: 'm-triage,m-extract',
    });
    expect(update.tokensIn).toBeGreaterThan(10);
    expect(h.events.emit).toHaveBeenCalledWith(
      'processing.record.drafted',
      expect.objectContaining({ intakeItemId: 'item-1' }),
    );
  });

  it('stores no field without a quote or a page, and still drafts the record', async () => {
    const h = aiHarness({
      item: ready(),
      responder: () =>
        answer({
          lastDate: { value: '2026-12-31', pageNumber: 2 },
          applyOnlineUrl: { value: 'https://a.gov.in', quote: 'a.gov.in' },
          applyOfflineWhere: { value: 'कक्ष 4', pageNumber: 1, quote: '' },
        }),
    });
    await h.extractService.run('item-1');
    const evidence = (h.records.createDraft.mock.calls[0] as unknown as [unknown, unknown[]])[1];
    expect(evidence).toEqual([]);
    expect(h.records.createDraft).toHaveBeenCalledTimes(1);
  });

  it('sends every page image to the extract model with the content-type prompt', async () => {
    const h = aiHarness({ item: ready(), responder: () => answer({}) });
    await h.extractService.run('item-1');
    const request = h.client.requests[0];
    expect(request?.images).toHaveLength(2);
    expect(request?.model).toBe('m-extract');
    expect(request?.system).toContain('"deadline"');
  });

  it('retries invalid output twice, then fails the item with AI_OUTPUT_INVALID and no record', async () => {
    const h = aiHarness({ item: ready(), responder: () => '{"titleHi": ""}' });
    await h.extractService.run('item-1');
    expect(h.client.requests).toHaveLength(3);
    expect(h.records.createDraft).not.toHaveBeenCalled();
    expect(h.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'AI_OUTPUT_INVALID',
    });
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({
        promptVersion: 'triage_v1,extract_v1',
        model: 'm-triage,m-extract',
      }),
    );
  });

  it('accepts a valid answer on a retry', async () => {
    const answers = ['nope', answer({ lastDate })];
    const h = aiHarness({ item: ready(), responder: () => answers.shift() ?? '' });
    await h.extractService.run('item-1');
    expect(h.client.requests).toHaveLength(2);
    expect(h.records.createDraft).toHaveBeenCalledTimes(1);
  });

  it('uses the up_state scope from triage and leaves city links to a later step', async () => {
    const h = aiHarness({
      item: ready({ localRelevance: 'up_state' }),
      responder: () => answer({}),
    });
    await h.extractService.run('item-1');
    expect((h.records.createDraft.mock.calls[0] as unknown as [{ scope: string }])[0].scope).toBe(
      'up_state',
    );
  });

  it('drops a quote that is not in the page text of an HTML item', async () => {
    const h = aiHarness({
      item: ready({ rawText: 'अंतिम तिथि 31 दिसंबर है' }),
      responder: () =>
        answer({
          lastDate,
          applyOfflineWhere: { value: 'कक्ष 4', pageNumber: 1, quote: 'कक्ष 4 में आएं' },
        }),
    });
    await h.extractService.run('item-1');
    const evidence = (
      h.records.createDraft.mock.calls[0] as unknown as [unknown, { fieldName: string }[]]
    )[1];
    expect(evidence.map((e) => e.fieldName)).toEqual(['lastDate']);
  });

  it('does nothing for an item that already has a record or is not in processing', async () => {
    for (const current of [ready({ recordId: 'rec-1' }), ready({ status: 'linked' })]) {
      const h = aiHarness({ item: current, responder: () => answer({}) });
      await h.extractService.run('item-1');
      expect(h.client.requests).toHaveLength(0);
      expect(h.records.createDraft).not.toHaveBeenCalled();
    }
  });

  it('fails an item whose label is not a content type, or that has no pages', async () => {
    const bad = aiHarness({
      item: ready({ triageLabel: 'irrelevant' }),
      responder: () => answer({}),
    });
    await bad.extractService.run('item-1');
    expect(bad.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'not_extractable',
    });
    const none = aiHarness({ item: ready(), document: null, responder: () => answer({}) });
    await none.extractService.run('item-1');
    expect(none.intakeRepo.update).toHaveBeenCalledWith('item-1', {
      status: 'failed',
      error: 'no_pages',
    });
  });
});

describe('RescueService (Feature004 §9)', () => {
  const out = () =>
    item({ status: 'triaged_out', triageLabel: 'irrelevant', localRelevance: 'none' });

  it('re-runs extraction with the editor label', async () => {
    const h = aiHarness({ item: out(), responder: () => answer({}) });
    await h.rescue.rescue('item-1', 'benefit');
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({
        status: 'in_processing',
        triageLabel: 'benefit',
        localRelevance: 'city',
      }),
    );
    expect(h.queue.enqueue).toHaveBeenCalledWith(h.extractJob, { intakeItemId: 'item-1' });
    expect(h.extractJob.idempotencyKey({ intakeItemId: 'item-1' })).toBe('item-1:extract');
  });

  it('keeps the relevance triage found when it was not none', async () => {
    const h = aiHarness({
      item: item({
        status: 'triaged_out',
        triageLabel: 'internal_admin',
        localRelevance: 'up_state',
      }),
      responder: () => answer({}),
    });
    await h.rescue.rescue('item-1', 'alert');
    expect(h.intakeRepo.update).toHaveBeenCalledWith(
      'item-1',
      expect.objectContaining({ localRelevance: 'up_state' }),
    );
  });

  it('refuses a missing item, an item that is not triaged out, and a label that is not a type', async () => {
    await expect(
      aiHarness({ item: null, responder: () => '' }).rescue.rescue('x', 'benefit'),
    ).rejects.toMatchObject({ code: 'INTAKE_NOT_FOUND' });
    await expect(
      aiHarness({ item: item({ status: 'linked' }), responder: () => '' }).rescue.rescue(
        'x',
        'benefit',
      ),
    ).rejects.toMatchObject({ code: 'INTAKE_NOT_RESCUABLE', status: 409 });
    await expect(
      aiHarness({ item: out(), responder: () => '' }).rescue.rescue('x', 'irrelevant'),
    ).rejects.toMatchObject({ code: 'INTAKE_NOT_RESCUABLE', status: 422 });
  });
});
