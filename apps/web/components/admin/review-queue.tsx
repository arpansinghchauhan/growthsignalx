'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import hi from '../../i18n/hi.json';
import type { AdminPage, ReviewQueueItem } from '../../lib/admin-api';
import { fill } from '../../lib/ui-text';
import { useAuth } from './auth-provider';

const t = hi.admin.review;
const PAGE_SIZE = 20;
const TYPES = [
  'benefit',
  'opportunity',
  'deadline',
  'price_change',
  'alert',
  'land',
  'project_progress',
  'court_order',
  'civic_notice',
] as const;
const buttonClass = 'rounded-ctl border border-line px-3 py-1 text-ink disabled:opacity-60';

function age(iso: string): string {
  const hours = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 3_600_000));
  return hours < 48 ? fill(t.hours, { n: hours }) : fill(t.days, { n: Math.floor(hours / 24) });
}

/** `/admin/queue` (Feature005 §10): what waits for review, most urgent first. */
export function ReviewQueue() {
  const { authedCall } = useAuth();
  const [page, setPage] = useState(1);
  const [contentType, setContentType] = useState('');
  const [mine, setMine] = useState(false);
  const [risk, setRisk] = useState(false);
  const [data, setData] = useState<AdminPage<ReviewQueueItem> | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    const query = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (contentType) query.set('contentType', contentType);
    if (mine) query.set('mine', 'true');
    if (risk) query.set('hasPersonalDataRisk', 'true');
    authedCall<AdminPage<ReviewQueueItem>>(`/admin/review/queue?${query}`)
      .then((result) => {
        if (!current) return;
        setData(result);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [authedCall, page, contentType, mine, risk]);

  const filter = (change: () => void) => {
    change();
    setPage(1);
  };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <section>
      <h1 className="font-head text-[28px] text-ink">{t.queueTitle}</h1>
      <div className="mt-3 flex flex-wrap items-center gap-4 text-ink">
        <select
          aria-label={t.type}
          className="rounded-ctl border border-line bg-surface px-2 py-1"
          value={contentType}
          onChange={(event) => filter(() => setContentType(event.target.value))}
        >
          <option value="">{t.allTypes}</option>
          {TYPES.map((type) => (
            <option key={type} value={type}>
              {type}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={mine} onChange={() => filter(() => setMine(!mine))} />
          {t.mine}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={risk} onChange={() => filter(() => setRisk(!risk))} />
          {t.risk}
        </label>
      </div>
      {failed && (
        <p role="alert" className="mt-4 text-ink-2">
          {t.loadFailed}
        </p>
      )}
      {!data && !failed && <p className="mt-4 text-ink-2">{hi.admin.loading}</p>}
      {data && data.items.length === 0 && <p className="mt-4 text-ink-2">{t.empty}</p>}
      {data && data.items.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table aria-label={t.table} className="w-full text-left">
            <thead className="text-ink-2">
              <tr>
                {(
                  ['lane', 'score', 'type', 'titleColumn', 'source', 'age', 'lockOwner'] as const
                ).map((column) => (
                  <th key={column} scope="col" className="border-b border-line px-2 py-2">
                    {t[column]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id} className="border-b border-line align-top">
                  <td className="px-2 py-2 text-ink">{item.urgencyLane}</td>
                  <td className="px-2 py-2 text-ink-2">{item.attentionScore}</td>
                  <td className="px-2 py-2 text-ink-2">{item.contentType}</td>
                  <td className="px-2 py-2">
                    <Link href={`/admin/review/${item.id}`} className="text-ink underline">
                      {item.titleHi}
                    </Link>
                  </td>
                  <td className="px-2 py-2 text-ink-2">{item.sourceName}</td>
                  <td className="px-2 py-2 text-ink-2">{age(item.createdAt)}</td>
                  <td className="px-2 py-2 text-ink-2">
                    {item.lock ? (item.lock.mine ? t.you : item.lock.name) : ''}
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
            {t.page} {page} / {pages}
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
