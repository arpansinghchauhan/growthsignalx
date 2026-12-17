import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { FetchError } from '../http/fetch-error';
import { Harness, harness, sourceRow } from './collection-fakes';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const pdf = (text: string) => ({ body: Buffer.from(text), mimeType: 'application/pdf' });
const item = (n: number, extra: object = {}) => ({
  title: `Notice ${n}`,
  url: `https://cdn.gov.in/n${n}.pdf`,
  listedDate: '2026-12-10',
  ...extra,
});

describe('FetchService', () => {
  let h: Harness;
  const run = (trigger: 'scheduled' | 'manual' = 'scheduled') =>
    h.context.run({ requestId: 'job-42' }, () =>
      h.service.run({ sourceKey: 'district_office_notices', trigger }),
    );

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    h = harness();
    h.adapter.items = [item(1), item(2)];
    h.adapter.bodies.set(item(1).url, pdf('one'));
    h.adapter.bodies.set(item(2).url, pdf('two'));
  });

  it('archives new items, writes one FetchRun and updates the source counters', async () => {
    const result = await run();

    expect(result).toMatchObject({ kind: 'done', itemsSeen: 2, itemsNew: 2, error: null });
    expect(h.documents.rows).toHaveLength(2);
    expect(h.runs.rows).toEqual([
      expect.objectContaining({
        sourceId: 'src-1',
        itemsSeen: 2,
        itemsNew: 2,
        errorKind: null,
        error: null,
        jobId: 'job-42',
      }),
    ]);
    expect(h.sources.rows[0]).toMatchObject({
      consecutiveFailures: 0,
      lastSuccessAt: h.clock.now,
      lastNewItemAt: h.clock.now,
      status: 'active',
    });
    expect(h.events.map((e) => e.name)).toEqual([
      'collection.document.archived',
      'collection.document.archived',
    ]);
  });

  it('running twice creates no duplicate Documents and fetches nothing the second time', async () => {
    await run();
    h.adapter.fetched = [];
    h.events.length = 0;
    const second = await run();

    expect(second).toMatchObject({ itemsSeen: 2, itemsNew: 0, error: null });
    expect(h.documents.rows).toHaveLength(2);
    expect(h.adapter.fetched).toEqual([]);
    expect(h.events).toEqual([]);
    expect(h.runs.rows).toHaveLength(2);
    // No new item this time, so lastNewItemAt keeps its old value but lastSuccessAt moves.
    expect(h.sources.rows[0]!.lastNewItemAt).toEqual(h.clock.now);
  });

  it('refetches a page marked refetch, archives it only when its bytes changed', async () => {
    const page = item(3, { refetch: true });
    h.adapter.items = [page];
    h.adapter.bodies.set(page.url, { body: Buffer.from('<p>v1</p>'), mimeType: 'text/html' });
    await run();
    await run();
    expect(h.documents.rows).toHaveLength(1);

    h.adapter.bodies.set(page.url, { body: Buffer.from('<p>v2</p>'), mimeType: 'text/html' });
    await run();
    expect(h.documents.rows.map((r) => r.sha256)).toEqual([sha('<p>v1</p>'), sha('<p>v2</p>')]);
  });

  it('stores the listing date and the extra fields, such as "visible upto"', async () => {
    const notice = item(1, { extra: { visibleUpto: '2026-12-31' } });
    h.adapter.items = [notice];
    await run();
    expect(h.documents.rows[0]).toMatchObject({
      titleRaw: 'Notice 1',
      listedDate: new Date('2026-12-10T00:00:00Z'),
      listingExtra: { visibleUpto: '2026-12-31' },
    });
  });

  it('archives at documents/<sourceKey>/<yyyy>/<mm>/<sha256>.<ext> and the hash matches the bytes', async () => {
    await run();
    const row = h.documents.rows[0]!;
    expect(row.storageKey).toBe(`documents/district_office_notices/2026/12/${sha('one')}.pdf`);
    expect(row.sha256).toBe(sha('one'));
    expect(row.sizeBytes).toBe(3);
    expect(row.mimeType).toBe('application/pdf');
    const stored = h.storage.files.get(row.storageKey)!;
    expect(createHash('sha256').update(stored).digest('hex')).toBe(row.sha256);
  });

  describe('failures', () => {
    it('a listing that cannot be read fails the run and counts a failure', async () => {
      h.adapter.listError = new FetchError('http_5xx', 'HTTP 500', 500);
      const result = await run();
      expect(result).toMatchObject({ kind: 'done', error: { kind: 'http_5xx' } });
      expect(h.runs.rows[0]).toMatchObject({
        errorKind: 'http_5xx',
        httpStatus: null,
        itemsNew: 0,
      });
      expect(h.sources.rows[0]).toMatchObject({ consecutiveFailures: 1, status: 'active' });
      expect(h.events.map((e) => e.name)).toEqual(['collection.fetchRun.failed']);
    });

    it('a parser that throws an ordinary error is recorded as a parse failure', async () => {
      h.adapter.listError = new Error('table not found');
      await run();
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'parse', error: 'table not found' });
    });

    it('a TLS error records tls, makes the source unavailable at once and says so', async () => {
      h.adapter.listError = new FetchError('tls', 'TLS verification failed (CERT_HAS_EXPIRED)');
      await run();
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'tls' });
      expect(h.sources.rows[0]!.status).toBe('unavailable');
      expect(h.events.map((e) => e.name)).toEqual([
        'collection.fetchRun.failed',
        'collection.source.unavailable',
      ]);
    });

    it('a captcha or login page records blocked and stops the run at that item', async () => {
      h.adapter.bodies.set(item(1).url, new FetchError('blocked', 'page shows a captcha'));
      const result = await run();
      expect(result).toMatchObject({ error: { kind: 'blocked' } });
      expect(h.adapter.fetched).toEqual([item(1).url]);
      expect(h.documents.rows).toHaveLength(0);
      expect(h.sources.rows[0]!.status).toBe('unavailable');
    });

    it('a robots.txt refusal skips that item only: the run goes on and the source stays active', async () => {
      h.adapter.bodies.set(
        item(1).url,
        new FetchError('blocked', 'robots.txt does not allow /a', undefined, true),
      );
      const result = await run();
      expect(h.adapter.fetched).toEqual([item(1).url, item(2).url]);
      expect(result).toMatchObject({ itemsNew: 1, error: null });
      expect(h.runs.rows[0]!.errorKind).toBeNull();
      expect(h.sources.rows[0]).toMatchObject({ status: 'active', consecutiveFailures: 0 });
    });

    it('when robots.txt refuses every item the run fails but the source is not marked unavailable at once', async () => {
      for (const n of [1, 2]) {
        h.adapter.bodies.set(
          item(n).url,
          new FetchError('blocked', 'robots.txt does not allow /a', undefined, true),
        );
      }
      await run();
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'blocked', itemsNew: 0 });
      expect(h.sources.rows[0]).toMatchObject({ status: 'active', consecutiveFailures: 1 });
    });

    it('records the run and the source counters together', async () => {
      await run();
      expect(h.runs.rows).toHaveLength(1);
      expect(h.sources.rows[0]!.lastSuccessAt).toEqual(h.runs.rows[0]!.finishedAt);
    });

    it('keeps the items archived before a blocked one, and still records the failure', async () => {
      h.adapter.bodies.set(item(2).url, new FetchError('blocked', 'robots.txt does not allow'));
      await run();
      expect(h.documents.rows).toHaveLength(1);
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'blocked', itemsNew: 1 });
    });

    it('one failing item does not fail a run that fetched others', async () => {
      h.adapter.bodies.set(item(1).url, new FetchError('http_4xx', 'HTTP 404', 404));
      const result = await run();
      expect(result).toMatchObject({ itemsNew: 1, error: null });
      expect(h.runs.rows[0]!.errorKind).toBeNull();
      expect(h.sources.rows[0]!.consecutiveFailures).toBe(0);
    });

    it('a run where every item fails is a failed run, with the first error', async () => {
      h.adapter.bodies.set(item(1).url, new FetchError('http_4xx', 'HTTP 404', 404));
      h.adapter.bodies.set(item(2).url, new FetchError('timeout', 'request timed out'));
      await run();
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'http_4xx', itemsNew: 0 });
      expect(h.sources.rows[0]!.consecutiveFailures).toBe(1);
    });

    it('three failed runs in a row make the source unavailable; one success in between resets', async () => {
      h.adapter.listError = new FetchError('network', 'reset');
      await run();
      await run();
      expect(h.sources.rows[0]).toMatchObject({ consecutiveFailures: 2, status: 'active' });
      h.adapter.listError = undefined;
      await run();
      expect(h.sources.rows[0]!.consecutiveFailures).toBe(0);

      h.adapter.listError = new FetchError('network', 'reset');
      await run();
      await run();
      await run();
      expect(h.sources.rows[0]).toMatchObject({ consecutiveFailures: 3, status: 'unavailable' });
      expect(h.events.filter((e) => e.name === 'collection.source.unavailable')).toHaveLength(1);
    });

    it('stores a long error message cut to 500 characters', async () => {
      h.adapter.listError = new Error('x'.repeat(2000));
      await run();
      expect(h.runs.rows[0]!.error).toHaveLength(500);
    });

    it('records the HTTP status of the last answer, also when it was an error', async () => {
      h.adapter.listItems = async (context) => {
        h.net.reply = { url: 'u', status: 200, contentType: 'text/html', body: Buffer.from('') };
        await context.http.get('https://site.gov.in/a');
        h.net.reply = new FetchError('http_5xx', 'HTTP 503', 503);
        return context.http.get('https://site.gov.in/b').then(() => []);
      };
      await run();
      expect(h.runs.rows[0]).toMatchObject({ errorKind: 'http_5xx', httpStatus: 503 });
    });
  });

  describe('which sources run', () => {
    it('skips a paused source without writing a FetchRun', async () => {
      h = harness(sourceRow({ status: 'paused' }));
      expect(await run()).toEqual({ kind: 'skipped', reason: 'paused' });
      expect(h.runs.rows).toHaveLength(0);
    });

    it('skips a manual source', async () => {
      h = harness(sourceRow({ method: 'manual' }));
      expect(await run()).toMatchObject({ kind: 'skipped', reason: 'manual source' });
    });

    it('skips an unknown source key and a source with no adapter', async () => {
      expect(await h.service.run({ sourceKey: 'nope', trigger: 'scheduled' })).toMatchObject({
        kind: 'skipped',
      });
      h.sources.rows.push(sourceRow({ id: 'src-2', key: 'no_adapter_yet' }));
      expect(await h.service.run({ sourceKey: 'no_adapter_yet', trigger: 'scheduled' })).toEqual({
        kind: 'skipped',
        reason: 'no adapter',
      });
    });

    it('does not run an unavailable source on schedule, but a manual run does and revives it', async () => {
      h = harness(sourceRow({ status: 'unavailable', consecutiveFailures: 3 }));
      h.adapter.items = [item(1)];
      h.adapter.bodies.set(item(1).url, pdf('one'));
      expect(await run('scheduled')).toMatchObject({ kind: 'skipped', reason: 'unavailable' });
      expect(h.runs.rows).toHaveLength(0);

      expect(await run('manual')).toMatchObject({ kind: 'done', error: null });
      expect(h.sources.rows[0]).toMatchObject({ status: 'active', consecutiveFailures: 0 });
    });

    it('never overrides a pause set while the run was going', async () => {
      h.adapter.listItems = async () => {
        h.sources.rows[0]!.status = 'paused';
        throw new FetchError('tls', 'TLS verification failed');
      };
      await run();
      expect(h.sources.rows[0]!.status).toBe('paused');
    });
  });

  it('stops after 150 new items and leaves the rest for the next run', async () => {
    h.adapter.items = Array.from({ length: 160 }, (_, i) => item(i));
    for (const listed of h.adapter.items) h.adapter.bodies.set(listed.url, pdf(listed.url));
    expect(await run()).toMatchObject({ itemsSeen: 160, itemsNew: 150 });
    expect(await run()).toMatchObject({ itemsSeen: 160, itemsNew: 10 });
    expect(h.documents.rows).toHaveLength(160);
  });
});
