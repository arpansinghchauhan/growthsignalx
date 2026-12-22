import type { Adapter, AdapterContext, FetchedDocument, ListedItem } from './adapter';
import { fetchItemAsFile } from './adapter';
import { FetchError } from '../http/fetch-error';
import { parsePibFeedLinks, parseRssFeed } from './rss.parser';

export interface RssOptions {
  /** The source url is an index page that links to the feeds (PIB), not a feed itself. */
  discoverFeeds?: (html: string, pageUrl: string) => string[];
}

/**
 * A source published as one or more RSS/Atom feeds: the source `url` and every `extraUrls` entry.
 * The item is the page the entry links to. One feed that fails does not hide the others, but when
 * every feed fails (or an index page names no feed at all) the first error is raised so the run is
 * recorded as failed.
 */
export class RssAdapter implements Adapter {
  constructor(
    readonly key: string,
    private readonly options: RssOptions = {},
  ) {}

  async listItems(context: AdapterContext): Promise<ListedItem[]> {
    const { url, extraUrls } = context.source;
    if (!url) throw new FetchError('parse', `source ${this.key} has no url`);

    const feeds: string[] = [];
    let firstError: unknown;
    for (const address of [url, ...extraUrls]) {
      try {
        const body = (await context.http.get(address)).body.toString('utf-8');
        if (this.options.discoverFeeds && !/<(rss|feed)[\s>]/i.test(body)) {
          const found = this.options.discoverFeeds(body, address);
          // An index page with no feed link is a changed page, not an empty source: say so.
          if (found.length === 0) {
            firstError ??= new FetchError('parse', `no feed links found on ${address}`);
          }
          feeds.push(...found);
        } else {
          feeds.push(address);
        }
      } catch (error) {
        firstError ??= error;
      }
    }

    const items: ListedItem[] = [];
    const seen = new Set<string>();
    let succeeded = false;
    for (const feed of feeds) {
      try {
        const xml = (await context.http.get(feed)).body.toString('utf-8');
        succeeded = true;
        for (const item of parseRssFeed(xml, feed)) {
          if (seen.has(item.url)) continue;
          seen.add(item.url);
          items.push(item);
        }
      } catch (error) {
        firstError ??= error;
      }
    }
    if (!succeeded && firstError) throw firstError;
    return items;
  }

  fetchItem(context: AdapterContext, item: ListedItem): Promise<FetchedDocument> {
    return fetchItemAsFile(context, item);
  }
}

export const rssAdapter = (key: string): RssAdapter => new RssAdapter(key);
export const pibAdapter = (key: string): RssAdapter =>
  new RssAdapter(key, { discoverFeeds: parsePibFeedLinks });
