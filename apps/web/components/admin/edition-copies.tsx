'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import hi from '../../i18n/hi.json';
import {
  ApiError,
  type EditionColumn,
  type EditionCopies,
  type GateRule,
} from '../../lib/admin-api';
import { fill } from '../../lib/ui-text';
import { useAuth } from './auth-provider';

const t = hi.admin.review.copies;
const errors: Record<string, string> = hi.admin.errors;
const ruleLabels: Record<string, string> = t.rules;
const buttonClass = 'rounded-ctl border border-line px-3 py-1 text-ink disabled:opacity-60';
const inputClass = 'mt-1 w-full rounded-ctl border border-line bg-surface px-2 py-1 text-ink';

/** Approving a copy is what makes rule 6 pass, and a planned edition can be approved ahead of launch. */
const APPROVAL_RULES = new Set(['copy_approved', 'edition_live']);

const TEXT_FIELDS = ['title', 'summary', 'whyItMatters', 'whatToDo'] as const;
const FIELD_LABELS: Record<(typeof TEXT_FIELDS)[number], string> = {
  title: t.titleField,
  summary: t.summary,
  whyItMatters: t.whyItMatters,
  whatToDo: t.whatToDo,
};

function messageFor(error: unknown): string {
  if (error instanceof ApiError && error.code === 'EVIDENCE_REQUIRED') return t.badFigure;
  return errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? hi.admin.errors.UNKNOWN;
}

/** What a failing rule still needs, from the reason codes the API gives (never a value). */
function detailOf(rule: GateRule): string | null {
  const { details } = rule;
  const list = (name: string) =>
    Array.isArray(details[name]) && details[name].length > 0
      ? (details[name] as string[]).join(', ')
      : null;
  const missing = list('missing');
  if (missing) return fill(t.missing, { fields: missing });
  const figures = list('unsupportedFigures');
  if (figures) return fill(t.unsupported, { figures });
  const words = list('words');
  if (words) return fill(t.words, { words });
  return null;
}

interface Props {
  recordId: string;
  /** The review screen's revision: a change made elsewhere on the screen reloads the columns. */
  revision: string;
  onRevision: (revision: string) => void;
  /** The record moved under this screen: the parent reloads it. */
  onStale: () => Promise<void>;
}

/**
 * The edition copies tab (Feature005 §5, ADR-0010): one column per edition with its own fit toggle,
 * text, approval and publish-gate result. The API decides every action; the buttons only follow it.
 */
export function EditionCopiesTab({ recordId, revision, onRevision, onStale }: Props) {
  const { authedCall } = useAuth();
  const [data, setData] = useState<EditionCopies | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The revision this tab itself produced: seeing it come back from the parent is not a change. */
  const own = useRef<string | null>(null);
  const current = data?.revision ?? revision;
  const path = `/admin/review/records/${recordId}/edition-copies`;

  useEffect(() => {
    if (own.current === revision) return;
    let live = true;
    authedCall<EditionCopies>(path)
      .then((loaded) => {
        if (!live) return;
        own.current = loaded.revision;
        setData(loaded);
        setError(null);
      })
      .catch(() => live && setError(t.loadFailed));
    return () => {
      live = false;
    };
  }, [authedCall, path, revision]);

  const send = useCallback(
    async (suffix: string, method: string, body: object): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        const next = await authedCall<EditionCopies>(`${path}/${suffix}`, {
          method,
          body: JSON.stringify({ ...body, revision: current }),
        });
        own.current = next.revision;
        setData(next);
        onRevision(next.revision);
        return true;
      } catch (cause) {
        setError(messageFor(cause));
        if (cause instanceof ApiError && cause.code === 'RECORD_CHANGED') await onStale();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [authedCall, current, onRevision, onStale, path],
  );

  return (
    <section aria-label={t.heading} className="mt-6">
      <h2 className="font-head text-[20px] text-ink">{t.heading}</h2>
      <p role="alert" className="mt-1 text-ink">
        {error ?? ''}
      </p>
      {!data && !error && <p className="text-ink-2">{hi.admin.loading}</p>}
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        {data?.editions.map((column) => (
          <Column
            key={`${column.editionId}:${column.copy?.version ?? 0}:${column.copy?.status ?? ''}`}
            column={column}
            busy={busy}
            onSave={(body) => send(column.editionId, 'PATCH', body)}
            onApprove={() => send(`${column.editionId}/approve`, 'POST', {})}
            onUnapprove={() => send(`${column.editionId}/unapprove`, 'POST', {})}
          />
        ))}
      </div>
    </section>
  );
}

