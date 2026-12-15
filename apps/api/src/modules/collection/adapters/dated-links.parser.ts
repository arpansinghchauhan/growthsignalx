import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { absoluteUrl, cleanText, findDate, isDocumentLink } from './html-utils';

const GENERIC_LINK_TEXT =
  /^(click here|here|download|view|view pdf|pdf|read more|more|new|डाउनलोड|देखें|यहाँ क्लिक करें|यहां क्लिक करें)$/i;

export interface DatedLinkOptions {
  /** Links whose address matches this are not notices (menus, the page's own sections). */
  skipAddress?: RegExp;
}

/**
 * Document links on a static page whose notices are plain links with the date in the text:
 * the KMC tenders page and the KDA homepage. The title is the link text; when that is only
 * "Click here" the text of the surrounding row or list item is used instead.
 */
export function parseDatedDocumentLinks(
  html: string,
  pageUrl: string,
  options: DatedLinkOptions = {},
): ListedItem[] {
  const $ = cheerio.load(html);
  const items: ListedItem[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_, anchor) => {
    const url = absoluteUrl($(anchor).attr('href'), pageUrl);
    if (!url || !isDocumentLink(url) || seen.has(url)) return;
    if (options.skipAddress?.test(url)) return;

    const linkText = cleanText($(anchor).text()) || cleanText($(anchor).attr('title'));
    const container = $(anchor).closest('tr, li, p');
    const context = cleanText(container.length ? container.text() : '');
    const title = !linkText || GENERIC_LINK_TEXT.test(linkText) ? context : linkText;
    if (!title) return;

    seen.add(url);
    const listedDate = findDate(linkText) ?? findDate(context) ?? undefined;
    items.push({ title, url, ...(listedDate ? { listedDate } : {}) });
  });
  return items;
}
