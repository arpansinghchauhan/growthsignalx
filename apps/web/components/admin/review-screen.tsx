'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import hi from '../../i18n/hi.json';
import { ApiError, type ReviewField, type ReviewRecord } from '../../lib/admin-api';
import { fill } from '../../lib/ui-text';
import { useAuth } from './auth-provider';
import { EditionCopiesTab } from './edition-copies';

const t = hi.admin.review;
const errors: Record<string, string> = hi.admin.errors;
const fieldNames: Record<string, string> = t.fieldNames;
const buttonClass = 'rounded-ctl border border-line px-3 py-1 text-ink disabled:opacity-60';
const inputClass = 'mt-1 w-full rounded-ctl border border-line bg-surface px-2 py-1 text-ink';

const messageFor = (error: unknown): string =>
  errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? hi.admin.errors.UNKNOWN;
const labelFor = (name: string): string => fieldNames[name] ?? name;

/** A value as the editor reads and types it. */
export function asText(field: ReviewField): string {
  const { value, kind } = field;
  if (value === null || value === undefined) return '';
  if (kind === 'list' && Array.isArray(value)) return value.join('\n');
  if (kind === 'json') return JSON.stringify(value, null, 2);
  return String(value);
}

/** The typed text as the API expects it, or `undefined` when it cannot be read. */
export function fromText(kind: ReviewField['kind'], text: string): unknown {
  if (kind === 'amount') return text.trim() === '' ? undefined : Number(text);
  if (kind === 'list') {
    return text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  }
  if (kind !== 'json') return text.trim();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * `/admin/review/:id` (Feature005 §5): the saved pages on the left, the fields on the right. Opening
 * the screen takes the lock. The API decides what may be saved.
 */
export function ReviewScreen({ id }: { id: string }) {
  const { authedCall } = useAuth();
  const [record, setRecord] = useState<ReviewRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<{ documentId: string; page: number } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    authedCall<ReviewRecord>(`/admin/review/records/${id}/open`, { method: 'POST' })
      .then((opened) => current && setRecord(opened))
      .catch((cause: unknown) => current && setError(messageFor(cause)));
    return () => {
      current = false;
    };
  }, [authedCall, id]);

  /** Opens the record again: the lock is refreshed and the screen shows what is saved now. */
  const reopen = useCallback(async () => {
    await authedCall<ReviewRecord>(`/admin/review/records/${id}/open`, { method: 'POST' })
      .then(setRecord)
      .catch((reload: unknown) => setError(messageFor(reload)));
  }, [authedCall, id]);

  async function send(path: string, method: string, body: object): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      setRecord(
        await authedCall<ReviewRecord>(`/admin/review/records/${id}/fields/${path}`, {
          method,
          body: JSON.stringify({ ...body, revision: record?.revision }),
        }),
      );
      return true;
    } catch (cause) {
      setError(messageFor(cause));
      // Show what is there now before the editor decides again.
      if (cause instanceof ApiError && cause.code === 'RECORD_CHANGED') {
        setEditing(null);
        await reopen();
      }
      return false;
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link href="/admin/queue" className="text-ink underline">
      {t.back}
    </Link>
  );
  if (!record) {
    return (
      <section>
        {back}
        <p role={error ? 'alert' : 'status'} className="mt-3 text-ink-2">
          {error ?? hi.admin.loading}
        </p>
      </section>
    );
  }

  const chosen = record.fields.find((field) => field.name === selected)?.evidence ?? null;
  const documentId = view?.documentId ?? record.documents[0]?.id;
  const document = record.documents.find((entry) => entry.id === documentId);
  const pageNumber = view?.page ?? 1;
  const page = document?.pages.find((entry) => entry.pageNumber === pageNumber);
  const onShownPage =
    chosen && chosen.documentId === documentId && chosen.pageNumber === pageNumber ? chosen : null;
  const valueOf = (name: string) => {
    const field = record.fields.find((entry) => entry.name === name);
    return field ? asText(field) : '';
  };

  function show(field: ReviewField) {
    setSelected(field.name);
    if (field.evidence) {
      setView({ documentId: field.evidence.documentId, page: field.evidence.pageNumber });
    }
  }

  return (
    <section>
      {back}
      <h1 className="font-head text-[28px] text-ink">{t.screenTitle}</h1>
      {record.lock?.mine && (
        <p className="text-ink-2">
          {fill(t.lockUntil, {
            time: new Date(record.lock.until).toLocaleTimeString('hi-IN', {
              timeZone: 'Asia/Kolkata',
              timeStyle: 'short',
            }),
          })}
        </p>
      )}
      {!record.piiChecked && <p className="text-ink-2">{t.piiPending}</p>}
      <p role="alert" className="mt-2 text-ink">
        {error ?? ''}
      </p>
      <div className="mt-3 grid gap-6 lg:grid-cols-2">
        <section aria-label={t.evidence}>
          <label className="text-ink-2">
            {t.document}
            <select
              className={inputClass}
              value={documentId ?? ''}
              onChange={(event) => setView({ documentId: event.target.value, page: 1 })}
            >
              {record.documents.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.sourceName} — {entry.title ?? entry.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {onShownPage && (
            <p className="mt-3 text-ink">
              <span className="text-ink-2">{t.quoteShown}: </span>
              <mark lang="hi">{onShownPage.quote}</mark>
            </p>
          )}
          {page ? (
            <div className="relative mt-3">
              <img src={page.url} alt={fill(t.pageAlt, { n: pageNumber })} className="w-full" />
              {onShownPage?.bbox && (
                <div
                  data-testid="quote-box"
                  className="absolute border-2 border-ink"
                  style={{
                    left: `${onShownPage.bbox.x * 100}%`,
                    top: `${onShownPage.bbox.y * 100}%`,
                    width: `${onShownPage.bbox.width * 100}%`,
                    height: `${onShownPage.bbox.height * 100}%`,
                  }}
                />
              )}
            </div>
          ) : (
            <p className="mt-3 text-ink-2">{t.noPages}</p>
          )}
          {document && document.pages.length > 1 && (
            <div className="mt-3 flex items-center gap-3 text-ink-2">
              <button
                type="button"
                className={buttonClass}
                disabled={pageNumber <= 1}
                onClick={() => setView({ documentId: document.id, page: pageNumber - 1 })}
              >
                {t.previous}
              </button>
              <span>
                {t.page} {pageNumber} / {document.pages.length}
              </span>
              <button
                type="button"
                className={buttonClass}
                disabled={pageNumber >= document.pages.length}
                onClick={() => setView({ documentId: document.id, page: pageNumber + 1 })}
              >
                {t.next}
              </button>
            </div>
          )}
        </section>

        <section aria-label={t.fields}>
          <ul className="space-y-3">
            {record.fields.map((field) => (
              <li
                key={field.name}
                aria-label={labelFor(field.name)}
                className="rounded-card border border-line bg-surface p-3"
              >
                <h2 className="font-head text-ink">{labelFor(field.name)}</h2>
                <p lang="hi" className="whitespace-pre-wrap break-words text-ink">
                  {asText(field) || t.notSet}
                </p>
                <p className="text-ink-2">
                  {field.evidence
                    ? `${t.page} ${field.evidence.pageNumber}: “${field.evidence.quote}”`
                    : t.noEvidence}
                  {field.evidence?.extractedBy === 'editor' && ` · ${t.byEditor}`}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={field.evidence?.verified ?? false}
                      disabled={busy || !field.evidence}
                      onChange={(event) =>
                        void send(`${field.name}/verify`, 'POST', {
                          verified: event.target.checked,
                        })
                      }
                    />
                    {t.verify}
                  </label>
                  <button type="button" className={buttonClass} onClick={() => show(field)}>
                    {t.show}
                  </button>
                  <button
                    type="button"
                    className={buttonClass}
                    onClick={() => setEditing(field.name)}
                  >
                    {t.edit}
                  </button>
                </div>
                {editing === field.name && (
                  <EditForm
                    field={field}
                    documents={record.documents}
                    shown={{ documentId: documentId ?? '', page: pageNumber }}
                    busy={busy}
                    onCancel={() => setEditing(null)}
                    onSave={async (body) => {
                      if (await send(field.name, 'PATCH', body)) setEditing(null);
                    }}
                    onBadValue={() => setError(t.badValue)}
                  />
                )}
              </li>
            ))}
          </ul>
          <section aria-label={t.preview} className="mt-6 rounded-card border border-line p-4">
            <h2 className="text-ink-2">{t.preview}</h2>
            <h3 lang="hi" className="font-head text-[20px] text-ink">
              {valueOf('titleHi')}
            </h3>
            <p lang="hi" className="text-ink">
              {valueOf('summaryHi')}
            </p>
            <p lang="hi" className="text-ink">
              {valueOf('whatToDoHi')}
            </p>
          </section>
          <EditionCopiesTab
            recordId={id}
            revision={record.revision}
            onRevision={(revision) => setRecord((now) => (now ? { ...now, revision } : now))}
            onStale={reopen}
          />
        </section>
      </div>
    </section>
  );
}

