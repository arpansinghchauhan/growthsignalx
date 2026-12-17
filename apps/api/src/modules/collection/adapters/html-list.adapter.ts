import type { Adapter, AdapterContext, FetchedDocument, ListedItem } from './adapter';
import { fetchItemAsFile } from './adapter';
import { FetchError } from '../http/fetch-error';
import { isCollectableLink } from './html-utils';

export type PageParser = (html: string, pageUrl: string) => ListedItem[];

export interface HtmlListOptions {
  /** Listing pages that follow the first one, at `<url>page/N/`; a crawl stops at the first known item. */
  paged?: { maxPages: number };
  /** Hosts (and their subdomains) the source's documents may live on. Other links are dropped. */
  allowedHosts?: readonly string[];
}

/** Never crawl more pages than this in one run, whatever the options say. */
const HARD_PAGE_LIMIT = 50;

function pageAddress(base: string, page: number): string {
  if (page === 1) return base;
  return `${base.replace(/\/+$/, '')}/page/${page}/`;
}

/**
 * A source whose listing is one HTML page, or numbered pages, with the documents behind its links.
 * The parser is a pure function of the page's HTML, so it is tested on saved pages.
 */
export class HtmlListAdapter implements Adapter {
  constructor(
    readonly key: string,
    private readonly parse: PageParser,
    private readonly options: HtmlListOptions = {},
  ) {}

  async listItems(context: AdapterContext): Promise<ListedItem[]> {
    const url = context.source.url;
    if (!url) throw new FetchError('parse', `source ${this.key} has no url`);
    const maxPages = Math.min(this.options.paged?.maxPages ?? 1, HARD_PAGE_LIMIT);

    const items: ListedItem[] = [];
    const seen = new Set<string>();
    for (let page = 1; page <= maxPages; page++) {
      const address = pageAddress(url, page);
      let html: string;
      try {
        html = (await context.http.get(address)).body.toString('utf-8');
      } catch (error) {
        // The page after the last one is a 404: the crawl is complete.
        if (page > 1 && error instanceof FetchError && error.httpStatus === 404) break;
        throw error;
      }

      const found = this.parse(html, address).filter(
        (item) => !seen.has(item.url) && isCollectableLink(item.url, this.options.allowedHosts),
      );
      if (found.length === 0) break;
      for (const item of found) {
        seen.add(item.url);
        items.push(item);
      }
      if (page < maxPages && (await this.reachedKnown(context, found))) break;
    }
    return items;
  }

  private async reachedKnown(context: AdapterContext, found: ListedItem[]): Promise<boolean> {
    for (const item of found) if (await context.isKnown(item.url)) return true;
    return false;
  }

  fetchItem(context: AdapterContext, item: ListedItem): Promise<FetchedDocument> {
    return fetchItemAsFile(context, item);
  }
}
