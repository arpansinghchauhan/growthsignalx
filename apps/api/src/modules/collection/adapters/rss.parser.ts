import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { istDate } from '../../../shared/utils/dates';
import { absoluteUrl, cleanText, findDate } from './html-utils';

/** `Tue, 15 Dec 2026 10:30:00 +0530` or `2026-12-15T10:30:00+05:30` (and a plain `2026-12-15`). */
const STANDARD_DATE =
  /^(?:\d{4}-\d{2}-\d{2}(?:$|[T\s])|(?:[A-Za-z]{3},\s*)?\d{1,2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2})/;

/** `Tue, 15 Dec 2026 10:30:00 +0530` (RSS) or an ISO timestamp (Atom) as an IST calendar date. */
function feedDate(value: string): string | undefined {
  const text = cleanText(value);
  if (!text) return undefined;
  // RFC 822 and ISO carry a time zone, so they go through the IST conversion. Anything else is
  // read day-first like the rest of the site text: `Date` would read 01/02/2027 as 2 January.
  if (!STANDARD_DATE.test(text)) {
    const dayFirst = findDate(text);
    if (dayFirst) return dayFirst;
  }
  const instant = new Date(text);
  return Number.isNaN(instant.getTime()) ? (findDate(text) ?? undefined) : istDate(instant);
}

/** Items of an RSS 2.0 or Atom feed: title, link, date. Entries without a usable link are skipped. */
export function parseRssFeed(xml: string, feedUrl: string): ListedItem[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const items: ListedItem[] = [];
  const seen = new Set<string>();

  $('item, entry').each((_, node) => {
    const entry = $(node);
    const link =
      cleanText(entry.children('link').first().text()) || entry.children('link').attr('href');
    const url =
      absoluteUrl(link, feedUrl) ?? absoluteUrl(cleanText(entry.children('guid').text()), feedUrl);
    const title = cleanText(entry.children('title').first().text());
    if (!url || !title || seen.has(url)) return;
    seen.add(url);

    const listedDate = feedDate(
      entry.children('pubDate, published, updated, dc\\:date').first().text(),
    );
    items.push({ title, url, ...(listedDate ? { listedDate } : {}) });
  });
  return items;
}

/**
 * The feed addresses on PIB's RSS index page (`ViewRss.aspx`): the national feed and the regional
 * feed for Lucknow (Feature003 §6). Feeds are the links to `RssMain.aspx`; the page is read by link
 * text, so a renamed region is simply not picked up and shows as a gap in `pnpm reach`.
 */
export function parsePibFeedLinks(html: string, pageUrl: string): string[] {
  const $ = cheerio.load(html);
  const feeds: string[] = [];
  $('a[href]').each((_, anchor) => {
    const url = absoluteUrl($(anchor).attr('href'), pageUrl);
    if (!url || !/rssmain\.aspx/i.test(url) || feeds.includes(url)) return;
    const label = cleanText($(anchor).text());
    // The national feed is "All Ministries" (or a bare "Press Release"); other regions are not wanted.
    if (/lucknow|^(?:all\s*ministries|press\s*releases?)$/i.test(label)) feeds.push(url);
  });
  return feeds;
}
