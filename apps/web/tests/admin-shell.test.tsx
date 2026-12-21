import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminShell } from '../components/admin/admin-shell';
import { AuthProvider } from '../components/admin/auth-provider';
import hi from '../i18n/hi.json';

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/admin',
}));

const me = (mustChangePassword: boolean) => ({
  id: 'u1',
  email: 'a@example.org',
  name: 'Admin Name',
  role: 'admin',
  totpEnabled: false,
  isActive: true,
  mustChangePassword,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00Z',
});
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

let refresh: () => Response;
const logout = vi.fn(() => json(200, { success: true, data: null }));

beforeEach(() => {
  replace.mockReset();
  logout.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) => Promise.resolve(path.endsWith('/refresh') ? refresh() : logout())),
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
        <p>inside</p>
      </AdminShell>
    </AuthProvider>,
  );

describe('admin shell', () => {
  it('sends a visitor without a session to the login page', async () => {
    refresh = () => json(401, { success: false, error: { code: 'UNAUTHENTICATED' } });
    mount();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/login'));
    expect(screen.queryByText('inside')).toBeNull();
  });

  it('keeps the user on the page with a retry prompt when the API cannot be reached', async () => {
    refresh = () => {
      throw new TypeError('Failed to fetch');
    };
    mount();
    await screen.findByText(hi.admin.shell.unreachable);
    expect(screen.getByRole('button', { name: hi.admin.shell.retry })).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });

  it('sends an account that must change its password back to the login page', async () => {
    refresh = () =>
      json(200, { success: true, data: { accessToken: 't', expiresIn: 900, user: me(true) } });
    mount();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/login'));
    expect(screen.queryByText('inside')).toBeNull();
  });

  it('shows the nav placeholder and signs out', async () => {
    refresh = () =>
      json(200, { success: true, data: { accessToken: 't', expiresIn: 900, user: me(false) } });
    mount();
    await screen.findByText('inside');
    for (const key of ['queue', 'intake', 'checklist', 'sources', 'health', 'users'] as const) {
      expect(screen.getByText(hi.admin.nav[key])).toBeTruthy();
    }
    fireEvent.click(screen.getByRole('button', { name: hi.admin.shell.signOut }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin/login'));
    expect(logout).toHaveBeenCalled();
  });
});
