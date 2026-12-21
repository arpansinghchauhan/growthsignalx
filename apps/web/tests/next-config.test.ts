import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadRewrites(env: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const config = (await import('../next.config')).default;
  return (await config.rewrites?.()) as {
    source: string;
    has: { type: string; value: string }[];
    destination: string;
  }[];
}

afterEach(() => vi.unstubAllEnvs());

describe('next.config /api rewrite', () => {
  it('proxies /api to the API for the admin host only, without its port', async () => {
    const rules = await loadRewrites({
      ADMIN_HOST: '127.0.0.1:3100',
      API_BASE_URL: 'http://api.test:3001/',
    });
    expect(rules).toEqual([
      {
        source: '/api/:path*',
        has: [{ type: 'host', value: '127\\.0\\.0\\.1' }],
        destination: 'http://api.test:3001/api/:path*',
      },
    ]);
  });

  it('escapes dots in the host so another host cannot match', async () => {
    const [rule] = await loadRewrites({ ADMIN_HOST: 'ops.example.org' });
    const host = new RegExp(`^${rule!.has[0]!.value}$`);
    expect(host.test('ops.example.org')).toBe(true);
    expect(host.test('opsXexample.org')).toBe(false);
  });

  it('never rewrites without a host condition', async () => {
    const rules = await loadRewrites({ ADMIN_HOST: 'ops.example.org' });
    expect(rules.every((rule) => rule.has.length === 1)).toBe(true);
  });
});
