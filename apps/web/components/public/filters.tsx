'use client';

import { useMemo, useState } from 'react';
import { ui } from '../../lib/ui-text';
import { ErrorState, Skeleton } from '../ui/states';

export type Audience = keyof typeof ui.filters.audience;
export const AUDIENCES = Object.keys(ui.filters.audience) as Audience[];

/** Multi-select audience chips; the caller mirrors `selected` into the URL query. */
export function FilterChips({
  selected,
  onChange,
}: {
  selected: Audience[];
  onChange: (next: Audience[]) => void;
}) {
  const toggle = (a: Audience) =>
    onChange(selected.includes(a) ? selected.filter((x) => x !== a) : [...selected, a]);
  return (
    <div role="group" aria-label={ui.filters.label} className="flex gap-2 overflow-x-auto pb-1">
      <button
        type="button"
        aria-pressed={selected.length === 0}
        onClick={() => onChange([])}
        className={chip(selected.length === 0)}
      >
        {ui.filters.all}
      </button>
      {AUDIENCES.map((a) => (
        <button
          key={a}
          type="button"
          aria-pressed={selected.includes(a)}
          onClick={() => toggle(a)}
          className={chip(selected.includes(a))}
        >
          {ui.filters.audience[a]}
        </button>
      ))}
    </div>
  );
}

const chip = (on: boolean) =>
  `min-h-11 shrink-0 rounded-chip border px-4 font-medium ${
    on ? 'border-primary bg-primary-soft text-ink' : 'border-line bg-surface text-ink'
  }`;

export function SearchBox({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit?: () => void;
}) {
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
      className="flex gap-2"
    >
      <label className="flex-1">
        <span className="sr-only">{ui.search.label}</span>
        <input
          type="search"
          value={value}
          placeholder={ui.search.placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="min-h-11 w-full rounded-ctl border border-line bg-surface px-4 text-ink"
        />
      </label>
      <button
        type="submit"
        className="min-h-11 rounded-ctl bg-primary px-5 font-semibold text-primary-ink"
      >
        {ui.search.submit}
      </button>
    </form>
  );
}

export interface Area {
  id: string;
  name: string;
  nameLatin?: string;
  aliases?: string[];
}

/** True when the query matches the area's Hindi or English name or any alias (case-insensitive). */
export function areaMatches(area: Area, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [area.name, area.nameLatin ?? '', ...(area.aliases ?? [])].some((n) =>
    n.toLowerCase().includes(q),
  );
}

export function AreaPicker({
  areas,
  state = 'ready',
  selectedId,
  onSelect,
  onRetry,
}: {
  areas: Area[];
  state?: 'loading' | 'error' | 'ready';
  selectedId?: string;
  onSelect: (area: Area) => void;
  onRetry?: () => void;
}) {
  const [query, setQuery] = useState('');
  const shown = useMemo(() => areas.filter((a) => areaMatches(a, query)), [areas, query]);
  if (state === 'loading')
    return (
      <div role="status" aria-busy="true" aria-label={ui.area.loading}>
        <Skeleton className="h-11 w-full" />
      </div>
    );
  if (state === 'error') return <ErrorState body={ui.area.error} onRetry={onRetry} />;
  return (
    <div>
      <label className="block">
        <span className="font-semibold text-ink">{ui.area.search}</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="mt-1 min-h-11 w-full rounded-ctl border border-line bg-surface px-4 text-ink"
        />
      </label>
      {shown.length === 0 ? (
        <p className="mt-3 text-ink-2">{ui.area.empty}</p>
      ) : (
        <ul className="mt-3 grid gap-2">
          {shown.map((a) => (
            <li key={a.id}>
              <button
                type="button"
                aria-pressed={a.id === selectedId}
                onClick={() => onSelect(a)}
                className={chip(a.id === selectedId) + ' w-full text-left'}
              >
                {a.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
