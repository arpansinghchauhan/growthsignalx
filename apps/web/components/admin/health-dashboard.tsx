'use client';

import { useCallback, useEffect, useState } from 'react';
import hi from '../../i18n/hi.json';
import type { AdminPage, HealthAlert, HealthSummary } from '../../lib/admin-api';
import { useAuth } from './auth-provider';
import { ALERTS_CHANGED } from './use-critical-alert';

const t = hi.admin.health;
const statusLabels: Record<string, string> = hi.admin.sources.statuses;
/** The API's largest page: unresolved alerts are one per problem, so this holds them all. */
const LIMIT = 100;

/** An instant shown in IST. */
const when = (iso: string | null): string =>
  iso
    ? new Date(iso).toLocaleString('hi-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : t.never;

/** `/admin/health` (Feature007 §8): tiles, open alerts and the health of every source. */
export function HealthDashboard() {
  const { authedCall, user } = useAuth();
  const [city, setCity] = useState('');
  const [summary, setSummary] = useState<HealthSummary | null>(null);
  const [alerts, setAlerts] = useState<HealthAlert[]>([]);
  const [failed, setFailed] = useState(false);
  const [ackFailed, setAckFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const scope = city ? `city=${city}` : '';
    const list = (status: string) =>
      authedCall<AdminPage<HealthAlert>>(
        `/admin/health/alerts?status=${status}&limit=${LIMIT}${scope && `&${scope}`}`,
      );
    try {
      const [next, open, acknowledged] = await Promise.all([
        authedCall<HealthSummary>(`/admin/health/summary${scope && `?${scope}`}`),
        list('open'),
        list('acknowledged'),
      ]);
      setSummary(next);
      // Critical first; within a severity the API's newest first.
      setAlerts(
        [...open.items, ...acknowledged.items].sort(
          (a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'),
        ),
      );
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [authedCall, city]);

  useEffect(() => {
    void load();
  }, [load]);

  async function acknowledge(id: string) {
    setBusy(id);
    setAckFailed(false);
    try {
      await authedCall(`/admin/health/alerts/${id}/ack`, { method: 'POST' });
      window.dispatchEvent(new Event(ALERTS_CHANGED));
    } catch {
      setAckFailed(true);
    }
    await load();
    setBusy(null);
  }

  if (failed && !summary) {
    return (
      <p role="alert" className="text-ink-2">
        {t.loadFailed}
      </p>
    );
  }
  if (!summary) return <p className="text-ink-2">{hi.admin.loading}</p>;

  const canAck = user?.role === 'admin' || user?.role === 'editor';
  const { fastWaitMinutes } = summary.review;
  const tiles = [
    [t.criticalOpen, String(summary.alerts.critical)],
    [t.warningOpen, String(summary.alerts.warning)],
    [t.queueDepth, String(summary.queueDepth)],
    [
      t.fastWait,
      fastWaitMinutes === null ? t.none : t.minutes.replace('{count}', String(fastWaitMinutes)),
    ],
  ];

  return (
    <section>
      <h1 className="font-head text-[28px] text-ink">{t.title}</h1>
      {failed && (
        <p role="alert" className="mt-2 text-ink">
          {t.loadFailed}
        </p>
      )}
      <label className="mt-3 flex items-center gap-2 text-ink-2">
        {t.city}
        <select
          className="min-h-11 rounded-ctl border border-line bg-surface px-3 text-ink"
          value={city}
          onChange={(event) => setCity(event.target.value)}
        >
          <option value="">{t.allCities}</option>
          {summary.cities.map((option) => (
            <option key={option.id} value={option.id}>
              {option.nameHi}
            </option>
          ))}
        </select>
      </label>

      <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-card border border-line bg-surface p-4">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-head text-[28px] text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <h2 className="mt-6 font-head text-[20px] text-ink">{t.alertsTitle}</h2>
      {ackFailed && (
        <p role="alert" className="mt-2 text-ink">
          {t.acknowledgeFailed}
        </p>
      )}
      {alerts.length === 0 ? (
        <p className="mt-2 text-ink-2">{t.noAlerts}</p>
      ) : (
        <ul aria-label={t.alertsTitle} className="mt-2 space-y-2">
          {alerts.map((alert) => (
            <li
              key={alert.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface p-3"
            >
              <div>
                <span
                  className={`mr-2 rounded-chip px-2 py-0.5 ${
                    alert.severity === 'critical'
                      ? 'bg-alert-bg text-alert'
                      : 'bg-closing-bg text-closing'
                  }`}
                >
                  {t[alert.severity]}
                </span>
                <span className="text-ink">{alert.message}</span>
                <p className="text-ink-2">
                  {when(alert.lastSeenAt)} · {t.seen.replace('{count}', String(alert.occurrences))}
                </p>
              </div>
              {alert.status === 'acknowledged' ? (
                <span className="text-ink-2">{t.acknowledged}</span>
              ) : (
                canAck && (
                  <button
                    type="button"
                    className="min-h-11 rounded-ctl border border-line px-4 text-ink disabled:opacity-60"
                    disabled={busy !== null}
                    onClick={() => void acknowledge(alert.id)}
                  >
                    {t.acknowledge}
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}

      <h2 className="mt-6 font-head text-[20px] text-ink">{t.sourcesTitle}</h2>
      <div className="mt-2 overflow-x-auto">
        <table aria-label={t.sourcesTable} className="w-full text-left">
          <thead className="text-ink-2">
            <tr>
              {(['name', 'status', 'lastSuccess', 'lastNew', 'failures'] as const).map((column) => (
                <th key={column} scope="col" className="border-b border-line px-2 py-2">
                  {t[column]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {summary.sources.map((source) => (
              <tr key={source.key} className="border-b border-line align-top">
                <th scope="row" className="px-2 py-2 font-normal text-ink">
                  {source.name}
                </th>
                <td className="px-2 py-2 text-ink">
                  {statusLabels[source.status] ?? source.status}
                </td>
                <td className="px-2 py-2 text-ink-2">{when(source.lastSuccessAt)}</td>
                <td className="px-2 py-2 text-ink-2">{when(source.lastNewItemAt)}</td>
                <td className="px-2 py-2 text-ink-2">{source.failures}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
