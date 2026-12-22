import * as cheerio from 'cheerio';
import type { ListedItem } from './adapter';
import { absoluteUrl, cleanText, findDate, isDocumentLink } from './html-utils';

type Selection = ReturnType<ReturnType<cheerio.CheerioAPI>['closest']>;

const GENERIC_LINK_TEXT =
  /^(click here|here|download|view|view pdf|pdf|read more|more|new|डाउनलोड|देखें|यहाँ क्लिक करें|यहां क्लिक करें)$/i;

export interface DatedLinkOptions {
  /** Links whose address matches this are not notices (menus, the page's own sections). */
  skipAddress?: RegExp;
}

/**
 * The text that belongs to one link inside a container that holds several: what lies before it back
 * to the previous link (its title and date) and the link text. Text after the last link belongs to no link.
 * A container with a single link gives all its text.
 */
export function contextOf(
  $: cheerio.CheerioAPI,
  container: Selection,
  anchorIndex: number,
): string {
  if (container.find('a[href]').length <= 1 || anchorIndex < 0) return cleanText(container.text());
  const index = anchorIndex;
  const copy = container.clone();
  copy.find('a[href]').each((i, a) => {
    $(a).prepend(`\uE000S${i}\uE001`).append(`\uE000E${i}\uE001`);
  });
  const text = copy.text();
  const start = text.indexOf(`\uE000S${index}\uE001`);
  const end = text.indexOf(`\uE000E${index}\uE001`);
  if (start < 0 || end < start) return cleanText(container.text());
  const marker = /\uE000[SE]\d+\uE001/g;
  const previous = [...text.slice(0, start).matchAll(/\uE000E\d+\uE001/g)].pop();
  const lead = text.slice(previous ? previous.index + previous[0].length : 0, start);
  return cleanText(`${lead}${text.slice(start, end)}`.replace(marker, ''));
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
    const context = container.length
      ? contextOf($, container, container.find('a[href]').index(anchor))
      : '';
    const title = !linkText || GENERIC_LINK_TEXT.test(linkText) ? context : linkText;
    if (!title) return;

    seen.add(url);
    const listedDate = findDate(linkText) ?? findDate(context) ?? undefined;
    items.push({ title, url, ...(listedDate ? { listedDate } : {}) });
  });
  return items;
}
