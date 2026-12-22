import { isValidHostname, normaliseHost, type ResolvedEdition } from './edition-routing';

const TTL_MS = 60_000;
/** Hosts are client-controlled, so the cache must not grow without bound. */
const MAX_ENTRIES = 500;

interface CacheEntry {
  expires: number;
  edition: ResolvedEdition;
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/**
 * Asks the API which edition a host belongs to. Editions change only with a deploy, so answers are
 * kept for a minute per host; a failed call is never cached.
 */
export class EditionResolver {
  private readonly cache = new Map<string, CacheEntry>();
  /** One call per host at a time: a burst of requests for a cold host shares its lookup. */
  private readonly inflight = new Map<string, Promise<ResolvedEdition>>();

  constructor(
    private readonly apiBaseUrl: string,
    private readonly fetcher: Fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async resolve(host: string): Promise<ResolvedEdition> {
    const key = normaliseHost(host);
    if (!isValidHostname(key)) throw new Error('Not a valid host name');
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) return hit.edition;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const lookup = this.lookup(key).finally(() => this.inflight.delete(key));
    this.inflight.set(key, lookup);
    return lookup;
  }

  private async lookup(key: string): Promise<ResolvedEdition> {
    const url = `${this.apiBaseUrl}/api/v1/public/editions/resolve?host=${encodeURIComponent(key)}`;
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(3000) });
    if (!response.ok) throw new Error(`Edition lookup failed with status ${response.status}`);
    const body = (await response.json()) as { data?: Partial<ResolvedEdition> };
    const slug = body.data?.slug;
    if (typeof slug !== 'string' || !Array.isArray(body.data?.domains)) {
      throw new Error('Edition lookup returned an unexpected body');
    }
    const edition = {
      slug,
      domains: body.data.domains.map((domain) => normaliseHost(String(domain))),
    };
    if (this.cache.size >= MAX_ENTRIES) this.cache.delete(this.cache.keys().next().value as string);
    this.cache.set(key, { expires: this.now() + TTL_MS, edition });
    return edition;
  }
}
