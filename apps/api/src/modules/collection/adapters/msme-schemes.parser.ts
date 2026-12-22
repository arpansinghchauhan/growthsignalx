import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { absoluteUrl, cleanText, findDate, isDocumentLink } from './html-utils';

// The schemes the department's homepage lists (Feature003 §6): CM-YUVA, MYSY, VSSY, ODOP.
const SCHEME = /(cm[\s-]*yuva|mysy|vssy|odop|मुख्यमंत्री युवा|एक जनपद एक उत्पाद|योजना|scheme)/i;

// A bare "Schemes" or "All Schemes" is a menu entry, not a scheme.
const MENU_LABEL = /^(?:(?:all|list of|view all|सभी)\s*)?(?:schemes?|योजना(?:एं|एँ|ओं)?)$/i;

/**
 * The scheme list on the MSME department homepage. A scheme is a link to its own page, so those
 * items are marked `refetch`: the page changes in place (new eligibility, new dates) and an
 * unchanged page is not archived again. PDF links on the page are listed as ordinary documents.
 */
export function parseMsmeSchemes(html: string, pageUrl: string): ListedItem[] {
  const $ = cheerio.load(html);
  const items: ListedItem[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, anchor) => {
    const url = absoluteUrl($(anchor).attr('href'), pageUrl);
    if (!url || seen.has(url)) return;
    const text = cleanText($(anchor).text()) || cleanText($(anchor).attr('title'));
    if (!text) return;

    // Menus, headers and footers hold navigation, never the department's own scheme list.
    if ($(anchor).closest('nav, header, footer').length > 0) return;
    if (MENU_LABEL.test(text)) return;

    const document = isDocumentLink(url);
    // Menu entries and links to other sites are not schemes of this department.
    const sameSite = new URL(url).host === new URL(pageUrl).host;
    if (!document && !(sameSite && SCHEME.test(text))) return;
    if (new URL(url).pathname === new URL(pageUrl).pathname && !document) return;

    seen.add(url);
    const listedDate = findDate(text) ?? undefined;
    items.push({
      title: text,
      url,
      ...(listedDate ? { listedDate } : {}),
      ...(document ? {} : { refetch: true }),
    });
  });
  return items;
}
