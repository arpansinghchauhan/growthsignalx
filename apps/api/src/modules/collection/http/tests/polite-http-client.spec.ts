import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { FetchError } from '../fetch-error';
import { PoliteHttpClient } from '../polite-http-client';
import { FakeClock, FakeTransport, tlsError } from './fakes';

const ROBOTS = 'https://site.gov.in/robots.txt';
const PAGE = 'https://site.gov.in/notices';

describe('PoliteHttpClient', () => {
  let clock: FakeClock;
  let net: FakeTransport;
  let client: PoliteHttpClient;

  const failureOf = async (url: string): Promise<FetchError> => {
    const error = await client.get(url).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(FetchError);
    return error as FetchError;
  };

  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    clock = new FakeClock();
    net = new FakeTransport(clock);
    net.on(ROBOTS, { status: 404 });
    client = new PoliteHttpClient({
      botName: 'ExampleBrand',
      botContactUrl: 'https://example.org/bot',
      transport: net.transport,
      clock,
    });
  });

  it('identifies the bot with the brand and the contact URL', async () => {
    net.on(PAGE, {});
    await client.get(PAGE);
    const agent = net.calls.at(-1)!.userAgent;
    expect(agent).toBe('ExampleBrand-bot/1.0 (+https://example.org/bot)');
    expect(client.userAgent).toBe(agent);
  });

  it('asks the transport for a 10 s connect and a 60 s total timeout', async () => {
    net.on(PAGE, {});
    await client.get(PAGE);
    expect(net.calls.at(-1)).toMatchObject({ connectTimeoutMs: 10_000, totalTimeoutMs: 60_000 });
  });

  it('keeps at least 3 s between two requests to one host (robots.txt counts as a request)', async () => {
    net.on(PAGE, {}).on('https://site.gov.in/other', {});
    await client.get(PAGE);
    await client.get('https://site.gov.in/other');
    const times = net.calls.map((call) => call.at);
    expect(net.urls()).toEqual([ROBOTS, PAGE, 'https://site.gov.in/other']);
    for (let i = 1; i < times.length; i++)
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(3_000);
  });

  describe('robots.txt', () => {
    it('refuses a path it disallows, as blocked, without fetching the page', async () => {
      net.on(ROBOTS, {
        status: 200,
        contentType: 'text/plain',
        body: Buffer.from('User-agent: *\nDisallow: /notices'),
      });
      net.on(PAGE, {});
      const failure = await failureOf(PAGE);
      expect(failure.kind).toBe('blocked');
      expect(net.urls()).toEqual([ROBOTS]);
    });

    it('reads it once and keeps it for 24 hours', async () => {
      net.on(PAGE, {}).on('https://site.gov.in/b', {});
      await client.get(PAGE);
      await client.get('https://site.gov.in/b');
      expect(net.urls().filter((url) => url === ROBOTS)).toHaveLength(1);
      clock.time += 24 * 60 * 60 * 1000 + 1;
      await client.get(PAGE);
      expect(net.urls().filter((url) => url === ROBOTS)).toHaveLength(2);
    });

    it('follows a redirect of robots.txt and obeys the rules it finds', async () => {
      net.on(ROBOTS, { status: 301, location: 'https://www.site.gov.in/robots.txt' });
      net.on('https://www.site.gov.in/robots.txt', {
        contentType: 'text/plain',
        body: Buffer.from('User-agent: *\nDisallow: /'),
      });
      net.on(PAGE, {});
      expect((await failureOf(PAGE)).kind).toBe('blocked');
    });

    it('obeys a group that names the bot by the product in its User-Agent', async () => {
      net.on(ROBOTS, {
        contentType: 'text/plain',
        body: Buffer.from('User-agent: ExampleBrand-bot\nDisallow: /\n\nUser-agent: *\nAllow: /'),
      });
      net.on(PAGE, {});
      expect((await failureOf(PAGE)).kind).toBe('blocked');
    });

    it('treats an unreadable robots.txt (5xx) as "do not crawl"', async () => {
      net.on(ROBOTS, { status: 503 });
      net.on(PAGE, {});
      expect((await failureOf(PAGE)).kind).toBe('blocked');
      expect(net.urls()).not.toContain(PAGE);
    });

    it('reports a TLS error on robots.txt as tls', async () => {
      net.on(ROBOTS, tlsError());
      expect((await failureOf(PAGE)).kind).toBe('tls');
    });
  });

  describe('retries', () => {
    it('retries a network error 3 times with growing pauses, then gives up', async () => {
      net.on(PAGE, new Error('connect ECONNRESET'));
      const failure = await failureOf(PAGE);
      expect(failure.kind).toBe('network');
      expect(net.urls().filter((url) => url === PAGE)).toHaveLength(4);
      // Pauses of 1 s, 2 s, 4 s, but never less than the 3 s gap between two requests to a host.
      const times = net.calls.filter((call) => call.url === PAGE).map((call) => call.at);
      expect(times.slice(1).map((t, i) => t - times[i]!)).toEqual([3_000, 3_000, 4_000]);
    });

    it('retries a 5xx and returns the page when a later try works', async () => {
      net.on(PAGE, { status: 502 }, { status: 200, body: Buffer.from('<p>fine</p>') });
      const response = await client.get(PAGE);
      expect(response.body.toString()).toBe('<p>fine</p>');
      expect(net.urls().filter((url) => url === PAGE)).toHaveLength(2);
    });

    it('records http_5xx when every try fails', async () => {
      net.on(PAGE, { status: 500 });
      const failure = await failureOf(PAGE);
      expect(failure).toMatchObject({ kind: 'http_5xx', httpStatus: 500 });
    });

    it('does not retry a 4xx', async () => {
      net.on(PAGE, { status: 404 });
      expect(await failureOf(PAGE)).toMatchObject({ kind: 'http_4xx', httpStatus: 404 });
      expect(net.urls().filter((url) => url === PAGE)).toHaveLength(1);
    });

    it('reports a timeout as timeout', async () => {
      net.on(PAGE, Object.assign(new Error('timed out'), { name: 'TimeoutError' }));
      expect((await failureOf(PAGE)).kind).toBe('timeout');
    });
  });

  describe('TLS', () => {
    it.each([
      'CERT_HAS_EXPIRED',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'ERR_TLS_CERT_ALTNAME_INVALID',
    ])('records %s as tls and does not try again', async (code) => {
      net.on(PAGE, tlsError(code));
      expect((await failureOf(PAGE)).kind).toBe('tls');
      expect(net.urls().filter((url) => url === PAGE)).toHaveLength(1);
    });

    it.each(['EPROTO', 'ERR_SSL_WRONG_VERSION_NUMBER'])(
      '%s is a handshake fault, not a certificate verdict: it is retried as a network error',
      async (code) => {
        net.on(PAGE, tlsError(code), tlsError(code), tlsError(code), tlsError(code));
        expect((await failureOf(PAGE)).kind).toBe('network');
        expect(net.urls().filter((url) => url === PAGE).length).toBeGreaterThan(1);
      },
    );

    it('has no way to switch verification off: the code never mentions it', () => {
      const root = join(__dirname, '../..');
      const offenders: string[] = [];
      const visit = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const path = join(dir, name);
          if (statSync(path).isDirectory()) visit(path);
          else if (path.endsWith('.ts') && !path.endsWith('.spec.ts')) {
            if (
              /rejectUnauthorized|NODE_TLS_REJECT_UNAUTHORIZED|setGlobalDispatcher/.test(
                readFileSync(path, 'utf8'),
              )
            ) {
              offenders.push(path);
            }
          }
        }
      };
      visit(root);
      expect(offenders.map((p) => p.replace(root, ''))).toEqual([]);
    });
  });

  describe('captcha and login pages', () => {
    it('records a captcha page as blocked', async () => {
      net.on(PAGE, { body: Buffer.from('<img src="/captcha.jpg"><input name="c">') });
      expect((await failureOf(PAGE)).kind).toBe('blocked');
    });

    it('records a redirect to a login page as blocked', async () => {
      net.on(PAGE, { status: 302, location: '/user/login' });
      net.on('https://site.gov.in/user/login', { body: Buffer.from('<p>sign in</p>') });
      expect((await failureOf(PAGE)).kind).toBe('blocked');
    });

    it('recognises a captcha wall served as 403, without retrying', async () => {
      net.on(PAGE, { status: 403, body: Buffer.from('<div class="g-recaptcha"></div>') });
      expect((await failureOf(PAGE)).kind).toBe('blocked');
      expect(net.urls().filter((url) => url === PAGE)).toHaveLength(1);
    });

    it('does not look inside a PDF', async () => {
      net.on(PAGE, {
        contentType: 'application/pdf',
        body: Buffer.from('<input type="password">'),
      });
      expect((await client.get(PAGE)).contentType).toBe('application/pdf');
    });
  });

  describe('redirects', () => {
    it('follows a redirect, checking robots.txt and the gap for the new host too', async () => {
      net.on(PAGE, { status: 301, location: 'https://cdn.example.in/file.pdf' });
      net.on('https://cdn.example.in/robots.txt', { status: 404 });
      net.on('https://cdn.example.in/file.pdf', {
        contentType: 'application/pdf',
        body: Buffer.from('%PDF'),
      });
      const response = await client.get(PAGE);
      expect(response.url).toBe('https://cdn.example.in/file.pdf');
      expect(net.urls()).toContain('https://cdn.example.in/robots.txt');
    });

    it('refuses a redirect from https to http and never requests the plain address', async () => {
      net.on(PAGE, { status: 302, location: 'http://site.gov.in/plain' });
      const failure = await failureOf(PAGE);
      expect(failure.kind).toBe('network');
      expect(failure.message).toMatch(/https to http/);
      expect(net.urls()).not.toContain('http://site.gov.in/plain');
    });

    it('allows a redirect from http to https', async () => {
      net.on('http://site.gov.in/old', { status: 301, location: PAGE });
      net.on('http://site.gov.in/robots.txt', { status: 404 });
      net.on(PAGE, {});
      expect((await client.get('http://site.gov.in/old')).url).toBe(PAGE);
    });

    it('a robots.txt refusal is marked as such and does not stop a run', async () => {
      net.on(ROBOTS, { body: Buffer.from('User-agent: *\nDisallow: /notices') });
      const failure = await failureOf(PAGE);
      expect(failure).toMatchObject({ kind: 'blocked', robotsRefused: true, stopsRun: false });
    });

    it('gives up after 5 redirects', async () => {
      net.on(PAGE, { status: 302, location: PAGE });
      expect((await failureOf(PAGE)).kind).toBe('network');
    });
  });

  it('refuses addresses that are not http(s) URLs', async () => {
    expect((await failureOf('not a url')).kind).toBe('parse');
    expect((await failureOf('ftp://site.gov.in/a')).kind).toBe('parse');
    expect(net.calls).toHaveLength(0);
  });
});
