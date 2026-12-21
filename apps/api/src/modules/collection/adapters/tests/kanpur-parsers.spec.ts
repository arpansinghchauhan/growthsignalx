import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDistrictNotices } from '../district-notices.parser';
import { findDate, isCollectableLink } from '../html-utils';
import { parseKdaHome } from '../kda-home.parser';
import { parseKmcTenders } from '../kmc-tenders.parser';

const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf-8');

describe('findDate', () => {
  it.each([
    ['12/12/2026', '2026-12-12'],
    ['dated 28-11-2026 (drainage)', '2026-11-28'],
    ['Corrigendum 20.11.2026', '2026-11-20'],
    ['18/Nov/2026', '2026-11-18'],
    ['18 November 2026', '2026-11-18'],
    ['2026-12-31', '2026-12-31'],
  ])('reads %s', (text, expected) => expect(findDate(text)).toBe(expected));

  it.each(['Decision 12 2026', '12 Decision 2026', '12 Marching 2026'])(
    'does not read part of a word as a month in %j',
    (text) => expect(findDate(text)).toBeNull(),
  );

  it.each([
    ['5 Sept 2026', '2026-09-05'],
    ['5 SEPTEMBER 2026', '2026-09-05'],
    ['5-Dec-2026', '2026-12-05'],
  ])('reads whole month names in %s', (text, expected) => expect(findDate(text)).toBe(expected));

  it.each(['', 'no date here', '31/02/2026', '12/12/26', '13/13/2026'])(
    'gives null for %j',
    (text) => expect(findDate(text)).toBeNull(),
  );
});

describe('isCollectableLink', () => {
  it.each([
    'https://127.0.0.1/a.pdf',
    'https://10.0.0.5/a.pdf',
    'https://169.254.169.254/latest',
    'https://[::1]/a.pdf',
    'http://localhost/a.pdf',
    'https://intranet.localhost/a.pdf',
    'ftp://kmc.up.nic.in/a.pdf',
  ])('refuses %s whatever the allowlist', (url) => {
    expect(isCollectableLink(url)).toBe(false);
    expect(isCollectableLink(url, ['127.0.0.1', 'localhost', 'kmc.up.nic.in'])).toBe(false);
  });

  it('accepts an https or http public address when no allowlist is given', () => {
    expect(isCollectableLink('http://example.gov.in/a.pdf')).toBe(true);
  });

  it('with an allowlist accepts only https on those hosts and their subdomains', () => {
    const hosts = ['kmc.up.nic.in'];
    expect(isCollectableLink('https://kmc.up.nic.in/a.pdf', hosts)).toBe(true);
    expect(isCollectableLink('https://files.kmc.up.nic.in/a.pdf', hosts)).toBe(true);
    expect(isCollectableLink('http://kmc.up.nic.in/a.pdf', hosts)).toBe(false);
    expect(isCollectableLink('https://evil.example.com/a.pdf', hosts)).toBe(false);
    expect(isCollectableLink('https://notkmc.up.nic.in.evil.com/a.pdf', hosts)).toBe(false);
    expect(isCollectableLink('https://xkmc.up.nic.in/a.pdf', hosts)).toBe(false);
  });
});

