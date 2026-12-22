import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from '../components/admin/admin-shell';
import { AuthProvider } from '../components/admin/auth-provider';
import { HealthDashboard } from '../components/admin/health-dashboard';
import hi from '../i18n/hi.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/admin/health',
}));

const t = hi.admin.health;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { success: true, data });

let role: 'editor' | 'viewer';
let status: 'open' | 'acknowledged';
let calls: string[];
let fail: boolean;

const alert = () => ({
  id: 'a1',
  kind: 'source_tls',
  severity: 'critical',
  status,
  sourceKey: 'kmc_tenders',
  message: 'TLS message',
  firstSeenAt: '2026-12-22T05:00:00Z',
  lastSeenAt: '2026-12-22T05:00:00Z',
  occurrences: 3,
});

const summary = () => ({
  alerts: { open: 1, acknowledged: 0, resolved: 4, critical: 1, warning: 2 },
  sources: [
    {
      key: 'kmc_tenders',
      name: 'KMC tenders',
      status: 'unavailable',
      lastSuccessAt: null,
      lastNewItemAt: null,
      failures: 3,
    },
  ],
  queueDepth: 7,
  review: { fastOverdue: 1, oldOverdue: 0, fastWaitMinutes: 185 },
  cities: [{ id: 'c1', nameHi: 'कानपुर', nameEn: 'Kanpur' }],
});

beforeEach(() => {
  role = 'editor';
  status = 'open';
  fail = false;
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit = {}) => {
      if (path.endsWith('/auth/refresh')) {
        const user = { id: 'u1', name: 'Name', role, mustChangePassword: false };
        return Promise.resolve(ok({ accessToken: 't', expiresIn: 900, user }));
      }
      calls.push(`${init.method ?? 'GET'} ${path.replace('/api/v1/admin/health', '')}`);
      if (fail) return Promise.resolve(json(500, { success: false }));
      if (path.includes('/summary')) return Promise.resolve(ok(summary()));
      if (path.includes('/ack')) {
        status = 'acknowledged';
        return Promise.resolve(ok(alert()));
      }
      const items = path.includes(`status=${status}`) ? [alert()] : [];
      return Promise.resolve(ok({ items, total: items.length, page: 1, limit: 100 }));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () =>
  render(
    <AuthProvider>
      <AdminShell>
        <HealthDashboard />
      </AdminShell>
    </AuthProvider>,
  );

describe('health dashboard (Feature007 §8)', () => {
  it('shows the tiles, the sources, the alerts and the red dot', async () => {
    mount();
    await screen.findByText('TLS message');
    const tile = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(tile(t.criticalOpen)).toContain('1');
    expect(tile(t.warningOpen)).toContain('2');
    expect(tile(t.queueDepth)).toContain('7');
    expect(tile(t.fastWait)).toContain('185');
    const table = screen.getByRole('table', { name: t.sourcesTable });
    expect(within(table).getByText('KMC tenders')).toBeTruthy();
    expect(await screen.findByText(t.criticalOpenNav)).toBeTruthy();
  });

  it('acknowledges an alert', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: t.acknowledge }));
    await screen.findByText(t.acknowledged);
    expect(calls).toContain('POST /alerts/a1/ack');
    expect(screen.queryByRole('button', { name: t.acknowledge })).toBeNull();
  });

  it('gives a viewer no acknowledge button', async () => {
    role = 'viewer';
    mount();
    await screen.findByText('TLS message');
    expect(screen.queryByRole('button', { name: t.acknowledge })).toBeNull();
  });

  it('asks for one city when it is chosen', async () => {
    mount();
    fireEvent.change(await screen.findByRole('combobox', { name: t.city }), {
      target: { value: 'c1' },
    });
    await waitFor(() => expect(calls).toContain('GET /summary?city=c1'));
    expect(calls).toContain('GET /alerts?status=open&limit=100&city=c1');
  });

  it('says so when the data cannot be loaded', async () => {
    fail = true;
    mount();
    expect((await screen.findByRole('alert')).textContent).toBe(t.loadFailed);
  });
});
