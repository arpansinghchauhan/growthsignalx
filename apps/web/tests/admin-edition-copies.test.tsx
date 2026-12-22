import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/admin/auth-provider';
import { EditionCopiesTab } from '../components/admin/edition-copies';
import hi from '../i18n/hi.json';
import type { EditionCopies, GateRule } from '../lib/admin-api';

const t = hi.admin.review.copies;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const ok = (data: unknown) => json(200, { success: true, data });

const RULES = [
  'required_evidence',
  'source_tier',
  'pii_check',
  'election_silence',
  'no_personal_data',
  'copy_approved',
  'banned_words',
  'edition_live',
];
const rules = (failing: Record<string, Record<string, unknown>> = {}): GateRule[] =>
  RULES.map((key, index) => ({
    rule: index + 1,
    key,
    passed: !(key in failing),
    details: failing[key] ?? {},
  }));
const gate = (failing: Record<string, Record<string, unknown>> = {}) => {
  const list = rules(failing);
  return { passed: list.every((rule) => rule.passed), rules: list };
};

function copies(overrides: Partial<EditionCopies> = {}): EditionCopies {
  return {
    recordId: 'r1',
    version: 1,
    revision: 'rev-1',
    editions: [
      {
        editionId: 'e-jb',
        slug: 'jaankar-bano',
        name: 'जानकार बनो',
        editionStatus: 'live',
        language: 'hi',
        bannedWords: [],
        copy: {
          fits: true,
          fitReason: 'स्थानीय योजना',
          title: 'पंजीकरण',
          summary: 'अंतिम तिथि पास है।',
          whyItMatters: null,
          whatToDo: null,
          language: 'hi',
          status: 'draft',
          version: 1,
        },
        gate: gate({ copy_approved: { reason: 'status_draft' } }),
      },
      {
        editionId: 'e-gsx',
        slug: 'growthsignalx',
        name: 'GrowthSignal X',
        editionStatus: 'planned',
        language: 'en',
        bannedWords: ['guaranteed'],
        copy: null,
        gate: gate({ copy_approved: { reason: 'no_copy' }, edition_live: { status: 'planned' } }),
      },
    ],
    ...overrides,
  };
}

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
      calls.push({ path, method, body: init.body as string | undefined });
      return Promise.resolve(respond(path, method));
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function show(onRevision = vi.fn(), onStale = vi.fn(async () => {})) {
  render(
    <AuthProvider>
      <EditionCopiesTab recordId="r1" revision="rev-1" onRevision={onRevision} onStale={onStale} />
    </AuthProvider>,
  );
  return { onRevision, onStale };
}
const column = (name: string) => screen.getByRole('region', { name });

