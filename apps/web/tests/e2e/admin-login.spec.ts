import { expect, test, type Page } from '@playwright/test';
import hi from '../../i18n/hi.json';

const account = (mustChangePassword: boolean) => ({
  id: 'u1',
  email: 'admin@example.org',
  name: 'Admin Name',
  role: 'admin',
  totpEnabled: false,
  isActive: true,
  mustChangePassword,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00Z',
});

// /admin is served only on ADMIN_HOST, set to 127.0.0.1:3100 in playwright.config.ts.
test.use({ baseURL: 'http://127.0.0.1:3100' });

/** The API is stubbed: tests never need a running API or database. */
async function stubApi(page: Page, mustChange: boolean) {
  let changed = false;
  await page.route('**/api/v1/auth/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { success: true, data } });
    const session = { accessToken: 'token', expiresIn: 900, user: account(mustChange && !changed) };
    if (path.endsWith('/refresh') && changed) return ok(session);
    if (path.endsWith('/refresh')) {
      return route.fulfill({
        status: 401,
        json: { success: false, error: { code: 'UNAUTHENTICATED' } },
      });
    }
    if (path.endsWith('/login')) return ok(session);
    if (path.endsWith('/password')) {
      changed = true;
      return ok(null);
    }
    if (path.endsWith('/me')) return ok(account(false));
    return ok(null);
  });
}

test('an admin signs in and reaches the admin shell, then signs out', async ({ page }) => {
  await stubApi(page, false);
  await page.goto('/admin/login');
  await page.getByLabel(hi.admin.login.email).fill('admin@example.org');
  await page.getByLabel(hi.admin.login.password).fill('a-long-enough-password');
  await page.getByRole('button', { name: hi.admin.login.submit }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hi.admin.shell.welcome);
  await expect(page.getByRole('navigation')).toContainText(hi.admin.nav.queue);
  await page.getByRole('button', { name: hi.admin.shell.signOut }).click();
  await expect(page).toHaveURL(/\/admin\/login$/);
});

test('a bootstrap admin must choose a new password before entering', async ({ page }) => {
  await stubApi(page, true);
  await page.goto('/admin/login');
  await page.getByLabel(hi.admin.login.email).fill('admin@example.org');
  await page.getByLabel(hi.admin.login.password).fill('bootstrap-password-1');
  await page.getByRole('button', { name: hi.admin.login.submit }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hi.admin.change.title);
  await page.getByLabel(hi.admin.change.current).fill('bootstrap-password-1');
  await page.getByLabel(hi.admin.change.new).fill('my-own-new-password');
  await page.getByLabel(hi.admin.change.confirm).fill('my-own-new-password');
  await page.getByRole('button', { name: hi.admin.change.submit }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hi.admin.shell.welcome);
});

test('the admin area redirects a visitor without a session to the login page', async ({ page }) => {
  await stubApi(page, false);
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login$/);
});