/** A new value with the evidence for it. The quote starts empty: it is chosen for this value. */
function EditForm({
  field,
  documents,
  shown,
  busy,
  onSave,
  onCancel,
  onBadValue,
}: {
  field: ReviewField;
  documents: ReviewRecord['documents'];
  shown: { documentId: string; page: number };
  busy: boolean;
  onSave: (body: object) => Promise<void>;
  onCancel: () => void;
  onBadValue: () => void;
}) {
  const [value, setValue] = useState(asText(field));
  const [documentId, setDocumentId] = useState(shown.documentId);
  const [page, setPage] = useState(String(shown.page));
  const [quote, setQuote] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = fromText(field.kind, value);
    if (parsed === undefined) return onBadValue();
    void onSave({ value: parsed, documentId, pageNumber: Number(page), quote });
  }

  const long = field.kind === 'list' || field.kind === 'json' || field.kind === 'text';
  return (
    <form onSubmit={submit} className="mt-3 space-y-2 text-ink-2">
      <label className="block">
        {t.value}
        {long ? (
          <textarea
            className={inputClass}
            rows={3}
            value={value}
            required
            onChange={(event) => setValue(event.target.value)}
          />
        ) : (
          <input
            className={inputClass}
            type={field.kind === 'date' ? 'date' : field.kind === 'amount' ? 'number' : 'url'}
            step="any"
            value={value}
            required
            onChange={(event) => setValue(event.target.value)}
          />
        )}
        {field.kind === 'list' && <span>{t.listHelp}</span>}
      </label>
      <label className="block">
        {t.document}
        <select
          className={inputClass}
          value={documentId}
          onChange={(event) => setDocumentId(event.target.value)}
        >
          {documents.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {entry.sourceName} — {entry.title ?? entry.id.slice(0, 8)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {t.pageNumber}
        <input
          className={inputClass}
          type="number"
          min={1}
          max={documents.find((entry) => entry.id === documentId)?.pages.length}
          value={page}
          required
          onChange={(event) => setPage(event.target.value)}
        />
      </label>
      <label className="block">
        {t.quote}
        <textarea
          className={inputClass}
          rows={2}
          value={quote}
          required
          onChange={(event) => setQuote(event.target.value)}
        />
      </label>
      <div className="flex gap-3">
        <button type="submit" className={buttonClass} disabled={busy}>
          {t.save}
        </button>
        <button type="button" className={buttonClass} onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </form>
  );
}
