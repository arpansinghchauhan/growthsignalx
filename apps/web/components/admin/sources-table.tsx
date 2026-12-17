'use client';

import { useCallback, useEffect, useState } from 'react';
import hi from '../../i18n/hi.json';
import {
  ApiError,
  type AdminPage,
  type AdminSource,
  type RunSourceResult,
} from '../../lib/admin-api';
import { useAuth } from './auth-provider';

const t = hi.admin.sources;
const errors: Record<string, string> = hi.admin.errors;
const statusLabels: Record<string, string> = t.statuses;
const PAGE_SIZE = 20;

const messageFor = (error: unknown): string =>
  errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? hi.admin.errors.UNKNOWN;

/** An instant shown in IST, the time zone the schedules are written in. */
const when = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleString('hi-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : t.never;

const buttonClass = 'rounded-ctl border border-line px-3 py-1 text-ink disabled:opacity-60';
const badgeClass: Record<AdminSource['status'], string> = {
  active: 'border-line text-ink',
  paused: 'border-line text-ink-2',
  unavailable: 'border-line text-ink-2 italic',
};
const BY_HAND = new Set(['manual', 'offline']);

/** `/admin/sources` (Feature003 §10): every source, with Run now and Pause/Resume. */
export function SourcesTable() {
  const { authedCall, user } = useAuth();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AdminPage<AdminSource> | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(
        await authedCall<AdminPage<AdminSource>>(`/admin/sources?page=${page}&limit=${PAGE_SIZE}`),
      );
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [authedCall, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const canRun = user?.role === 'admin' || user?.role === 'editor';
  const canPause = user?.role === 'admin';

  async function act(source: AdminSource, kind: 'run' | 'pause' | 'resume') {
    setBusy(source.key);
    setNotice(null);
    try {
      if (kind === 'run') {
        const result = await authedCall<RunSourceResult>(`/admin/sources/${source.key}/run`, {
          method: 'POST',
        });
        setNotice({ text: result.queued ? t.queued : t.alreadyQueued, error: false });
      } else {
        await authedCall(`/admin/sources/${source.key}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: kind === 'pause' ? 'paused' : 'active' }),
        });
        setNotice({ text: t.updated, error: false });
      }
      await load();
    } catch (error) {
      setNotice({ text: messageFor(error), error: true });
    } finally {
      setBusy(null);
    }
  }

  if (failed && !data) {
    return (
      <p role="alert" className="text-ink-2">
        {t.loadFailed}
      </p>
    );
  }
  if (!data) return <p className="text-ink-2">{hi.admin.loading}</p>;

  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return (
    <section>
      <h1 className="font-head text-[28px] text-ink">{t.title}</h1>
      <p
        role={notice?.error ? 'alert' : 'status'}
        className={notice?.error ? 'mt-2 text-ink' : 'mt-2 text-ink-2'}
      >
        {notice?.text ?? ''}
      </p>
      {data.items.length === 0 ? (
        <p className="mt-4 text-ink-2">{t.empty}</p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table aria-label={t.table} className="w-full text-left">
            <thead className="text-ink-2">
              <tr>
                {(
                  [
                    'key',
                    'name',
                    'tier',
                    'priority',
                    'status',
                    'lastSuccess',
                    'lastNew',
                    'failures',
                    'actions',
                  ] as const
                ).map((column) => (
                  <th key={column} scope="col" className="border-b border-line px-2 py-2">
                    {t[column]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((source) => (
                <tr key={source.key} className="border-b border-line align-top">
                  <th scope="row" className="px-2 py-2 font-normal text-ink">
                    {source.key}
                  </th>
                  <td className="px-2 py-2 text-ink">{source.name}</td>
                  <td className="px-2 py-2 text-ink-2">{source.tier}</td>
                  <td className="px-2 py-2 text-ink-2">{source.priority}</td>
                  <td className="px-2 py-2">
                    <span className={`rounded-ctl border px-2 py-0.5 ${badgeClass[source.status]}`}>
                      {statusLabels[source.status] ?? source.status}
                    </span>
                  </td>
                  <td className="px-2 py-2 text-ink-2">{when(source.lastSuccessAt)}</td>
                  <td className="px-2 py-2 text-ink-2">{when(source.lastNewItemAt)}</td>
                  <td className="px-2 py-2 text-ink-2">{source.consecutiveFailures}</td>
                  <td className="px-2 py-2">
                    <div className="flex flex-wrap gap-2">
                      {canRun && (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={busy !== null || BY_HAND.has(source.method)}
                          onClick={() => void act(source, 'run')}
                        >
                          {t.runNow}
                        </button>
                      )}
                      {canPause && (
                        <button
                          type="button"
                          className={buttonClass}
                          disabled={busy !== null}
                          onClick={() =>
                            void act(source, source.status !== 'active' ? 'resume' : 'pause')
                          }
                        >
                          {source.status !== 'active' ? t.resume : t.pause}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-ink-2">
          <button
            type="button"
            className={buttonClass}
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            {t.previous}
          </button>
          <span>
            {t.page} {data.page} / {pages}
          </span>
          <button
            type="button"
            className={buttonClass}
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            {t.next}
          </button>
        </div>
      )}
    </section>
  );
}
