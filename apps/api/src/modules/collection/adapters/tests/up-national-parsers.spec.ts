import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FetchError } from '../../http/fetch-error';
import type { AdapterContext } from '../adapter';
import { AdapterRegistry } from '../adapter-registry';
import { loadSourceConfigs } from '../../services/source-config';
import { parseDatedDocumentLinks } from '../dated-links.parser';
import { parseMsmeSchemes } from '../msme-schemes.parser';
import { parseNoticeBoard } from '../notice-board.parser';
import { pibAdapter, rssAdapter } from '../rss.adapter';
import { parsePibFeedLinks, parseRssFeed } from '../rss.parser';
import { upNationalAdapters } from '../up-national-adapters';

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');

describe('up_info_cabinet / up_info_cm_press (dated document links)', () => {
  const items = parseDatedDocumentLinks(
    fixture('up_info_cabinet/page.html'),
    'https://information.up.gov.in/hi_cabinet-decision-new.aspx',
  );

  it('lists each decision PDF with the dd/Mon/yyyy date of its row', () => {
    expect(items.map((i) => [i.url, i.listedDate])).toEqual([
      ['https://information.up.gov.in/Upload/cabinet/18nov2026.pdf', '2026-11-18'],
      ['https://information.up.gov.in/Upload/cabinet/05nov2026.pdf', '2026-11-05'],
    ]);
  });

  it('takes the row text as the title when the link only says "Download"', () => {
    expect(items[0]!.title).toContain('मंत्रिपरिषद की बैठक में लिए गए निर्णय');
    expect(items[0]!.title).not.toBe('डाउनलोड');
    expect(items[1]!.title).toContain('कैबिनेट निर्णय');
  });
});

describe('parseNoticeBoard (UPSSSC, UPPSC)', () => {
  const items = parseNoticeBoard(fixture('upsssc_notices/page.html'), 'https://upsssc.gov.in/');

  it('keeps the visible-upto date apart from the listing date', () => {
    expect(items[0]).toEqual({
      title: 'विज्ञापन संख्या 12-परीक्षा/2026',
      url: 'https://upsssc.gov.in/Upload/adv-12-2026.pdf',
      listedDate: '2026-12-10',
      extra: { visibleUpto: '2027-01-31' },
    });
  });

  it('reads "Visible Up to" with dashes and does not take it as the listing date', () => {
    expect(items[1]).toMatchObject({
      title: 'PET Result',
      listedDate: '2026-12-01',
      extra: { visibleUpto: '2026-12-15' },
    });
  });

  it('gives no extra for a notice without a visible-upto date, and skips page links', () => {
    expect(items).toHaveLength(3);
    expect(items[2]!.extra).toBeUndefined();
    expect(items[2]!.listedDate).toBe('2026-11-02');
  });

  it('gives each notice only its own text, and no shared "Visible upto", when one element holds several', () => {
    const html = `<html><body><p>
      01/12/2026 <a href="/Upload/a.pdf">Notice A</a> Visible upto: 15/12/2026
      02/12/2026 <a href="/Upload/b.pdf">Click here</a>
    </p></body></html>`;
    const items = parseNoticeBoard(html, 'https://uppsc.up.nic.in/');
    expect(items[0]).toMatchObject({ title: 'Notice A', listedDate: '2026-12-01' });
    expect(items[1]).toMatchObject({ listedDate: '2026-12-02' });
    expect(items[1]!.title).not.toContain('Notice A');
    // Whose "Visible upto" it is cannot be told, so neither notice gets one.
    expect(items[0]!.extra).toBeUndefined();
    expect(items[1]!.extra).toBeUndefined();
  });

  it('gives no items for a page without documents', () => {
    expect(parseNoticeBoard('<html><body></body></html>', 'https://uppsc.up.nic.in/')).toEqual([]);
  });
});

