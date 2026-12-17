import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { absoluteUrl, cleanText, findDate, isDocumentLink } from './html-utils';

type Column = 'title' | 'description' | 'start' | 'end' | 'file';

// Header words, English and Hindi, of the notice table on the district site.
const HEADERS: Array<[Column, RegExp]> = [
  ['start', /(start|from|शुरू|प्रारम्भ|प्रारंभ)/i],
  ['end', /(end|last|to date|अंतिम|समाप्ति)/i],
  ['file', /(file|download|document|फ़ाइल|फाइल|दस्तावेज)/i],
  ['description', /(desc|विवरण)/i],
  ['title', /(title|subject|नोटिस|शीर्षक|विषय)/i],
];

// The layout the district site had on 14 Dec 2026 (Feature003 §6): Title, Description, Start Date, End Date, File.
const DEFAULT_ORDER: Column[] = ['title', 'description', 'start', 'end', 'file'];

/** The columns the header names, or null when it does not name every column exactly once. */
function columnsOf(headerCells: string[]): Column[] | null {
  const found = headerCells.map((text) => HEADERS.find(([, pattern]) => pattern.test(text))?.[0]);
  const complete =
    found.length > 0 &&
    found.every((c): c is Column => c !== undefined) &&
    new Set(found).size === found.length;
  return complete ? (found as Column[]) : null;
}

/**
 * Items of one page of the district notices table (office notices, tenders, recruitment, past
 * notices). An empty table, a "no data" row or a row without a file gives no item.
 */
export function parseDistrictNotices(html: string, pageUrl: string): ListedItem[] {
  const $ = cheerio.load(html);
  const items: ListedItem[] = [];
  const seen = new Set<string>();

  $('table').each((_, table) => {
    const rows = $(table).find('tr').toArray();
    if (rows.length === 0) return;
    const headerCells = $(rows[0]).find('th');
    const named = columnsOf(headerCells.toArray().map((cell) => cleanText($(cell).text())));
    const columns = named ?? DEFAULT_ORDER;
    const body = headerCells.length > 0 ? rows.slice(1) : rows;

    for (const row of body) {
      const cells = $(row).children('td').toArray();
      if (cells.length < 2) continue; // a "No data found" row spans the table
      // The default layout is a guess: trust it only for a row that has exactly its columns.
      if (!named && cells.length !== DEFAULT_ORDER.length) continue;
      const cell = (column: Column) => {
        const index = columns.indexOf(column);
        return index >= 0 ? cells[index] : undefined;
      };
      const fileCell = cell('file');
      // A table with a File column lists documents: a row whose File cell holds no document link is
      // not an item. Only a table without one falls back to the row's first link.
      if (columns.includes('file') && !fileCell) continue;
      const links = (fileCell ? $(fileCell) : $(row)).find('a[href]').toArray();
      const addresses = links
        .map((a) => absoluteUrl($(a).attr('href'), pageUrl))
        .filter((u): u is string => u !== null);
      const url = fileCell
        ? addresses.find(isDocumentLink)
        : (addresses.find(isDocumentLink) ?? addresses[0]);
      if (!url || seen.has(url)) continue;

      const title =
        cleanText(cell('title') ? $(cell('title')!).text() : '') || cleanText($(links[0]).text());
      if (!title) continue;
      seen.add(url);

      const extra: Record<string, string> = {};
      const description = cleanText(cell('description') ? $(cell('description')!).text() : '');
      if (description) extra.description = description;
      const end = findDate(cell('end') ? $(cell('end')!).text() : '');
      if (end) extra.endDate = end;
      const listedDate = findDate(cell('start') ? $(cell('start')!).text() : '') ?? undefined;
      items.push({
        title,
        url,
        ...(listedDate ? { listedDate } : {}),
        ...(Object.keys(extra).length ? { extra } : {}),
      });
    }
  });
  return items;
}
