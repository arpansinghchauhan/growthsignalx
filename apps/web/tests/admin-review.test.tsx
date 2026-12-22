import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/admin/auth-provider';
import { ReviewQueue } from '../components/admin/review-queue';
import { asText, fromText, ReviewScreen } from '../components/admin/review-screen';
import hi from '../i18n/hi.json';

const t = hi.admin.review;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { success: true, data });

const record = (verified = false) => ({
  id: 'r1',
  contentType: 'deadline',
  piiChecked: false,
  lock: { name: 'Name', until: '2026-12-22T10:00:00Z', mine: true },
  documents: [
    {
      id: 'd1',
      title: 'विज्ञप्ति',
      sourceName: 'Board',
      pages: [
        { pageNumber: 1, url: 'https://files.test/1.png' },
        { pageNumber: 2, url: 'https://files.test/2.png' },
      ],
    },
  ],
  fields: [
    {
      name: 'lastDate',
      kind: 'date',
      value: '2027-01-15',
      evidence: {
        documentId: 'd1',
        pageNumber: 2,
        quote: 'अंतिम तिथि',
        bbox: { x: 0.1, y: 0.2, width: 0.5, height: 0.05 },
        extractedBy: 'model',
        verified,
      },
    },
    { name: 'titleHi', kind: 'text', value: 'शीर्षक', evidence: null },
  ],
});

let calls: { path: string; method: string; body?: string }[];
let respond: (path: string, method: string) => Response;

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      if (path.endsWith('/auth/refresh')) {
        const user = { id: 'u1', name: 'Name', role: 'editor', mustChangePassword: false };
        return Promise.resolve(ok({ accessToken: 't', expiresIn: 900, user }));
      }
      // The edition copies tab has its own tests (admin-edition-copies.test.tsx).
      if (path.endsWith('/edition-copies')) {
        return Promise.resolve(ok({ recordId: 'r1', version: 1, revision: 'x', editions: [] }));
      }
      calls.push({ path, method, body: init.body as string | undefined });
      return Promise.resolve(respond(path, method));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const show = (node: React.ReactNode) => render(<AuthProvider>{node}</AuthProvider>);
const field = (name: string) => screen.getByRole('listitem', { name });

describe('review queue', () => {
  it('lists records with the lock owner and filters', async () => {
    respond = () =>
      ok({
        total: 1,
        page: 1,
        limit: 20,
        items: [
          {
            id: 'r1',
            contentType: 'benefit',
            titleHi: 'पेंशन शिविर',
            urgencyLane: 'fast',
            attentionScore: 70,
            sourceName: 'Board',
            createdAt: new Date().toISOString(),
            lock: { name: 'Other', until: '2027-01-01T00:00:00Z', mine: false },
          },
        ],
      });
    show(<ReviewQueue />);
    const link = await screen.findByRole('link', { name: 'पेंशन शिविर' });
    expect(link.getAttribute('href')).toBe('/admin/review/r1');
    expect(screen.getByText('Other')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(t.mine));
    await waitFor(() => expect(calls.at(-1)!.path).toContain('mine=true'));
  });
});

describe('review screen', () => {
  it('takes the lock and highlights the selected quote on its page', async () => {
    respond = () => ok(record());
    show(<ReviewScreen id="r1" />);
    await screen.findByText(t.piiPending);
    expect(calls[0]).toMatchObject({
      path: '/api/v1/admin/review/records/r1/open',
      method: 'POST',
    });
    const date = field(hi.admin.review.fieldNames.lastDate);
    fireEvent.click(within(date).getByRole('button', { name: t.show }));
    expect(screen.getByRole('img').getAttribute('src')).toBe('https://files.test/2.png');
    expect(screen.getByTestId('quote-box').style.left).toBe('10%');
    expect(document.querySelector('mark')!.textContent).toBe('अंतिम तिथि');
  });

  it('verifies a field, and cannot verify one without evidence', async () => {
    respond = (path) => ok(record(path.endsWith('/verify')));
    show(<ReviewScreen id="r1" />);
    await screen.findByText(t.piiPending);
    const title = field(t.fieldNames.titleHi);
    expect((within(title).getByRole('checkbox') as HTMLInputElement).disabled).toBe(true);
    const box = () => within(field(t.fieldNames.lastDate)).getByRole('checkbox');
    fireEvent.click(box());
    await waitFor(() => expect((box() as HTMLInputElement).checked).toBe(true));
    expect(calls.at(-1)).toMatchObject({
      path: '/api/v1/admin/review/records/r1/fields/lastDate/verify',
      body: JSON.stringify({ verified: true }),
    });
  });

  it('sends an edit with its evidence and shows the API refusal', async () => {
    respond = (_path, method) =>
      method === 'PATCH'
        ? json(409, { success: false, error: { code: 'RECORD_LOCKED' } })
        : ok(record());
    show(<ReviewScreen id="r1" />);
    await screen.findByText(t.piiPending);
    const date = field(t.fieldNames.lastDate);
    fireEvent.click(within(date).getByRole('button', { name: t.edit }));
    const form = within(date);
    expect((form.getByLabelText(t.quote) as HTMLTextAreaElement).value).toBe('');
    fireEvent.change(form.getByLabelText(t.value), { target: { value: '2027-02-01' } });
    fireEvent.change(form.getByLabelText(t.quote), { target: { value: 'नई तिथि' } });
    fireEvent.submit(form.getByRole('button', { name: t.save }).closest('form')!);
    await screen.findByText(hi.admin.errors.RECORD_LOCKED);
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({
      value: '2027-02-01',
      documentId: 'd1',
      pageNumber: 1,
      quote: 'नई तिथि',
    });
  });

  it('shows why a record cannot be opened', async () => {
    respond = () => json(409, { success: false, error: { code: 'RECORD_LOCKED' } });
    show(<ReviewScreen id="r1" />);
    await screen.findByText(hi.admin.errors.RECORD_LOCKED);
  });

  it('turns values into text and back for each kind', () => {
    expect(asText({ name: 'a', kind: 'list', value: ['x', 'y'], evidence: null })).toBe('x\ny');
    expect(fromText('list', 'x\n\n y ')).toEqual(['x', 'y']);
    expect(fromText('amount', '500')).toBe(500);
    expect(fromText('amount', ' ')).toBeUndefined();
    expect(fromText('json', '{"ageMin":60}')).toEqual({ ageMin: 60 });
    expect(fromText('json', '{')).toBeUndefined();
  });
});