describe('parseMsmeSchemes', () => {
  const items = parseMsmeSchemes(fixture('up_msme_schemes/page.html'), 'https://msme.up.gov.in/');

  it('lists scheme pages (refetched) and PDFs, not menus or other sites', () => {
    expect(items).toEqual([
      { title: 'CM-YUVA Scheme', url: 'https://msme.up.gov.in/schemes/cm-yuva', refetch: true },
      {
        title: 'ODOP - एक जनपद एक उत्पाद योजना',
        url: 'https://msme.up.gov.in/schemes/odop',
        refetch: true,
      },
      {
        title: 'VSSY guidelines 01/12/2026',
        url: 'https://msme.up.gov.in/docs/vssy-guidelines.pdf',
        listedDate: '2026-12-01',
      },
    ]);
  });

  it('does not take "All Schemes" or a bare "योजना" menu link for a scheme', () => {
    const titles = items.map((item) => item.title);
    expect(titles).not.toContain('All Schemes');
    expect(titles).not.toContain('योजना');
    expect(items.map((item) => item.url)).not.toContain('https://msme.up.gov.in/schemes');
  });

  it('still accepts a scheme whose name merely contains the word', () => {
    const html = '<ul><li><a href="/s/loan">Margin Money Scheme</a></li></ul>';
    expect(parseMsmeSchemes(html, 'https://msme.up.gov.in/')).toEqual([
      { title: 'Margin Money Scheme', url: 'https://msme.up.gov.in/s/loan', refetch: true },
    ]);
  });
});

describe('parseRssFeed', () => {
  it('reads title, link and the IST date of the publication time', () => {
    const items = parseRssFeed(
      fixture('rbi_press/pressreleases.xml'),
      'https://rbi.org.in/pressreleases_rss.xml',
    );
    expect(items).toEqual([
      {
        title: 'RBI imposes monetary penalty on a co-operative bank',
        url: 'https://rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=60001',
        listedDate: '2026-12-15',
      },
      {
        // 23:30 UTC on the 14th is already the 15th in India.
        title: 'Money Market Operations',
        url: 'https://rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=60002',
        listedDate: '2026-12-15',
      },
    ]);
  });

  it('reads Atom entries', () => {
    const atom = `<feed><entry><title>T</title><link href="/a"/><updated>2026-12-01T10:00:00+05:30</updated></entry></feed>`;
    expect(parseRssFeed(atom, 'https://x.gov.in/feed')).toEqual([
      { title: 'T', url: 'https://x.gov.in/a', listedDate: '2026-12-01' },
    ]);
  });

  it.each([
    ['01/02/2027', '2027-02-01'], // day-first, as on Indian sites (Date would say 2 January)
    ['15-12-2026 10:30', '2026-12-15'],
    ['Tue, 15 Dec 2026 20:00:00 GMT', '2026-12-16'], // 01:30 on the 16th in India
    ['2026-12-14T23:30:00Z', '2026-12-15'],
    ['2026-12-15', '2026-12-15'],
  ])('reads the feed date %j as %s', (text, expected) => {
    const xml = `<rss><channel><item><title>T</title><link>/a</link><pubDate>${text}</pubDate></item></channel></rss>`;
    expect(parseRssFeed(xml, 'https://x.gov.in/f')[0]!.listedDate).toBe(expected);
  });

  it('leaves the date out when the text holds none', () => {
    const xml = `<rss><channel><item><title>T</title><link>/a</link><pubDate>recently</pubDate></item></channel></rss>`;
    expect(parseRssFeed(xml, 'https://x.gov.in/f')[0]).toEqual({
      title: 'T',
      url: 'https://x.gov.in/a',
    });
  });

  it('gives no items for a feed with no entries', () => {
    expect(parseRssFeed('<rss><channel></channel></rss>', 'https://x.gov.in/f')).toEqual([]);
  });
});

describe('parsePibFeedLinks', () => {
  it('picks the national and Lucknow feeds from the index page', () => {
    expect(
      parsePibFeedLinks(fixture('pib_rss/viewrss.html'), 'https://pib.gov.in/ViewRss.aspx'),
    ).toEqual([
      'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3',
      'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=11',
    ]);
  });

  it('takes a bare "Press Release" feed but not another region with those words', () => {
    const html = `<a href="RssMain.aspx?Regid=1">Press Release</a>
      <a href="RssMain.aspx?Regid=5">Press Release - Chennai</a>
      <a href="RssMain.aspx?Regid=7"></a>`;
    expect(parsePibFeedLinks(html, 'https://pib.gov.in/ViewRss.aspx')).toEqual([
      'https://pib.gov.in/RssMain.aspx?Regid=1',
    ]);
  });
});

