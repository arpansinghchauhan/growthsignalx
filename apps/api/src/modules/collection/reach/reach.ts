import type { SourceValues } from '../services/source-config';
import { detectBlocked } from '../http/blocked-detection';
import type { Clock } from '../http/clock';
import { systemClock } from '../http/clock';
import { HostGate } from '../http/host-gate';
import { classify } from '../http/polite-http-client';
import { parseRobots } from '../http/robots';
import { fetchTransport, HttpTransport } from '../http/transport';

export type RobotsOutcome = 'allowed' | 'disallowed' | 'unreadable';

interface RobotsView {
  readable: boolean;
  isAllowed(path: string): boolean;
}

/** What one probe of a source's entry URL found (Feature003 §7). */
export interface ReachRow {
  key: string;
  url: string;
  /** HTTP status of the last answer, or null when none came. */
  status: number | null;
  /** True when no certificate error occurred; null when the probe never got that far. */
  tlsOk: boolean | null;
  responseMs: number | null;
  /** Why the page looks like a captcha or login wall, or null. */
  blocked: string | null;
  robots: RobotsOutcome;
  /** The failure in one line, when there was one. */
  error: string | null;
}

export interface ProbeOptions {
  botName: string;
  botContactUrl: string;
  transport?: HttpTransport;
  clock?: Clock;
  minGapMs?: number;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
  maxRedirects?: number;
}

/** Sources with an adapter: the ones `pnpm reach` checks. Manual and offline sources have none. */
export function adapterSources(sources: SourceValues[]): SourceValues[] {
  return sources.filter((s) => s.method !== 'manual' && s.method !== 'offline' && s.url);
}

/**
 * Fetches each entry URL once and records what a collector would meet. Follows ADR-0004 like the
 * collector does: identifies itself, waits between requests to a host, reads robots.txt first and
 * never asks for a page it disallows, never turns TLS checking off, never tries past a captcha.
 * It needs no database.
 */
export class ReachabilityProbe {
  private readonly transport: HttpTransport;
  private readonly clock: Clock;
  private readonly gate: HostGate;
  private readonly robots = new Map<string, Promise<RobotsView>>();
  private readonly userAgent: string;
  private readonly productToken: string;

  constructor(private readonly options: ProbeOptions) {
    this.transport = options.transport ?? fetchTransport;
    this.clock = options.clock ?? systemClock;
    this.gate = new HostGate(this.clock, options.minGapMs ?? 3_000);
    this.userAgent = `${options.botName}-bot/1.0 (+${options.botContactUrl})`;
    this.productToken = `${options.botName}-bot`.toLowerCase().replace(/\s+/g, '-');
  }

  /** One row per source (its entry URL) and one per extra URL, in order. */
  async probeAll(sources: SourceValues[]): Promise<ReachRow[]> {
    const rows: ReachRow[] = [];
    for (const source of adapterSources(sources)) {
      for (const url of [source.url!, ...source.extraUrls]) {
        rows.push(await this.probe(source.key, url));
      }
    }
    return rows;
  }

  async probe(key: string, url: string): Promise<ReachRow> {
    const row: ReachRow = {
      key,
      url,
      status: null,
      tlsOk: null,
      responseMs: null,
      blocked: null,
      robots: 'allowed',
      error: null,
    };
    let current: URL;
    try {
      current = new URL(url);
    } catch {
      row.error = 'not a URL';
      return row;
    }
    try {
      for (let hop = 0; hop <= (this.options.maxRedirects ?? 5); hop++) {
        const robots = await this.robotsFor(current);
        if (!robots.isAllowed(current.pathname + current.search)) {
          row.robots = robots.readable ? 'disallowed' : 'unreadable';
          row.error = robots.readable
            ? `robots.txt does not allow ${current.pathname}`
            : 'robots.txt could not be read, so the collector would not crawl';
          return row;
        }
        const response = await this.request(current);
        row.responseMs = response.ms;
        row.status = response.status;
        row.tlsOk = true;
        if (response.status >= 300 && response.status < 400 && response.location) {
          current = new URL(response.location, current);
          continue;
        }
        row.blocked = detectBlocked({
          url: current.toString(),
          contentType: response.contentType,
          html: /html/i.test(response.contentType) ? response.body.toString('utf8') : '',
        });
        if (response.status >= 400) row.error = `HTTP ${response.status}`;
        return row;
      }
      row.error = 'too many redirects';
    } catch (error) {
      const failure = classify(error);
      row.error = failure.message;
      if (failure.kind === 'tls') row.tlsOk = false;
    }
    return row;
  }

  private robotsFor(url: URL): Promise<RobotsView> {
    let cached = this.robots.get(url.origin);
    if (!cached) {
      cached = this.readRobots(url.origin);
      this.robots.set(url.origin, cached);
    }
    return cached;
  }

  private async readRobots(origin: string): Promise<RobotsView> {
    try {
      let target = new URL('/robots.txt', origin);
      for (let hop = 0; hop < 5; hop++) {
        const response = await this.request(target);
        if (response.status >= 300 && response.status < 400 && response.location) {
          target = new URL(response.location, target);
          continue;
        }
        if (response.status >= 500) break;
        // No robots.txt at all means everything is allowed (RFC 9309).
        if (response.status >= 400) return { readable: true, isAllowed: () => true };
        const rules = parseRobots(response.body.toString('utf8'), this.productToken);
        return { readable: true, isAllowed: (path) => rules.isAllowed(path) };
      }
    } catch (error) {
      // A certificate problem is reported on the page request itself; any other failure means
      // robots.txt could not be read, which the collector treats as "do not crawl".
      if (classify(error).kind === 'tls') return { readable: true, isAllowed: () => true };
    }
    return { readable: false, isAllowed: () => false };
  }

  /** One request; `ms` is the time the server took, not the wait for the host gap. */
  private async request(url: URL): Promise<Awaited<ReturnType<HttpTransport>> & { ms: number }> {
    const release = await this.gate.acquire(url.host);
    const started = this.clock.now();
    try {
      const response = await this.transport({
        url: url.toString(),
        userAgent: this.userAgent,
        connectTimeoutMs: this.options.connectTimeoutMs ?? 10_000,
        totalTimeoutMs: this.options.totalTimeoutMs ?? 60_000,
        maxBytes: 5 * 1024 * 1024,
      });
      return { ...response, ms: this.clock.now() - started };
    } finally {
      release();
    }
  }
}
