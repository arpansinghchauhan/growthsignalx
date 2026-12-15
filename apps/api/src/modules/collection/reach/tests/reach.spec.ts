import { join } from 'node:path';
import { findRepoRoot } from '../../../../core/config/env';
import { FakeClock, FakeTransport, tlsError } from '../../http/tests/fakes';
import { ReachabilityProbe, adapterSources } from '../reach';
import { renderReachability } from '../report';
import { loadSourceConfigs, SourceValues } from '../../services/source-config';

function setup() {
  const clock = new FakeClock();
  const fake = new FakeTransport(clock);
  const probe = new ReachabilityProbe({
    botName: 'Acme',
    botContactUrl: 'https://acme.test/bot',
    transport: fake.transport,
    clock,
  });
  return { clock, fake, probe };
}

const ROBOTS = 'https://a.test/robots.txt';

describe('ReachabilityProbe', () => {
  it('records status, TLS, time and robots for a reachable page', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 404 }).on('https://a.test/list', { status: 200 });
    const row = await probe.probe('k', 'https://a.test/list');
    expect(row).toMatchObject({
      key: 'k',
      status: 200,
      tlsOk: true,
      blocked: null,
      robots: 'allowed',
      error: null,
    });
    expect(row.responseMs).toBe(0);
  });

  it('sends the bot User-Agent with brand and contact URL', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 404 }).on('https://a.test/', {});
    await probe.probe('k', 'https://a.test/');
    expect(fake.calls.every((c) => c.userAgent === 'Acme-bot/1.0 (+https://acme.test/bot)')).toBe(
      true,
    );
  });

  it('does not fetch a page robots.txt disallows', async () => {
    const { fake, probe } = setup();
    fake
      .on(ROBOTS, { body: Buffer.from('User-agent: *\nDisallow: /private') })
      .on('https://a.test/private/x', {});
    const row = await probe.probe('k', 'https://a.test/private/x');
    expect(row.robots).toBe('disallowed');
    expect(row.status).toBeNull();
    expect(fake.urls()).toEqual([ROBOTS]);
  });

  it('treats an unreadable robots.txt as do-not-crawl', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 503 }).on('https://a.test/', {});
    const row = await probe.probe('k', 'https://a.test/');
    expect(row.robots).toBe('unreadable');
    expect(fake.urls()).toEqual([ROBOTS]);
  });

  it('records a TLS error and does not retry', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, tlsError()).on('https://a.test/', tlsError());
    const row = await probe.probe('k', 'https://a.test/');
    expect(row.tlsOk).toBe(false);
    expect(row.status).toBeNull();
    expect(fake.calls.length).toBe(2);
  });

  it('flags a captcha page and a login page', async () => {
    const { fake, probe } = setup();
    fake
      .on(ROBOTS, { status: 404 })
      .on('https://a.test/c', { body: Buffer.from('<img src="captcha.png">') })
      .on('https://a.test/l', { body: Buffer.from('<input type="password">') });
    expect((await probe.probe('c', 'https://a.test/c')).blocked).toBe('page shows a captcha');
    expect((await probe.probe('l', 'https://a.test/l')).blocked).toBe('page asks for a password');
  });

  it('follows a redirect and records the final status', async () => {
    const { fake, probe } = setup();
    fake
      .on(ROBOTS, { status: 404 })
      .on('https://a.test/old', { status: 301, location: '/new' })
      .on('https://a.test/new', { status: 200 });
    const row = await probe.probe('k', 'https://a.test/old');
    expect(row.status).toBe(200);
  });

  it('reports an HTTP error status', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 404 }).on('https://a.test/x', { status: 401 });
    const row = await probe.probe('k', 'https://a.test/x');
    expect(row).toMatchObject({ status: 401, error: 'HTTP 401' });
  });

  it('waits at least 3 s between requests to a host', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 404 }).on('https://a.test/1', {}).on('https://a.test/2', {});
    await probe.probe('a', 'https://a.test/1');
    await probe.probe('b', 'https://a.test/2');
    const times = fake.calls.map((c) => c.at);
    for (let i = 1; i < times.length; i++)
      expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(3000);
  });

  it('reads robots.txt once per host', async () => {
    const { fake, probe } = setup();
    fake.on(ROBOTS, { status: 404 }).on('https://a.test/1', {}).on('https://a.test/2', {});
    await probe.probe('a', 'https://a.test/1');
    await probe.probe('b', 'https://a.test/2');
    expect(fake.urls().filter((u) => u === ROBOTS)).toHaveLength(1);
  });

  it('rejects a value that is not a URL without a request', async () => {
    const { fake, probe } = setup();
    expect((await probe.probe('k', 'nope')).error).toBe('not a URL');
    expect(fake.calls).toHaveLength(0);
  });
});

describe('pnpm reach over the real source config', () => {
  const sources = loadSourceConfigs(join(findRepoRoot(), 'config'));

  it('writes one row per adapter source, extra URLs included, and lists the manual ones', async () => {
    // Every host answers 200 and has no robots.txt.
    const rows = await new ReachabilityProbe({
      botName: 'Acme',
      botContactUrl: 'https://acme.test/bot',
      clock: new FakeClock(),
      transport: async (request) =>
        request.url.endsWith('/robots.txt')
          ? { status: 404, contentType: 'text/plain', body: Buffer.alloc(0) }
          : { status: 200, contentType: 'text/html', body: Buffer.from('<html></html>') },
    }).probeAll(sources);
    const adapterKeys = adapterSources(sources).map((s) => s.key);
    expect(adapterKeys.length).toBeGreaterThanOrEqual(14);
    expect(new Set(rows.map((r) => r.key))).toEqual(new Set(adapterKeys));

    const text = renderReachability({
      date: '2026-12-16',
      userAgent: 'Acme-bot/1.0 (+https://acme.test/bot)',
      rows,
      sources,
    });
    for (const key of adapterKeys) expect(text).toContain(`| ${key} |`);
    expect(text).toContain('Checked by hand');
    expect(text).toContain('| up_etender |');
  });

  it('does not probe manual or offline sources', () => {
    const manual = sources.filter(
      (s: SourceValues) => s.method === 'manual' || s.method === 'offline',
    );
    expect(manual.length).toBeGreaterThan(0);
    const keys = new Set(adapterSources(sources).map((s) => s.key));
    for (const s of manual) expect(keys.has(s.key)).toBe(false);
  });
});

describe('renderReachability', () => {
  const base = { date: '2026-12-16', userAgent: 'ua', sources: [] as SourceValues[] };
  const row = {
    key: 'k',
    url: 'https://a.test/?a=1|2',
    status: 200,
    tlsOk: true,
    responseMs: 12,
    blocked: null,
    robots: 'allowed' as const,
    error: null,
  };

  it('gives each outcome its own result and escapes table pipes', () => {
    const text = renderReachability({
      ...base,
      rows: [
        row,
        { ...row, key: 't', status: null, tlsOk: false },
        { ...row, key: 'b', blocked: 'page shows a captcha' },
        { ...row, key: 'r', robots: 'disallowed' },
        { ...row, key: 'f', status: 500 },
      ],
    });
    expect(text).toContain('| k | https://a.test/?a=1\\|2 | Reachable |');
    expect(text).toContain('| t |');
    expect(text).toContain('Unavailable (TLS)');
    expect(text).toContain('Blocked');
    expect(text).toContain('Not allowed');
    expect(text).toContain('Failing');
    expect(text).toContain('1 of 5 URLs reachable.');
  });
});