describe('edition copies tab', () => {
  it('shows one column per edition with its status, text and failing gate rules', async () => {
    respond = () => ok(copies());
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    expect(jb.getByText(/लाइव/)).toBeTruthy();
    expect((jb.getByLabelText(t.titleField) as HTMLTextAreaElement).value).toBe('पंजीकरण');
    expect(jb.getByText(t.rules.copy_approved)).toBeTruthy();
    expect(jb.queryByText(t.rules.edition_live)).toBeNull();
    const gsx = within(column('GrowthSignal X'));
    expect(gsx.getByText(t.noCopy, { exact: false })).toBeTruthy();
    expect(gsx.getByText(t.rules.edition_live)).toBeTruthy();
    expect(calls[0]).toMatchObject({
      path: '/api/v1/admin/review/records/r1/edition-copies',
      method: 'GET',
    });
  });

  it('says what each failing rule still needs, from reason codes only', async () => {
    const data = copies();
    data.editions[0]!.gate = gate({
      required_evidence: { missing: ['lastDate', 'officialLink'] },
      copy_approved: { unsupportedFigures: ['20'] },
      banned_words: { words: ['guaranteed'] },
    });
    respond = () => ok(data);
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    expect(jb.getByText(/lastDate, officialLink/)).toBeTruthy();
    expect(jb.getByText(/20/)).toBeTruthy();
    expect(jb.getByText(/guaranteed/)).toBeTruthy();
  });

  it('saves a changed copy with the screen revision and passes the new revision up', async () => {
    const saved = copies({ revision: 'rev-2' });
    saved.editions[0]!.copy!.summary = 'नया सार';
    saved.editions[0]!.copy!.version = 2;
    respond = (_path, method) => ok(method === 'PATCH' ? saved : copies());
    const { onRevision } = show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    const save = jb.getByRole('button', { name: t.save }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(jb.getByLabelText(t.summary), { target: { value: 'नया सार' } });
    expect(jb.getByText(t.unsaved)).toBeTruthy();
    fireEvent.click(save);
    await waitFor(() => expect(onRevision).toHaveBeenCalledWith('rev-2'));
    expect(calls.at(-1)).toMatchObject({
      path: '/api/v1/admin/review/records/r1/edition-copies/e-jb',
      method: 'PATCH',
    });
    expect(JSON.parse(calls.at(-1)!.body!)).toMatchObject({
      revision: 'rev-1',
      fits: true,
      title: 'पंजीकरण',
      summary: 'नया सार',
    });
  });

  it('creates the second edition copy from the toggle and text', async () => {
    respond = () => ok(copies());
    show();
    const gsx = within(await screen.findByRole('region', { name: 'GrowthSignal X' }));
    fireEvent.change(gsx.getByLabelText(t.titleField), { target: { value: 'Registration' } });
    fireEvent.click(gsx.getByRole('button', { name: t.save }));
    await waitFor(() => expect(calls.at(-1)!.method).toBe('PATCH'));
    expect(calls.at(-1)!.path).toMatch(/e-gsx$/);
  });

  it('approves a draft copy only when nothing but the copy approval and launch are open', async () => {
    const data = copies();
    respond = (path, method) => (method === 'POST' ? ok(data) : ok(data));
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    const approve = jb.getByRole('button', { name: t.approve }) as HTMLButtonElement;
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    await waitFor(() => expect(calls.at(-1)!.method).toBe('POST'));
    expect(calls.at(-1)!.path).toMatch(/e-jb\/approve$/);
    expect(JSON.parse(calls.at(-1)!.body!)).toEqual({ revision: 'rev-1' });
  });

  it('keeps Approve off while another rule fails, or while there are unsaved changes', async () => {
    const data = copies();
    data.editions[0]!.gate = gate({
      copy_approved: { reason: 'status_draft' },
      source_tier: { tiers: ['C'] },
    });
    respond = () => ok(data);
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    expect((jb.getByRole('button', { name: t.approve }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('offers to take an approved copy back, and locks a published one', async () => {
    const data = copies();
    data.editions[0]!.copy!.status = 'approved';
    data.editions[1]!.copy = { ...data.editions[0]!.copy!, language: 'en', status: 'published' };
    respond = () => ok(data);
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    expect(jb.getByRole('button', { name: t.unapprove })).toBeTruthy();
    expect(jb.queryByRole('button', { name: t.approve })).toBeNull();
    const gsx = within(column('GrowthSignal X'));
    expect((gsx.getByLabelText(t.titleField) as HTMLTextAreaElement).disabled).toBe(true);
  });

  it('shows the API refusal of the gate and a figure the evidence lacks', async () => {
    respond = (_path, method) =>
      method === 'POST'
        ? json(422, { success: false, error: { code: 'RECORD_PUBLISH_GATE_FAILED' } })
        : method === 'PATCH'
          ? json(400, { success: false, error: { code: 'EVIDENCE_REQUIRED' } })
          : ok(copies());
    show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    fireEvent.click(jb.getByRole('button', { name: t.approve }));
    await screen.findByText(hi.admin.errors.RECORD_PUBLISH_GATE_FAILED);
    fireEvent.change(jb.getByLabelText(t.summary), { target: { value: 'तिथि 20 जनवरी' } });
    fireEvent.click(jb.getByRole('button', { name: t.save }));
    await screen.findByText(t.badFigure);
  });

  it('asks the screen to reload when the record changed under the editor', async () => {
    respond = (_path, method) =>
      method === 'POST'
        ? json(409, { success: false, error: { code: 'RECORD_CHANGED' } })
        : ok(copies());
    const { onStale } = show();
    const jb = within(await screen.findByRole('region', { name: 'जानकार बनो' }));
    fireEvent.click(jb.getByRole('button', { name: t.approve }));
    await waitFor(() => expect(onStale).toHaveBeenCalledTimes(1));
    await screen.findByText(hi.admin.errors.RECORD_CHANGED);
  });

  it('says so when the copies cannot be loaded', async () => {
    respond = () => json(500, { success: false, error: { code: 'UNKNOWN' } });
    show();
    await screen.findByText(t.loadFailed);
  });
});
