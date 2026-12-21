import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/admin/auth-provider';
import { SourcesTable } from '../components/admin/sources-table';
import hi from '../i18n/hi.json';

const t = hi.admin.sources;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

const account = (role: 'admin' | 'editor' | 'viewer') => ({
  id: 'u1',
  email: 'a@example.org',
  name: 'Name',
  role,
  totpEnabled: false,
  isActive: true,
  mustChangePassword: false,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00Z',
});

const source = (key: string, overrides: Record<string, unknown> = {}) => ({
  key,
  name: `Name of ${key}`,
  cityId: null,
  tier: 'A',
  priority: 'daily',
  method: 'html_list',
  status: 'active',
  consecutiveFailures: 0,
  lastSuccessAt: '2026-12-17T03:30:00Z',
  lastNewItemAt: null,
  notes: null,
  ...overrides,
});

let items: ReturnType<typeof source>[];
let total: number;
let calls: { path: string; method: string; body?: string }[];
let respond: (path: string, method: string) => Response | undefined;

beforeEach(() => {
  calls = [];
  respond = () => undefined;
  items = [source('kmc_tenders'), source('pib_rss', { status: 'paused' })];
  total = items.length;
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      if (path.endsWith('/auth/refresh')) {
        return Promise.resolve(
          json(200, {
            success: true,
            data: { accessToken: 't', expiresIn: 900, user: account(role) },
          }),
        );
      }
      calls.push({ path, method, body: init.body as string | undefined });
      const custom = respond(path, method);
      if (custom) return Promise.resolve(custom);
      if (method === 'GET') {
        return Promise.resolve(
          json(200, { success: true, data: { items, total, page: 1, limit: 20 } }),
        );
      }
      return Promise.resolve(json(200, { success: true, data: { key: 'x', queued: true } }));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

let role: 'admin' | 'editor' | 'viewer' = 'admin';

async function mount(as: typeof role) {
  role = as;
  render(
    <AuthProvider>
      <SourcesTable />
    </AuthProvider>,
  );
  await screen.findByRole('table', { name: t.table });
}
const rowOf = (key: string) => screen.getByRole('row', { name: new RegExp(key) });

describe('/admin/sources', () => {
  it('lists the sources with key, name, tier, priority and a status badge', async () => {
    await mount('admin');
    expect(screen.getByRole('heading', { name: t.title })).toBeTruthy();
    const row = within(rowOf('kmc_tenders'));
    expect(row.getByText('Name of kmc_tenders')).toBeTruthy();
    expect(row.getByText(t.statuses.active)).toBeTruthy();
    expect(within(rowOf('pib_rss')).getByText(t.statuses.paused)).toBeTruthy();
    expect(calls[0]!.path).toContain('/api/v1/admin/sources?page=1');
  });

  it('shows an empty state', async () => {
    items = [];
    total = 0;
    render(
      <AuthProvider>
        <SourcesTable />
      </AuthProvider>,
    );
    expect(await screen.findByText(t.empty)).toBeTruthy();
  });

  it('shows an error when the list cannot be loaded', async () => {
    respond = (path, method) =>
      method === 'GET' ? json(500, { success: false, error: { code: 'UNKNOWN' } }) : undefined;
    role = 'admin';
    render(
      <AuthProvider>
        <SourcesTable />
      </AuthProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toBe(t.loadFailed);
  });

  it('Run now posts to the run endpoint and says it was queued', async () => {
    await mount('editor');
    fireEvent.click(within(rowOf('kmc_tenders')).getByRole('button', { name: t.runNow }));
    expect((await screen.findByRole('status')).textContent).toBe(t.queued);
    expect(
      calls.some((c) => c.method === 'POST' && c.path.endsWith('/admin/sources/kmc_tenders/run')),
    ).toBe(true);
  });

  it('says so when a run for this hour is already queued', async () => {
    respond = (_p, method) =>
      method === 'POST'
        ? json(200, { success: true, data: { key: 'kmc_tenders', queued: false } })
        : undefined;
    await mount('admin');
    fireEvent.click(within(rowOf('kmc_tenders')).getByRole('button', { name: t.runNow }));
    expect((await screen.findByRole('status')).textContent).toBe(t.alreadyQueued);
  });

  it('Pause and Resume patch the status and reload the list', async () => {
    await mount('admin');
    fireEvent.click(within(rowOf('kmc_tenders')).getByRole('button', { name: t.pause }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(t.updated));
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toMatch(/\/admin\/sources\/kmc_tenders$/);
    expect(JSON.parse(patch.body!)).toEqual({ status: 'paused' });
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(2);

    fireEvent.click(within(rowOf('pib_rss')).getByRole('button', { name: t.resume }));
    await waitFor(() =>
      expect(JSON.parse(calls.filter((c) => c.method === 'PATCH')[1]!.body!)).toEqual({
        status: 'active',
      }),
    );
  });

  it('shows the API error in words when an action is refused', async () => {
    respond = (_p, method) =>
      method === 'POST'
        ? json(409, { success: false, error: { code: 'SOURCE_UNAVAILABLE_TLS' } })
        : undefined;
    await mount('editor');
    fireEvent.click(within(rowOf('kmc_tenders')).getByRole('button', { name: t.runNow }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      hi.admin.errors.SOURCE_UNAVAILABLE_TLS,
    );
  });

  it('gives an editor Run now but no Pause, and a viewer neither', async () => {
    await mount('editor');
    expect(screen.getAllByRole('button', { name: t.runNow }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: t.pause })).toBeNull();
    cleanup();
    await mount('viewer');
    expect(screen.queryByRole('button', { name: t.runNow })).toBeNull();
    expect(screen.queryByRole('button', { name: t.pause })).toBeNull();
  });

  it('disables Run now for a source that is checked by hand', async () => {
    items = [source('manual_one', { method: 'manual' })];
    await mount('admin');
    expect(
      (within(rowOf('manual_one')).getByRole('button', { name: t.runNow }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('pages through long lists', async () => {
    total = 45;
    await mount('admin');
    fireEvent.click(screen.getByRole('button', { name: t.next }));
    await waitFor(() => expect(calls.at(-1)!.path).toContain('page=2'));
  });
});

describe('/admin/sources unavailable source', () => {
  it('offers Resume, not Pause, for an unavailable source', async () => {
    items = [source('kda_home', { status: 'unavailable' })];
    await mount('admin');
    const row = within(rowOf('kda_home'));
    expect(row.getByRole('button', { name: t.resume })).toBeTruthy();
    expect(row.queryByRole('button', { name: t.pause })).toBeNull();
  });
});
