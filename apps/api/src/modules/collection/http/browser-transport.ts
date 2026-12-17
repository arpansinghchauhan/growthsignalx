import type { Browser } from 'playwright';
import { FetchError } from './fetch-error';
import type { HttpTransport, TransportRequest, TransportResponse } from './transport';

/** Chromium reports a certificate problem as `net::ERR_CERT_*` (or `ERR_SSL_*`) in the message. */
const TLS_MESSAGE = /net::ERR_(CERT_|SSL_|BAD_SSL)/;

/**
 * The browser behind `needsJs` sources (Feature003 §5). One Chromium per worker, started on first
 * use; every request is a fresh context with the bot's User-Agent. It is only a transport: the
 * polite client still applies the per-host gap, robots.txt, retries and captcha/login detection.
 * Certificate checking stays on (Playwright's default).
 *
 * Chromium follows redirects itself, so a redirect to another host is not gated separately; a v1
 * source that needs this has no such redirect (none of the v1 sources needs a browser at all).
 */
export class BrowserTransport {
  private browser: Promise<Browser> | undefined;

  /** Pass it to `PoliteHttpClient` as `renderTransport`. */
  readonly transport: HttpTransport = (request) => this.load(request);

  private launch(): Promise<Browser> {
    this.browser ??= import('playwright')
      .then(({ chromium }) => chromium.launch())
      .catch((error: unknown) => {
        this.browser = undefined;
        throw error;
      });
    return this.browser;
  }

  private async load(request: TransportRequest): Promise<TransportResponse> {
    const browser = await this.launch().catch((error: unknown) => {
      throw new FetchError(
        'network',
        `browser unavailable: ${(error as Error).message}`.slice(0, 200),
      );
    });
    const context = await browser.newContext({ userAgent: request.userAgent });
    try {
      const page = await context.newPage();
      const response = await page.goto(request.url, {
        waitUntil: 'networkidle',
        timeout: request.totalTimeoutMs,
      });
      const html = await page.content();
      const body = Buffer.from(html, 'utf8');
      if (body.length > request.maxBytes) {
        throw new FetchError('network', `response larger than ${request.maxBytes} bytes`);
      }
      return { status: response?.status() ?? 200, contentType: 'text/html; charset=utf-8', body };
    } catch (error) {
      if (error instanceof FetchError) throw error;
      const message = error instanceof Error ? error.message : String(error);
      if (TLS_MESSAGE.test(message)) throw new FetchError('tls', 'TLS verification failed');
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new FetchError('timeout', 'request timed out');
      }
      throw new FetchError('network', message.split('\n')[0]!.slice(0, 200));
    } finally {
      await context.close();
    }
  }

  async close(): Promise<void> {
    const browser = await this.browser?.catch(() => undefined);
    this.browser = undefined;
    await browser?.close();
  }
}
