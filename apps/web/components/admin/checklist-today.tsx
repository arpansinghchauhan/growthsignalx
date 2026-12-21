'use client';

import { useCallback, useEffect, useState } from 'react';
import hi from '../../i18n/hi.json';
import { ApiError } from '../../lib/admin-api';
import { useAuth } from './auth-provider';

const t = hi.admin.checklist;
const errors: Record<string, string> = hi.admin.errors;

const messageFor = (error: unknown): string =>
  errors[error instanceof ApiError ? error.code : 'UNKNOWN'] ?? hi.admin.errors.UNKNOWN;

interface Line {
  id: string;
  labelHi: string;
  labelEn: string;
  url: string | null;
  frequency: 'daily' | 'weekly';
  today: { tickedAt: string } | null;
  lastTickedOn: string | null;
  overdue: boolean;
}

/** `/admin/checklist` (Feature005 §10): today's list with tick boxes; overdue lines highlighted. */
export function ChecklistToday() {
  const { authedCall } = useAuth();
  const [data, setData] = useState<{ date: string; items: Line[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await authedCall<{ date: string; items: Line[] }>('/admin/checklist/today'));
      setError(null);
    } catch (failure) {
      setError(messageFor(failure));
    }
  }, [authedCall]);

  useEffect(() => {
    void load();
  }, [load]);

  async function tick(line: Line) {
    setBusy(line.id);
    try {
      await authedCall(`/admin/checklist/${line.id}/tick`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await load();
    } catch (failure) {
      setError(messageFor(failure));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="max-w-2xl text-ink">
      <h1 className="font-head text-[20px]">{t.title}</h1>
      {error && (
        <p role="alert" className="mt-2">
          {error}
        </p>
      )}
      {!data && !error && <p className="mt-2 text-ink-2">{hi.admin.loading}</p>}
      {data && (
        <>
          <p className="text-ink-2">{data.date}</p>
          {data.items.length === 0 && <p className="mt-2">{t.empty}</p>}
          <ul className="mt-3 space-y-2">
            {data.items.map((line) => (
              <li
                key={line.id}
                className={`rounded-card border p-3 ${line.overdue ? 'border-ink' : 'border-line'}`}
              >
                <label className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    checked={line.today !== null}
                    // A tick is a record of what was done: it cannot be taken back.
                    disabled={line.today !== null || busy === line.id}
                    onChange={() => void tick(line)}
                  />
                  <span>
                    <span className="block">{line.labelHi}</span>
                    <span className="block text-ink-2">
                      {line.labelEn} · {t.frequency[line.frequency]}
                    </span>
                    {line.overdue && (
                      <strong className="block">
                        {t.overdue}
                        {line.lastTickedOn ? ` (${t.last}: ${line.lastTickedOn})` : ''}
                      </strong>
                    )}
                  </span>
                </label>
                {line.url && (
                  <a
                    href={line.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {t.open}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
