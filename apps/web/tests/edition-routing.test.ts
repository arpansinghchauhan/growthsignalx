import { describe, expect, it, vi } from 'vitest';
import { EditionResolver } from '../lib/edition-resolver';
import {
  allowedByLock,
  canonicalPath,
  classifyRequest,
  isAdminHost,
  isValidHostname,
  normaliseHost,
} from '../lib/edition-routing';
import { readWebConfig } from '../lib/config';

const ADMIN = 'ops.xfoundry.co.in';

describe('classifyRequest (ADMIN_HOST)', () => {
  it('serves /admin on ADMIN_HOST', () => {
    expect(classifyRequest(ADMIN, '/admin', ADMIN)).toBe('admin');
    expect(classifyRequest(ADMIN, '/admin/review', ADMIN)).toBe('admin');
    expect(classifyRequest(ADMIN, '/api/v1/health', ADMIN)).toBe('admin');
  });

  it('refuses everything else on ADMIN_HOST', () => {
    expect(classifyRequest(ADMIN, '/', ADMIN)).toBe('refused');
    expect(classifyRequest(ADMIN, '/kanpur', ADMIN)).toBe('refused');
    expect(classifyRequest(ADMIN, '/administrator', ADMIN)).toBe('refused');
  });

  it('returns 404 for /admin on both public domains', () => {
    for (const host of ['jaankarbano.com', 'growthsignalx.com', 'www.jaankarbano.in']) {
      expect(classifyRequest(host, '/admin', ADMIN)).toBe('refused');
      expect(classifyRequest(host, '/admin/login', ADMIN)).toBe('refused');
      expect(classifyRequest(host, '/', ADMIN)).toBe('public');
    }
  });

  it('matches hosts regardless of case, port and trailing dot', () => {
    expect(classifyRequest('OPS.xfoundry.co.in:443', '/admin', ADMIN)).toBe('admin');
    expect(classifyRequest('JaankarBano.com.', '/admin', ADMIN)).toBe('refused');
    expect(normaliseHost('JaankarBano.com.:3000')).toBe('jaankarbano.com');
  });
});

describe('/admin cannot be reached by a disguised path on a public domain', () => {
  it.each([
    '/Admin',
    '/ADMIN/login',
    '//admin',
    '/./admin',
    '/x/../admin',
    '/%61dmin',
    '/%41dmin/x',
    '/admin%2Fusers',
    '/\\admin',
    '/admin/',
    '/%2561dmin',
    '/admin;x=1',
    '/admin%00',
  ])('refuses %s', (path) => {
    expect(classifyRequest('jaankarbano.com', path, ADMIN)).toBe('refused');
  });

  it.each(['/administrator', '/kanpur/admin', '/%E0%A4%85'])('keeps %s public', (path) => {
    expect(classifyRequest('jaankarbano.com', path, ADMIN)).toBe('public');
  });

  it('canonicalises paths and survives a bad escape', () => {
    expect(canonicalPath('//a/./b/../c/')).toBe('/a/c');
    expect(canonicalPath('/%E0%A4')).toBe('/%e0%a4');
  });

  it('serves the same disguised /admin on ADMIN_HOST', () => {
    expect(classifyRequest(ADMIN, '/%61dmin', ADMIN)).toBe('admin');
  });
});

describe('allowedByLock (EDITION_LOCK)', () => {
  const growth = { slug: 'growthsignalx', domains: ['growthsignalx.com'] };
  const jaankar = { slug: 'jaankar-bano', domains: ['jaankarbano.com'] };

  it('allows everything without a lock', () => {
    expect(allowedByLock(undefined, jaankar, 'jaankarbano.com', false)).toBe(true);
  });

  it('serves the locked edition on its own domain', () => {
    expect(allowedByLock('growthsignalx', growth, 'GrowthSignalX.com:443', false)).toBe(true);
  });

  it('refuses the other edition', () => {
    expect(allowedByLock('growthsignalx', jaankar, 'jaankarbano.com', false)).toBe(false);
  });

  it('refuses an unknown host even when the default edition is the locked one', () => {
    expect(allowedByLock('growthsignalx', growth, 'evil.example', false)).toBe(false);
  });

  it('lets a development override stand in for the host', () => {
    expect(
      allowedByLock('growthsignalx', { slug: 'growthsignalx', domains: [] }, 'localhost', true),
    ).toBe(true);
  });
});

