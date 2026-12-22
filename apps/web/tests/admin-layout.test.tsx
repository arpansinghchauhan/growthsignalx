import { afterEach, describe, expect, it, vi } from 'vitest';

const notFound = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
let host: string | null = 'ops.xfoundry.co.in';

vi.mock('next/headers', () => ({
  headers: async () => new Headers(host === null ? {} : { host }),
}));
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('../components/admin/auth-provider', () => ({
  AuthProvider: ({ children }: { children: unknown }) => children,
}));

afterEach(() => {
  notFound.mockClear();
  vi.unstubAllEnvs();
});

async function render(adminHost?: string) {
  vi.resetModules();
  if (adminHost) vi.stubEnv('ADMIN_HOST', adminHost);
  const { default: Layout } = await import('../app/admin/layout');
  return Layout({ children: 'page' });
}

describe('admin layout host check (defence in depth)', () => {
  it('renders the admin pages on ADMIN_HOST, whatever the case or port', async () => {
    host = 'OPS.xfoundry.co.in:3000';
    await expect(render()).resolves.toBeTruthy();
    expect(notFound).not.toHaveBeenCalled();
  });

  it.each(['jaankarbano.com', 'growthsignalx.com', '', null])(
    'answers not-found for host %j even if the proxy was skipped',
    async (other) => {
      host = other;
      await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
      expect(notFound).toHaveBeenCalledTimes(1);
    },
  );

  it('follows a configured ADMIN_HOST', async () => {
    host = '127.0.0.1:3100';
    await expect(render('127.0.0.1')).resolves.toBeTruthy();
  });
});