describe('parseDistrictNotices', () => {
  const page = 'https://kanpurnagar.nic.in/notice_category/office-notice/';

  it('lists the one active office notice with its dates and file', () => {
    expect(parseDistrictNotices(fixture('district_office_notices/page.html'), page)).toEqual([
      {
        title: 'मतदाता सूची पुनरीक्षण कार्यक्रम',
        url: 'https://cdn.s3waas.gov.in/s3abc/uploads/2026/12/notice-1.pdf',
        listedDate: '2026-12-12',
        extra: {
          description: 'Special summary revision of electoral rolls',
          endDate: '2026-12-31',
        },
      },
    ]);
  });

  it('gives no items for an empty tenders table', () => {
    expect(parseDistrictNotices(fixture('district_tenders/empty.html'), page)).toEqual([]);
  });

  it('gives no items for an empty recruitment table', () => {
    expect(parseDistrictNotices(fixture('district_recruitment/empty.html'), page)).toEqual([]);
  });

  it('gives no items for a table with no rows at all', () => {
    expect(parseDistrictNotices(fixture('district_tenders/headerless-empty.html'), page)).toEqual(
      [],
    );
  });

  it('gives no items for a page without a table', () => {
    expect(parseDistrictNotices('<html><body><p>Maintenance</p></body></html>', page)).toEqual([]);
  });

  it('makes relative file links absolute, skips rows without a file and drops repeated files', () => {
    const items = parseDistrictNotices(fixture('district_recruitment/page.html'), page);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: 'Data Entry Operator भर्ती',
      url: 'https://kanpurnagar.nic.in/wp-content/uploads/2026/12/deo.pdf',
      listedDate: '2026-12-01',
    });
    expect(items[0]!.extra).toBeUndefined();
  });

  it('skips a row whose File cell has no document link, even if another cell has a link', () => {
    const html = `<table><tr><th>Title</th><th>Start Date</th><th>File</th></tr>
      <tr><td><a href="/category/">Category</a></td><td>03/01/2027</td><td><a href="/page/">Open</a></td></tr>
      <tr><td>Good</td><td>04/01/2027</td><td><a href="/page/">Open</a> <a href="/good.pdf">PDF</a></td></tr>
      <tr><td>No file</td><td>05/01/2027</td><td></td></tr></table>`;
    expect(parseDistrictNotices(html, page)).toEqual([
      { title: 'Good', url: 'https://kanpurnagar.nic.in/good.pdf', listedDate: '2027-01-04' },
    ]);
  });

  it('uses the default column order only for a row with exactly that many cells', () => {
    const html = `<table><tr><th>Sl</th><th>Name</th></tr>
      <tr><td>Five</td><td>d</td><td>01/01/2027</td><td>02/01/2027</td><td><a href="/five.pdf">x</a></td></tr>
      <tr><td>1</td><td><a href="/short.pdf">Short</a></td></tr></table>`;
    expect(parseDistrictNotices(html, page).map((i) => i.title)).toEqual(['Five']);
  });

  it('follows the header order when the site reorders its columns', () => {
    const html = `<table><tr><th>File</th><th>Title</th><th>Start Date</th></tr>
      <tr><td><a href="/a.pdf">x</a></td><td>Reordered</td><td>03/01/2027</td></tr></table>`;
    expect(parseDistrictNotices(html, page)).toEqual([
      { title: 'Reordered', url: 'https://kanpurnagar.nic.in/a.pdf', listedDate: '2027-01-03' },
    ]);
  });
});

describe('parseKmcTenders', () => {
  const page = 'https://kmc.up.nic.in/tenders-notice.html';
  const items = parseKmcTenders(fixture('kmc_tenders/page.html'), page);

  it('lists the dated PDF links, relative to the page', () => {
    expect(items.map((i) => i.url)).toEqual([
      'https://kmc.up.nic.in/docs/tender-0512.pdf',
      'https://kmc.up.nic.in/docs/tender-2811.pdf',
      'https://kmc.up.nic.in/docs/corrigendum.pdf',
    ]);
  });

  it('takes the date from the row when the link says only "Download"', () => {
    expect(items[0]).toMatchObject({ listedDate: '2026-12-05' });
    expect(items[1]).toMatchObject({ listedDate: '2026-11-28' });
  });

  it('takes the date from the link text when it has one', () => {
    expect(items[2]).toMatchObject({ title: 'Corrigendum 20.11.2026', listedDate: '2026-11-20' });
  });

  it('never lists the noticeboard, which redirects to an error page', () => {
    expect(items.some((i) => i.url.includes('noticeboard'))).toBe(false);
  });

  it('gives no items for a page with no documents', () => {
    expect(parseKmcTenders('<html><body><table></table></body></html>', page)).toEqual([]);
  });
});

describe('parseKdaHome with several links in one list item', () => {
  const items = parseKdaHome(fixture('kda_home/multi-link.html'), 'https://www.kdaindia.co.in/');

  it('gives each link its own title and date, not the whole item', () => {
    expect(items).toEqual([
      {
        title: 'नीलामी सूचना 14-12-2026 Download',
        url: 'https://www.kdaindia.co.in/uploads/auction.pdf',
        listedDate: '2026-12-14',
      },
      {
        title: 'पूर्व सूचना 02/12/2026 Download',
        url: 'https://www.kdaindia.co.in/uploads/prior.pdf',
        listedDate: '2026-12-02',
      },
      { title: 'Brochure Click here', url: 'https://www.kdaindia.co.in/uploads/brochure.pdf' },
      {
        title: 'Plan',
        url: 'https://www.kdaindia.co.in/uploads/plan.pdf',
        listedDate: '2026-11-05',
      },
    ]);
  });
});

describe('parseKdaHome', () => {
  const items = parseKdaHome(fixture('kda_home/page.html'), 'https://www.kdaindia.co.in/');

  it('lists each PDF once, with the date written in its title', () => {
    expect(items).toEqual([
      {
        title: 'नीलामी सूचना दिनांक 14-12-2026',
        url: 'https://www.kdaindia.co.in/uploads/notice-a.pdf',
        listedDate: '2026-12-14',
      },
      {
        title: 'आवंटन परिणाम 01/12/2026 (आवंटियों की सूची)',
        url: 'https://www.kdaindia.co.in/uploads/result-b.pdf',
        listedDate: '2026-12-01',
      },
      { title: 'Scheme brochure', url: 'https://www.kdaindia.co.in/uploads/notice-c.pdf' },
    ]);
  });

  it('ignores page links and script links', () => {
    expect(items.some((i) => i.url.includes('notices.php'))).toBe(false);
  });
});
