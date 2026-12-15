import type { HttpResponse } from '../http/polite-http-client';

/** An item an adapter found on a source's listing page or feed. */
export interface ListedItem {
  title: string;
  /** Absolute address of the document. It is the item's identity: seen once, not fetched again. */
  url: string;
  /** The date shown on the listing, `YYYY-MM-DD`. */
  listedDate?: string;
  /** Anything else the listing shows that a later step needs, e.g. `{ visibleUpto: '2026-12-31' }`. */
  extra?: Record<string, string | number | boolean | null>;
  /** The page behind `url` changes over time: fetch it every run and archive it when it differs. */
  refetch?: boolean;
}

export interface FetchedDocument {
  body: Buffer;
  mimeType: string;
}

/** The part of a Source an adapter may read. */
export interface AdapterSource {
  key: string;
  url: string | null;
  extraUrls: string[];
  cityId: string | null;
}

export interface AdapterContext {
  source: AdapterSource;
  /** The polite client. An adapter never opens a connection of its own. */
  http: { get(url: string): Promise<HttpResponse> };
  /** Whether a document from this address is already archived. Lets a paged crawl stop at the first known item. */
  isKnown(url: string): Promise<boolean>;
}

/** One source's parser (Feature003 §5). Registered under the key of the source it serves. */
export interface Adapter {
  readonly key: string;
  listItems(context: AdapterContext): Promise<ListedItem[]>;
  fetchItem(context: AdapterContext, item: ListedItem): Promise<FetchedDocument>;
}

/** What most adapters need from `fetchItem`: the file at the item's address, as it is. */
export async function fetchItemAsFile(
  context: AdapterContext,
  item: ListedItem,
): Promise<FetchedDocument> {
  const response = await context.http.get(item.url);
  return { body: response.body, mimeType: response.contentType.split(';')[0]!.trim() };
}
