import { Logger } from '@nestjs/common';
import { detectBlocked } from './blocked-detection';
import { Clock, systemClock } from './clock';
import { FetchError } from './fetch-error';
import { HostGate } from './host-gate';
import { ALLOW_ALL, DISALLOW_ALL, parseRobots, RobotsRules } from './robots';
import { fetchTransport, HttpTransport } from './transport';

export interface PoliteClientOptions {
  /** Product name for the User-Agent (`BRAND_NAME`). */
  botName: string;
  /** Contact page for the User-Agent (`BOT_CONTACT_URL`). */
  botContactUrl: string;
  transport?: HttpTransport;
  /** Loads a page in a real browser (`needsJs` sources only). Gap, robots.txt and retries still apply. */
  renderTransport?: HttpTransport;
  clock?: Clock;
  minGapMs?: number;
  retries?: number;
  retryBaseMs?: number;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
  robotsTtlMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
}

export interface HttpResponse {
  /** The address that finally answered, after redirects. */
  url: string;
  status: number;
  contentType: string;
  body: Buffer;
}

const DEFAULTS = {
  minGapMs: 3_000,
  retries: 3,
  retryBaseMs: 1_000,
  connectTimeoutMs: 10_000,
  totalTimeoutMs: 60_000,
  robotsTtlMs: 24 * 60 * 60 * 1_000,
  maxRedirects: 5,
  maxBytes: 50 * 1024 * 1024,
};
/** A robots.txt we could not read is remembered briefly, so one run does not ask again per item. */
const ROBOTS_FAILURE_TTL_MS = 15 * 60 * 1_000;

// Node reports a certificate problem as one of these codes on the error or its cause. Handshake and
// protocol errors (EPROTO, ERR_SSL_*) are not here on purpose: they can be a passing fault, so they
// are ordinary network errors and get the normal retries. Verification itself is never relaxed.
const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
  'HOSTNAME_MISMATCH',
]);

function errorCodes(error: unknown): string[] {
  const codes: string[] = [];
  for (let e: unknown = error, depth = 0; e && typeof e === 'object' && depth < 4; depth++) {
    const { code, cause } = e as { code?: unknown; cause?: unknown };
    if (typeof code === 'string') codes.push(code);
    e = cause;
  }
  return codes;
}

