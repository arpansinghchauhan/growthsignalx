import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/admin/auth-provider';
import { ChecklistToday } from '../components/admin/checklist-today';
import { IntakeForms } from '../components/admin/intake-forms';
import hi from '../i18n/hi.json';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { success: true, data });
const user = {
  id: 'u1',
  email: 'e@example.org',
  name: 'Name',
  role: 'editor',
  mustChangePassword: false,
};
const line = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  labelHi: `पंक्ति ${id}`,
  labelEn: `Line ${id}`,
  url: null,
  frequency: 'daily',
  today: null,
  lastTickedOn: null,
  overdue: false,
  ...extra,
});

let calls: { path: string; method: string; init: RequestInit }[];
let respond: (path: string, method: string) => Response;

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      if (path.endsWith('/auth/refresh'))
        return Promise.resolve(ok({ accessToken: 't', expiresIn: 900, user }));
      calls.push({ path, method, init });
      return Promise.resolve(respond(path, method));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('intake forms', () => {
  const t = hi.admin.intake;
  const sources = ok.bind(null, { items: [{ key: 'official_social', name: 'Social' }] });

  async function fillLink() {
    render(
      <AuthProvider>
        <IntakeForms />
      </AuthProvider>,
    );
    const form = screen.getByRole('form', { name: t.linkTitle });
    await within(form).findByRole('option', { name: 'Social' });
    fireEvent.change(within(form).getByLabelText(t.url), {
      target: { value: 'https://social.example.com/p' },
    });
    fireEvent.change(within(form).getByLabelText(t.source), {
      target: { value: 'official_social' },
    });
    fireEvent.submit(form);
  }

  it('sends the link as multipart and says it was saved', async () => {
    respond = (path) => (path.includes('/sources') ? sources() : ok({ duplicate: false }));
    await fillLink();
    expect((await screen.findByRole('status')).textContent).toBe(t.saved);
    const sent = calls.find((c) => c.method === 'POST')!;
    expect(sent.path).toBe('/api/v1/admin/intake/link');
    expect((sent.init.body as FormData).get('sourceKey')).toBe('official_social');
    expect(new Headers(sent.init.headers).get('content-type')).toBeNull();
  });

  it('shows why a social link without a screenshot was refused', async () => {
    respond = (path) =>
      path.includes('/sources')
        ? sources()
        : json(422, { success: false, error: { code: 'SCREENSHOT_REQUIRED' } });
    await fillLink();
    expect((await screen.findByRole('alert')).textContent).toBe(
      hi.admin.errors.SCREENSHOT_REQUIRED,
    );
  });
});

describe('morning checklist', () => {
  it('ticks a line and marks the overdue one', async () => {
    let ticked = false;
    respond = (_path, method) => {
      if (method === 'POST') {
        ticked = true;
        return ok({});
      }
      return ok({
        date: '2026-12-21',
        items: [
          line('a', ticked ? { today: { tickedAt: '2026-12-21T03:00:00Z' } } : {}),
          line('b', { frequency: 'weekly', overdue: true, lastTickedOn: '2026-12-01' }),
        ],
      });
    };
    render(
      <AuthProvider>
        <ChecklistToday />
      </AuthProvider>,
    );
    const box = (await screen.findByRole('checkbox', { name: /Line a/ })) as HTMLInputElement;
    expect(screen.getByText(new RegExp(hi.admin.checklist.overdue))).toBeTruthy();
    fireEvent.click(box);
    await waitFor(() => expect(box.disabled).toBe(true));
    expect(box.checked).toBe(true);
    expect(calls.some((c) => c.path === '/api/v1/admin/checklist/a/tick')).toBe(true);
  });
});