type Draft = Record<(typeof TEXT_FIELDS)[number], string> & { fits: boolean };

function Column({
  column,
  busy,
  onSave,
  onApprove,
  onUnapprove,
}: {
  column: EditionColumn;
  busy: boolean;
  onSave: (body: object) => Promise<boolean>;
  onApprove: () => Promise<boolean>;
  onUnapprove: () => Promise<boolean>;
}) {
  const { copy } = column;
  const saved: Draft = {
    fits: copy?.fits ?? true,
    title: copy?.title ?? '',
    summary: copy?.summary ?? '',
    whyItMatters: copy?.whyItMatters ?? '',
    whatToDo: copy?.whatToDo ?? '',
  };
  const [draft, setDraft] = useState<Draft>(saved);
  const dirty = (Object.keys(saved) as (keyof Draft)[]).some((key) => draft[key] !== saved[key]);
  const locked = copy?.status === 'published';
  const failing = column.gate.rules.filter((rule) => !rule.passed);
  const approvable = failing.every((rule) => APPROVAL_RULES.has(rule.key));
  const status = copy ? t.status[copy.status] : t.noCopy;

  function submit(event: FormEvent) {
    event.preventDefault();
    void onSave(draft);
  }

  return (
    <section
      aria-label={column.name}
      className="rounded-card border border-line bg-surface p-3"
      lang={column.language}
    >
      <h3 className="font-head text-ink">
        {column.name}{' '}
        <span className="text-ink-2">
          ({column.editionStatus === 'live' ? t.live : t.planned}) · {status}
        </span>
      </h3>
      <form onSubmit={submit} className="mt-2 space-y-2 text-ink-2">
        <label className="flex items-center gap-2 text-ink">
          <input
            type="checkbox"
            checked={draft.fits}
            disabled={busy || locked}
            onChange={(event) => setDraft({ ...draft, fits: event.target.checked })}
          />
          {t.fits}
        </label>
        {copy?.fitReason && (
          <p>
            {t.fitReason}: {copy.fitReason}
          </p>
        )}
        {TEXT_FIELDS.map((name) => (
          <label key={name} className="block">
            {FIELD_LABELS[name]}
            <textarea
              className={inputClass}
              rows={name === 'title' ? 1 : 3}
              value={draft[name]}
              disabled={busy || locked}
              onChange={(event) => setDraft({ ...draft, [name]: event.target.value })}
            />
          </label>
        ))}
        {dirty && <p>{t.unsaved}</p>}
        <div className="flex flex-wrap gap-3">
          <button type="submit" className={buttonClass} disabled={busy || locked || !dirty}>
            {t.save}
          </button>
          {copy?.status === 'draft' && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy || dirty || !approvable}
              onClick={() => void onApprove()}
            >
              {t.approve}
            </button>
          )}
          {copy?.status === 'approved' && (
            <button
              type="button"
              className={buttonClass}
              disabled={busy}
              onClick={() => void onUnapprove()}
            >
              {t.unapprove}
            </button>
          )}
        </div>
      </form>
      <section aria-label={t.gate} className="mt-3 text-ink-2">
        <h4 className="text-ink">{t.gate}</h4>
        {failing.length === 0 ? (
          <p>{t.gatePassed}</p>
        ) : (
          <>
            <p>{t.gateFailing}</p>
            <ul className="list-disc pl-5">
              {failing.map((rule) => (
                <li key={rule.key}>
                  {ruleLabels[rule.key] ?? rule.key}
                  {detailOf(rule) && <span> — {detailOf(rule)}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      {copy && (
        <section
          aria-label={`${t.preview} ${column.name}`}
          className="mt-3 border-t border-line pt-3"
        >
          <h4 className="text-ink-2">{t.preview}</h4>
          <p className="font-head text-ink">{copy.title}</p>
          <p className="text-ink">{copy.summary}</p>
          <p className="text-ink">{copy.whyItMatters}</p>
          <p className="text-ink">{copy.whatToDo}</p>
        </section>
      )}
    </section>
  );
}
