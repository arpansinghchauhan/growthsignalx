import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const jaankar = { data: { slug: 'jaankar-bano', domains: ['jaankarbano.com'] } };
const growth = { data: { slug: 'growthsignalx', domains: ['growthsignalx.com'] } };

function stubApi(failing = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (failing) return Promise.resolve(new Response('x', { status: 500 }));
      return Promise.resolve(Response.json(url.includes('growthsignalx') ? growth : jaankar));
    }),
  );
}

async function load(env: Record<string, string>) {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return (await import('../proxy')).proxy;
}

const call = (proxy: Awaited<ReturnType<typeof load>>, host: string, path: string, extra = {}) =>
  proxy(new NextRequest(`http://${host}${path}`, { headers: { host, ...extra } }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('proxy', () => {
  it('forwards the edition of the host as X-Edition and ignores a browser-supplied one', async () => {
    stubApi();
    const proxy = await load({});
    const response = await call(proxy, 'jaankarbano.com', '/', { 'x-edition': 'growthsignalx' });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-middleware-request-x-edition')).toBe('jaankar-bano');
  });

  it('returns 404 for /admin on the public domains', async () => {
    stubApi();
    const proxy = await load({});
    for (const host of ['jaankarbano.com', 'growthsignalx.com']) {
      expect((await call(proxy, host, '/admin')).status).toBe(404);
    }
  });

  it('serves /admin on ADMIN_HOST without an edition, and refuses other paths there', async () => {
    stubApi();
    const proxy = await load({ ADMIN_HOST: 'ops.example.com' });
    const admin = await call(proxy, 'ops.example.com', '/admin');
    expect(admin.status).toBe(200);
    expect(admin.headers.get('x-middleware-request-x-edition')).toBeNull();
    expect((await call(proxy, 'ops.example.com', '/kanpur')).status).toBe(404);
  });

  it('removes a browser-supplied X-Edition on ADMIN_HOST too', async () => {
    stubApi();
    const proxy = await load({ ADMIN_HOST: 'ops.example.com' });
    const response = await call(proxy, 'ops.example.com', '/admin', {
      'x-edition': 'growthsignalx',
    });
    expect(response.headers.get('x-middleware-request-x-edition')).toBeNull();
  });

  it('refuses disguised /admin paths on a public domain', async () => {
    stubApi();
    const proxy = await load({});
    for (const path of ['/%61dmin', '/Admin', '//admin', '/admin/', '/admin;x']) {
      expect((await call(proxy, 'jaankarbano.com', path)).status).toBe(404);
    }
  });

  it('the matcher covers /admin and encoded variants but not static assets', async () => {
    const { config } = await import('../proxy');
    const re = new RegExp('^' + config.matcher[0] + '$');
    for (const path of ['/admin', '/%61dmin', '/', '/kanpur']) expect(re.test(path)).toBe(true);
    for (const path of ['/fonts/a.woff2', '/_next/static/x.js', '/favicon.ico']) {
      expect(re.test(path)).toBe(false);
    }
  });

  it('with EDITION_LOCK=growthsignalx refuses jaankarbano.com and unknown hosts', async () => {
    stubApi();
    const proxy = await load({ EDITION_LOCK: 'growthsignalx' });
    expect((await call(proxy, 'growthsignalx.com', '/')).status).toBe(200);
    expect((await call(proxy, 'jaankarbano.com', '/')).status).toBe(404);
  });

  it('keeps ADMIN_HOST working under EDITION_LOCK', async () => {
    stubApi();
    const proxy = await load({ EDITION_LOCK: 'growthsignalx', ADMIN_HOST: 'ops.example.com' });
    expect((await call(proxy, 'ops.example.com', '/admin')).status).toBe(200);
  });

  it('EDITION_OVERRIDE forces the edition without calling the API', async () => {
    stubApi();
    const proxy = await load({ EDITION_OVERRIDE: 'growthsignalx' });
    const response = await call(proxy, 'localhost:3000', '/');
    expect(response.headers.get('x-middleware-request-x-edition')).toBe('growthsignalx');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 404 without calling the API for a Host that cannot be a domain', async () => {
    stubApi();
    const proxy = await load({});
    for (const host of ['a b.com', 'evil.com/x', 'a..com']) {
      expect((await call(proxy, 'jaankarbano.com', '/', { host })).status).toBe(404);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('answers 503 when the edition cannot be resolved', async () => {
    stubApi(true);
    const proxy = await load({});
    expect((await call(proxy, 'jaankarbano.com', '/')).status).toBe(503);
  });
});

describe('proxy matcher', () => {
  it('leaves only admin intake of the API outside the proxy, so uploads are not capped', async () => {
    const { config } = await import('../proxy');
    const matches = (path: string) => new RegExp(`^${config.matcher[0]}$`).test(path);
    expect(matches('/api/v1/admin/intake/upload')).toBe(false);
    expect(matches('/api/v1/admin/sources')).toBe(true);
    expect(matches('/')).toBe(true);
  });
});
