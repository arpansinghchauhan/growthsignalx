import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/admin/auth-provider';
import { LoginForm } from '../components/admin/login-form';
import hi from '../i18n/hi.json';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

const user = (mustChangePassword: boolean) => ({
  id: 'u1',
  email: 'a@example.org',
  name: 'Admin',
  role: 'admin',
  totpEnabled: false,
  isActive: true,
  mustChangePassword,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00Z',
});
const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), { status: 200 });
const fail = (status: number, code: string) =>
  new Response(JSON.stringify({ success: false, error: { code } }), { status });

let calls: { path: string; body: unknown }[];
let routes: Record<string, () => Response>;

beforeEach(() => {
  replace.mockReset();
  calls = [];
  routes = { '/api/v1/auth/refresh': () => fail(401, 'UNAUTHENTICATED') };
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      return Promise.resolve(routes[path]?.() ?? fail(404, 'NOT_FOUND'));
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
      <LoginForm />
    </AuthProvider>,
  );
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('admin login form', () => {
  it('signs in and goes to the admin home', async () => {
    routes['/api/v1/auth/login'] = () =>
      ok({ accessToken: 't', expiresIn: 900, user: user(false) });
    mount();
    await screen.findByLabelText(hi.admin.login.email);
    fill(hi.admin.login.email, 'a@example.org');
    fill(hi.admin.login.password, 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin'));
    expect(calls.find((c) => c.path.endsWith('/login'))?.body).toEqual({
      email: 'a@example.org',
      password: 'correct horse battery',
    });
  });

  it('shows the Hindi message for a wrong password', async () => {
    routes['/api/v1/auth/login'] = () => fail(401, 'AUTH_INVALID_CREDENTIALS');
    mount();
    await screen.findByLabelText(hi.admin.login.email);
    fill(hi.admin.login.email, 'a@example.org');
    fill(hi.admin.login.password, 'wrong wrong wrong');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(hi.admin.errors.AUTH_INVALID_CREDENTIALS);
    expect(replace).not.toHaveBeenCalled();
  });

  it('asks for the TOTP code when the API requires it, then sends it', async () => {
    let attempt = 0;
    routes['/api/v1/auth/login'] = () =>
      attempt++ === 0
        ? fail(401, 'AUTH_TOTP_REQUIRED')
        : ok({ accessToken: 't', expiresIn: 900, user: user(false) });
    mount();
    await screen.findByLabelText(hi.admin.login.email);
    fill(hi.admin.login.email, 'a@example.org');
    fill(hi.admin.login.password, 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    fill(
      await screen.findByLabelText(hi.admin.login.totp).then(() => hi.admin.login.totp),
      '123456',
    );
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin'));
    const logins = calls.filter((c) => c.path.endsWith('/login'));
    expect(logins[1]?.body).toMatchObject({ totpCode: '123456' });
  });

  it('forces a password change before entering when the account must change it', async () => {
    routes['/api/v1/auth/login'] = () => ok({ accessToken: 't', expiresIn: 900, user: user(true) });
    routes['/api/v1/auth/password'] = () => {
      // After the change the API issues clean tokens on refresh; the first refresh (page load) was a 401.
      routes['/api/v1/auth/refresh'] = () =>
        ok({ accessToken: 'clean', expiresIn: 900, user: user(false) });
      return ok(null);
    };
    routes['/api/v1/auth/me'] = () => ok(user(false));
    mount();
    await screen.findByLabelText(hi.admin.login.email);
    fill(hi.admin.login.email, 'a@example.org');
    fill(hi.admin.login.password, 'bootstrap-password-1');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    await screen.findByLabelText(hi.admin.change.current);
    expect(replace).not.toHaveBeenCalled();

    fill(hi.admin.change.current, 'bootstrap-password-1');
    fill(hi.admin.change.new, 'short');
    fill(hi.admin.change.confirm, 'short');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.change.submit }));
    expect((await screen.findByRole('alert')).textContent).toBe(hi.admin.change.tooShort);

    fill(hi.admin.change.new, 'a-much-longer-password');
    fill(hi.admin.change.confirm, 'different-long-password');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.change.submit }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(hi.admin.change.mismatch),
    );

    fill(hi.admin.change.confirm, 'a-much-longer-password');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.change.submit }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/admin'));
    expect(calls.filter((c) => c.path.endsWith('/refresh'))).toHaveLength(2);
    expect(calls.find((c) => c.path.endsWith('/password'))?.body).toEqual({
      currentPassword: 'bootstrap-password-1',
      newPassword: 'a-much-longer-password',
    });
  });

  it('keeps the access token out of browser storage', async () => {
    routes['/api/v1/auth/login'] = () =>
      ok({ accessToken: 'secret-token', expiresIn: 900, user: user(false) });
    mount();
    await screen.findByLabelText(hi.admin.login.email);
    fill(hi.admin.login.email, 'a@example.org');
    fill(hi.admin.login.password, 'correct horse battery');
    fireEvent.click(screen.getByRole('button', { name: hi.admin.login.submit }));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('secret-token');
  });
});