function contextWith(
  url: string,
  extraUrls: string[],
  pages: Record<string, string | Error>,
): { context: AdapterContext; requested: string[] } {
  const requested: string[] = [];
  return {
    requested,
    context: {
      source: { key: 'k', url, extraUrls, cityId: null },
      http: {
        get: async (address) => {
          requested.push(address);
          const page = pages[address];
          if (page instanceof Error) throw page;
          if (page === undefined) throw new FetchError('http_4xx', 'not found', 404);
          return { url: address, status: 200, contentType: 'text/xml', body: Buffer.from(page) };
        },
      },
      isKnown: async () => false,
    },
  };
}

describe('RssAdapter', () => {
  const press = 'https://rbi.org.in/pressreleases_rss.xml';
  const notes = 'https://rbi.org.in/notifications_rss.xml';

  it('reads the url and the extra feeds and drops an item repeated across feeds', async () => {
    const { context } = contextWith(press, [notes], {
      [press]: fixture('rbi_press/pressreleases.xml'),
      [notes]: fixture('rbi_press/notifications.xml'),
    });
    const items = await rssAdapter('rbi_press').listItems(context);
    expect(items.map((i) => i.title)).toEqual([
      'RBI imposes monetary penalty on a co-operative bank',
      'Money Market Operations',
      'Master Direction update',
    ]);
  });

  it('still lists the working feed when another one fails', async () => {
    const { context } = contextWith(press, [notes], {
      [press]: fixture('rbi_press/pressreleases.xml'),
      [notes]: new FetchError('network', 'down'),
    });
    expect(await rssAdapter('rbi_press').listItems(context)).toHaveLength(2);
  });

  it('raises the error when every feed fails, so the run is recorded as failed', async () => {
    const { context } = contextWith(press, [notes], {
      [press]: new FetchError('tls', 'bad certificate'),
      [notes]: new FetchError('network', 'down'),
    });
    await expect(rssAdapter('rbi_press').listItems(context)).rejects.toMatchObject({ kind: 'tls' });
  });

  it('fails when the source has no url', async () => {
    const { context } = contextWith('', [], {});
    context.source.url = null;
    await expect(rssAdapter('rbi_press').listItems(context)).rejects.toBeInstanceOf(FetchError);
  });

  it('fetches an item as the page it links to', async () => {
    const { context } = contextWith(press, [], { 'https://rbi.org.in/a': '<html/>' });
    const fetched = await rssAdapter('rbi_press').fetchItem(context, {
      title: 't',
      url: 'https://rbi.org.in/a',
    });
    expect(fetched.body.toString()).toBe('<html/>');
  });
});

describe('pib_rss adapter', () => {
  const index = 'https://pib.gov.in/ViewRss.aspx';
  const national = 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3';
  const lucknow = 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=11';

  it('finds the feeds on the index page and lists their entries', async () => {
    const { context, requested } = contextWith(index, [], {
      [index]: fixture('pib_rss/viewrss.html'),
      [national]: fixture('pib_rss/feed.xml'),
      [lucknow]: '<rss><channel></channel></rss>',
    });
    const items = await pibAdapter('pib_rss').listItems(context);
    expect(items).toEqual([
      {
        title: 'Cabinet approves scheme',
        url: 'https://pib.gov.in/PressReleasePage.aspx?PRID=2100001',
        listedDate: '2026-12-16',
      },
    ]);
    expect(requested).toContain(lucknow);
  });

  it('fails with a parse error when the index page names no feed at all', async () => {
    const { context } = contextWith(index, [], { [index]: '<html><body>Moved</body></html>' });
    await expect(pibAdapter('pib_rss').listItems(context)).rejects.toMatchObject({
      kind: 'parse',
    });
  });

  it('reads the url directly when it already is a feed', async () => {
    const { context } = contextWith(national, [], { [national]: fixture('pib_rss/feed.xml') });
    expect(await pibAdapter('pib_rss').listItems(context)).toHaveLength(1);
  });
});

describe('upNationalAdapters', () => {
  it('registers one adapter for every state and national adapter source in config', () => {
    const registry = new AdapterRegistry(upNationalAdapters());
    const sources = loadSourceConfigs(join(__dirname, '../../../../../../../config'));
    const keys = sources
      .filter((s) => s.citySlug === null && (s.method === 'html_list' || s.method === 'rss'))
      .map((s) => s.key);
    expect(keys).toHaveLength(8);
    for (const key of keys) expect(registry.get(key)?.key).toBe(key);
  });
});