describe('isValidHostname and isAdminHost', () => {
  it.each(['jaankarbano.com', 'ops.xfoundry.co.in', 'localhost', '127.0.0.1', 'a-b.c1.in'])(
    'accepts %s',
    (host) => expect(isValidHostname(host)).toBe(true),
  );

  it.each([
    '',
    'a b.com',
    'evil.com/../x',
    'a.com?x=1',
    'a..com',
    '-a.com',
    'a-.com',
    'under_score.com',
    'ünï.com',
    `${'a'.repeat(64)}.com`,
    `${'a.'.repeat(130)}com`,
  ])('refuses %j', (host) => expect(isValidHostname(host)).toBe(false));

  it('compares the admin host without case, port or trailing dot', () => {
    expect(isAdminHost('OPS.xfoundry.co.in.:3000', ADMIN)).toBe(true);
    expect(isAdminHost('jaankarbano.com', ADMIN)).toBe(false);
  });
});

describe('EditionResolver', () => {
  const body = { data: { slug: 'jaankar-bano', domains: ['jaankarbano.com'] } };
  const ok = () => Promise.resolve(Response.json(body));

  it('asks the API once per host and caches the answer', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(ok);
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    const first = await resolver.resolve('JaankarBano.com:3000');
    await resolver.resolve('jaankarbano.com');
    expect(first.slug).toBe('jaankar-bano');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(
      'http://api/api/v1/public/editions/resolve?host=jaankarbano.com',
    );
  });

  it('shares one lookup between concurrent requests for the same host', async () => {
    let release: (response: Response) => void = () => {};
    const fetcher = vi.fn<(url: string) => Promise<Response>>(
      () => new Promise((resolve) => (release = resolve)),
    );
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    const calls = [resolver.resolve('jaankarbano.com'), resolver.resolve('JaankarBano.com:80')];
    release(Response.json(body));
    const [first, second] = await Promise.all(calls);
    expect(first).toBe(second);
    expect(fetcher).toHaveBeenCalledTimes(1);
    // A different host is its own lookup, and a failure is not remembered by the shared one.
    fetcher.mockResolvedValueOnce(new Response('x', { status: 500 }));
    await expect(resolver.resolve('growthsignalx.com')).rejects.toThrow('status 500');
    fetcher.mockImplementation(ok);
    await expect(resolver.resolve('growthsignalx.com')).resolves.toBeTruthy();
  });

  it('refuses a host that is not a DNS name without asking the API', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(ok);
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    await expect(resolver.resolve('evil.com/x?y=1')).rejects.toThrow('valid host');
    await expect(resolver.resolve('')).rejects.toThrow('valid host');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('asks again after the cache expires', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(ok);
    let now = 0;
    const resolver = new EditionResolver('http://api', fetcher, () => now);
    await resolver.resolve('jaankarbano.com');
    now = 61_000;
    await resolver.resolve('jaankarbano.com');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('throws, and does not cache, when the API fails', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response('x', { status: 500 }))
      .mockImplementation(ok);
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    await expect(resolver.resolve('jaankarbano.com')).rejects.toThrow('status 500');
    await expect(resolver.resolve('jaankarbano.com')).resolves.toMatchObject({
      slug: 'jaankar-bano',
    });
  });

  it('normalises the domains it gets and bounds its cache', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(() =>
      Promise.resolve(Response.json({ data: { slug: 's', domains: ['JaankarBano.com.'] } })),
    );
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    expect((await resolver.resolve('a.com')).domains).toEqual(['jaankarbano.com']);
    for (let i = 0; i < 600; i++) await resolver.resolve(`h${i}.com`);
    expect(fetcher.mock.calls.length).toBe(601);
    await resolver.resolve('h599.com');
    expect(fetcher.mock.calls.length).toBe(601);
  });

  it('throws on an unexpected body', async () => {
    const fetcher = vi.fn<(url: string) => Promise<Response>>(() =>
      Promise.resolve(Response.json({ data: {} })),
    );
    const resolver = new EditionResolver('http://api', fetcher, () => 0);
    await expect(resolver.resolve('x.com')).rejects.toThrow('unexpected body');
  });
});

describe('readWebConfig', () => {
  it('uses the defaults', () => {
    expect(readWebConfig({})).toEqual({
      adminHost: 'ops.xfoundry.co.in',
      editionLock: undefined,
      editionOverride: undefined,
      apiBaseUrl: 'http://localhost:3001',
    });
  });

  it('reads the settings and trims them', () => {
    const config = readWebConfig({
      ADMIN_HOST: ' Ops.Example.com ',
      EDITION_LOCK: 'growthsignalx',
      EDITION_OVERRIDE: 'jaankar-bano',
      API_BASE_URL: 'http://api:3001/',
    });
    expect(config).toEqual({
      adminHost: 'ops.example.com',
      editionLock: 'growthsignalx',
      editionOverride: 'jaankar-bano',
      apiBaseUrl: 'http://api:3001',
    });
  });

  it('ignores EDITION_OVERRIDE in production', () => {
    expect(
      readWebConfig({ NODE_ENV: 'production', EDITION_OVERRIDE: 'jaankar-bano' }).editionOverride,
    ).toBeUndefined();
  });
});