/** Network, TLS or timeout failure of a transport, as a FetchError. */
export function classify(error: unknown): FetchError {
  if (error instanceof FetchError) return error;
  const codes = errorCodes(error);
  const message = error instanceof Error ? error.message : String(error);
  if (codes.some((code) => TLS_CODES.has(code))) {
    return new FetchError('tls', `TLS verification failed (${codes[0]})`);
  }
  if (
    codes.includes('ABORT_ERR') ||
    codes.includes('UND_ERR_CONNECT_TIMEOUT') ||
    codes.includes('ETIMEDOUT') ||
    (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
  ) {
    return new FetchError('timeout', 'request timed out');
  }
  return new FetchError('network', message.slice(0, 200));
}

/**
 * The only way adapters reach the network (ADR-0004): identifies the bot, waits at least 3 s
 * between requests to a host, follows robots.txt, retries only network errors and 5xx, never turns
 * TLS verification off, and refuses captcha and login pages.
 */
export class PoliteHttpClient {
  private readonly logger = new Logger(PoliteHttpClient.name);
  private readonly options: Required<
    Omit<PoliteClientOptions, 'transport' | 'renderTransport' | 'clock'>
  >;
  private readonly transport: HttpTransport;
  private readonly renderTransport: HttpTransport | undefined;
  private readonly clock: Clock;
  private readonly gate: HostGate;
  private readonly robots = new Map<string, { rules: RobotsRules; expiresAt: number }>();

  constructor(options: PoliteClientOptions) {
    const { transport, renderTransport, clock, ...rest } = options;
    this.options = { ...DEFAULTS, ...rest };
    this.transport = transport ?? fetchTransport;
    this.renderTransport = renderTransport;
    this.clock = clock ?? systemClock;
    this.gate = new HostGate(this.clock, this.options.minGapMs);
  }

  /** The name robots.txt groups address: the User-Agent's product, lower case, no spaces. */
  get productToken(): string {
    return `${this.options.botName}-bot`.toLowerCase().replace(/\s+/g, '-');
  }

  get userAgent(): string {
    return `${this.options.botName}-bot/1.0 (+${this.options.botContactUrl})`;
  }

  /**
   * Fetches a page or file. Throws FetchError for every failure, with the kind to record.
   * `render: true` loads the page in the browser transport (a `needsJs` source); robots.txt is
   * always read with the plain transport.
   */
  async get(url: string, { render = false }: { render?: boolean } = {}): Promise<HttpResponse> {
    if (render && !this.renderTransport) {
      throw new FetchError('parse', 'this source needs a browser and none is configured');
    }
    let current = this.parse(url);
    for (let hop = 0; hop <= this.options.maxRedirects; hop++) {
      await this.assertAllowed(current);
      const response = await this.requestWithRetries(current, render);
      if (response.status >= 300 && response.status < 400 && response.location) {
        current = this.followRedirect(current, response.location);
        continue;
      }
      return this.finish(current, response);
    }
    throw new FetchError('network', `more than ${this.options.maxRedirects} redirects`);
  }

  /** The next hop of a redirect. A secure page is never sent on to plain http. */
  private followRedirect(from: URL, location: string): URL {
    const next = this.parse(new URL(location, from).toString());
    if (from.protocol === 'https:' && next.protocol === 'http:') {
      throw new FetchError('network', `refused a redirect from https to http on ${from.host}`);
    }
    return next;
  }

  private parse(url: string): URL {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new FetchError('parse', `not a URL: ${url.slice(0, 200)}`);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new FetchError('parse', `unsupported scheme ${parsed.protocol}`);
    }
    return parsed;
  }

  private finish(url: URL, response: Awaited<ReturnType<HttpTransport>>): HttpResponse {
    const status = response.status;
    const blocked = this.blockedReason(url, response);
    if (blocked) throw new FetchError('blocked', `${blocked}: ${url.host}`, status);
    if (status >= 500) throw new FetchError('http_5xx', `HTTP ${status}`, status);
    if (status >= 400 || status >= 300) throw new FetchError('http_4xx', `HTTP ${status}`, status);
    const contentType = response.contentType;
    return { url: url.toString(), status, contentType, body: response.body };
  }

  /** A captcha or login wall is recognised whatever the status: challenge pages are often 403/503. */
  private blockedReason(url: URL, response: Awaited<ReturnType<HttpTransport>>): string | null {
    return detectBlocked({
      url: url.toString(),
      contentType: response.contentType,
      html: /html/i.test(response.contentType) ? response.body.toString('utf8') : '',
    });
  }

  private async assertAllowed(url: URL): Promise<void> {
    if (url.pathname === '/robots.txt') return;
    const rules = await this.robotsFor(url);
    if (!rules.isAllowed(url.pathname + url.search)) {
      throw new FetchError(
        'blocked',
        `robots.txt does not allow ${url.pathname} on ${url.host}`,
        undefined,
        true,
      );
    }
  }

  private async robotsFor(url: URL): Promise<RobotsRules> {
    const cached = this.robots.get(url.origin);
    if (cached && cached.expiresAt > this.clock.now()) return cached.rules;

    const robotsUrl = new URL('/robots.txt', url.origin);
    let rules: RobotsRules;
    let ttl = this.options.robotsTtlMs;
    try {
      let response = await this.requestWithRetries(robotsUrl);
      for (let hop = 0; response.status >= 300 && response.status < 400; hop++) {
        // RFC 9309: follow up to five redirects; a robots.txt that never resolves is unreadable.
        if (!response.location || hop >= this.options.maxRedirects) {
          throw new FetchError('network', 'robots.txt redirect did not resolve');
        }
        response = await this.requestWithRetries(this.followRedirect(robotsUrl, response.location));
      }
      if (response.status >= 500) throw new FetchError('http_5xx', `HTTP ${response.status}`);
      if (response.status >= 400) {
        // No robots.txt: everything is allowed (RFC 9309).
        rules = ALLOW_ALL;
      } else {
        rules = parseRobots(response.body.toString('utf8'), this.productToken);
      }
    } catch (error) {
      const failure = classify(error);
      if (failure.kind === 'tls') throw failure;
      // An unreadable robots.txt means "do not crawl" until we can read it (RFC 9309).
      this.logger.warn({ message: 'robots.txt unreadable', host: url.host, kind: failure.kind });
      rules = DISALLOW_ALL;
      ttl = ROBOTS_FAILURE_TTL_MS;
    }
    this.robots.set(url.origin, { rules, expiresAt: this.clock.now() + ttl });
    return rules;
  }

  /** One logical request: network errors and 5xx are retried with a growing pause, nothing else. */
  private async requestWithRetries(
    url: URL,
    render = false,
  ): Promise<Awaited<ReturnType<HttpTransport>>> {
    const { retries, retryBaseMs } = this.options;
    for (let attempt = 0; ; attempt++) {
      let failure: FetchError;
      try {
        const response = await this.once(url, render);
        if (response.status < 500 || this.blockedReason(url, response)) return response;
        failure = new FetchError('http_5xx', `HTTP ${response.status}`, response.status);
        if (attempt >= retries) return response;
      } catch (error) {
        failure = classify(error);
        if (failure.kind === 'tls' || attempt >= retries) throw failure;
      }
      this.logger.warn({
        message: 'retrying',
        host: url.host,
        attempt: attempt + 1,
        kind: failure.kind,
      });
      await this.clock.sleep(retryBaseMs * 2 ** attempt);
    }
  }

  private async once(url: URL, render = false): Promise<Awaited<ReturnType<HttpTransport>>> {
    const release = await this.gate.acquire(url.host);
    try {
      const transport = render ? this.renderTransport! : this.transport;
      return await transport({
        url: url.toString(),
        userAgent: this.userAgent,
        connectTimeoutMs: this.options.connectTimeoutMs,
        totalTimeoutMs: this.options.totalTimeoutMs,
        maxBytes: this.options.maxBytes,
      });
    } finally {
      release();
    }
  }
}
