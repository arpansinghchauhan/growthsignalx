import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FetchError } from '../../http/fetch-error';
import type { AdapterContext } from '../adapter';
import { AdapterRegistry } from '../adapter-registry';
import { parseDistrictNotices } from '../district-notices.parser';
import { HtmlListAdapter } from '../html-list.adapter';
import { kanpurAdapters } from '../kanpur-adapters';
import { loadSourceConfigs } from '../../services/source-config';

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');
const BASE = 'https://kanpurnagar.nic.in/past-notices/office-notice/';

function contextWith(
  pages: Record<string, string | Error>,
  known: string[] = [],
): { context: AdapterContext; requested: string[] } {
  const requested: string[] = [];
  const context: AdapterContext = {
    source: { key: 'district_past_notices', url: BASE, extraUrls: [], cityId: 'city-1' },
    http: {
      get: async (url) => {
        requested.push(url);
        const page = pages[url];
        if (page instanceof Error) throw page;
        if (page === undefined) throw new FetchError('http_4xx', 'not found', 404);
        return {
          url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: Buffer.from(page),
        };
      },
    },
    isKnown: async (url) => known.includes(url),
  };
  return { context, requested };
}

describe('HtmlListAdapter', () => {
  const paged = () =>
    new HtmlListAdapter('district_past_notices', parseDistrictNotices, { paged: { maxPages: 10 } });
  const page1 = fixture('district_past_notices/page1.html');
  const page2 = fixture('district_past_notices/page2.html');

  it('crawls numbered pages until the site answers 404', async () => {
    const { context, requested } = contextWith({ [BASE]: page1, [`${BASE}page/2/`]: page2 });
    const items = await paged().listItems(context);
    expect(items.map((i) => i.title)).toEqual([
      'Notice P1-A',
      'Notice P1-B',
      'Notice P2-A',
      'Notice P2-B',
    ]);
    expect(requested).toEqual([BASE, `${BASE}page/2/`, `${BASE}page/3/`]);
  });

  it('stops at the page that holds a known item', async () => {
    const { context, requested } = contextWith({ [BASE]: page1, [`${BASE}page/2/`]: page2 }, [
      'https://cdn.s3waas.gov.in/p/1b.pdf',
    ]);
    const items = await paged().listItems(context);
    expect(items).toHaveLength(2);
    expect(requested).toEqual([BASE]);
  });

  it('stops at an empty page', async () => {
    const empty = fixture('district_tenders/empty.html');
    const { context, requested } = contextWith({ [BASE]: page1, [`${BASE}page/2/`]: empty });
    expect(await paged().listItems(context)).toHaveLength(2);
    expect(requested).toHaveLength(2);
  });

  it('never goes past its page limit', async () => {
    const { context, requested } = contextWith({ [BASE]: page1, [`${BASE}page/2/`]: page2 });
    const adapter = new HtmlListAdapter('district_past_notices', parseDistrictNotices, {
      paged: { maxPages: 2 },
    });
    await adapter.listItems(context);
    expect(requested).toEqual([BASE, `${BASE}page/2/`]);
  });

  it('fails when the first page cannot be read, and for errors other than 404 on later pages', async () => {
    await expect(paged().listItems(contextWith({}).context)).rejects.toMatchObject({
      httpStatus: 404,
    });
    const blocked = new FetchError('blocked', 'captcha');
    await expect(
      paged().listItems(contextWith({ [BASE]: page1, [`${BASE}page/2/`]: blocked }).context),
    ).rejects.toBe(blocked);
  });

  it('treats a 5xx on a later page as a failure, not as the end of the crawl', async () => {
    const down = new FetchError('http_5xx', 'unavailable', 503);
    await expect(
      paged().listItems(contextWith({ [BASE]: page1, [`${BASE}page/2/`]: down }).context),
    ).rejects.toBe(down);
  });

  it('drops off-host, plain-http and private-address links when hosts are allowed', async () => {
    const html = `<table><tr><th>Title</th><th>File</th></tr>
      <tr><td>ok</td><td><a href="https://cdn.s3waas.gov.in/a.pdf">x</a></td></tr>
      <tr><td>site</td><td><a href="/b.pdf">x</a></td></tr>
      <tr><td>off</td><td><a href="https://evil.example.com/c.pdf">x</a></td></tr>
      <tr><td>http</td><td><a href="http://cdn.s3waas.gov.in/d.pdf">x</a></td></tr>
      <tr><td>private</td><td><a href="https://169.254.169.254/e.pdf">x</a></td></tr></table>`;
    const adapter = new HtmlListAdapter('district_office_notices', parseDistrictNotices, {
      allowedHosts: ['kanpurnagar.nic.in', 'cdn.s3waas.gov.in'],
    });
    const items = await adapter.listItems(contextWith({ [BASE]: html }).context);
    expect(items.map((i) => i.title)).toEqual(['ok', 'site']);
  });

  it('reads one page only when the source is not paged', async () => {
    const { context, requested } = contextWith({ [BASE]: page1, [`${BASE}page/2/`]: page2 });
    const adapter = new HtmlListAdapter('district_office_notices', parseDistrictNotices);
    expect(await adapter.listItems(context)).toHaveLength(2);
    expect(requested).toEqual([BASE]);
  });

  it('fails clearly for a source without an address', async () => {
    const { context } = contextWith({});
    context.source.url = null;
    await expect(paged().listItems(context)).rejects.toMatchObject({ kind: 'parse' });
  });

  it('fetches an item as the file it points at', async () => {
    const { context } = contextWith({ 'https://x.gov.in/a.pdf': '%PDF' });
    const fetched = await paged().fetchItem(context, { title: 't', url: 'https://x.gov.in/a.pdf' });
    expect(fetched.body.toString()).toBe('%PDF');
    expect(fetched.mimeType).toBe('text/html');
  });
});

describe('kanpurAdapters', () => {
  it('registers one adapter for every Kanpur adapter source in config', () => {
    const registry = new AdapterRegistry(kanpurAdapters());
    const sources = loadSourceConfigs(join(__dirname, '../../../../../../../config'));
    const keys = sources
      .filter((s) => s.citySlug !== null && s.method === 'html_list')
      .map((s) => s.key);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(registry.get(key)?.key).toBe(key);
    // Every Kanpur adapter serves a configured source and every configured source has its adapter.
    expect(
      kanpurAdapters()
        .map((a) => a.key)
        .sort(),
    ).toEqual([...keys].sort());
  });
});
