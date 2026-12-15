import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { absoluteUrl, cleanText, findDate, isDocumentLink } from './html-utils';

const GENERIC_LINK_TEXT =
  /^(click here|here|download|view|view pdf|pdf|read more|more|new|डाउनलोड|देखें|यहाँ क्लिक करें|यहां क्लिक करें)$/i;

// "Visible upto: 31/12/2026", "Visible Up to 31-12-2026" and the Hindi "दृश्य तिथि: ..." wording.
const VISIBLE_UPTO =
  /(?:visible\s*up\s*to|visible\s*till|दृश्य\s*(?:तिथि|तक))\s*[:\-–]?\s*[0-9A-Za-z/.\- ]{6,24}/i;

/**
 * Notices on the homepage of UPSSSC and UPPSC (Feature003 §6): a row or list item with a title, a
 * date, a "Visible upto" date and a file. The notice disappears from the page after "Visible upto",
 * so that date goes to `extra.visibleUpto` and the source must run daily. The listing date is the
 * first date in the row that is not the "Visible upto" one.
 */
export function parseNoticeBoard(html: string, pageUrl: string): ListedItem[] {
  const $ = cheerio.load(html);
  const items: ListedItem[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, anchor) => {
    const url = absoluteUrl($(anchor).attr('href'), pageUrl);
    if (!url || !isDocumentLink(url) || seen.has(url)) return;

    const linkText = cleanText($(anchor).text()) || cleanText($(anchor).attr('title'));
    const container = $(anchor).closest('tr, li, p');
    const rowText = cleanText(container.length ? container.text() : '');
    const visibleMatch = VISIBLE_UPTO.exec(rowText);
    const visibleUpto = visibleMatch ? findDate(visibleMatch[0]) : null;
    const rest = visibleMatch ? rowText.replace(visibleMatch[0], ' ') : rowText;

    const title = !linkText || GENERIC_LINK_TEXT.test(linkText) ? cleanText(rest) : linkText;
    if (!title) return;

    seen.add(url);
    const listedDate = findDate(rest) ?? undefined;
    items.push({
      title,
      url,
      ...(listedDate ? { listedDate } : {}),
      ...(visibleUpto ? { extra: { visibleUpto } } : {}),
    });
  });
  return items;
}
