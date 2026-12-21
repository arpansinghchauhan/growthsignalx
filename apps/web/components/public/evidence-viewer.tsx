'use client';

import { useState } from 'react';
import { fill, ui } from '../../lib/ui-text';
import { Skeleton } from '../ui/states';

export interface SavedPage {
  src: string;
}

/**
 * In-page viewer for our saved copy: page images, one at a time. The caller hides the whole viewer for a PII-flagged
 * document (SourceBox does); pages are images, never text (ADR-0005).
 */
export function EvidenceViewer({ pages }: { pages: SavedPage[] }) {
  const [index, setIndex] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  if (pages.length === 0)
    return (
      <p className="rounded-ctl border border-line bg-surface p-4 text-ink-2">{ui.viewer.empty}</p>
    );

  const go = (next: number) => {
    setIndex(next);
    setStatus('loading');
  };
  const page = pages[index]!;
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <h3 className="font-head text-[20px] font-semibold text-ink">{ui.viewer.title}</h3>
      <div className="mt-3 min-h-40">
        {status === 'loading' ? (
          <div role="status" aria-label={ui.viewer.loading}>
            <Skeleton className="h-64 w-full" />
          </div>
        ) : null}
        {status === 'error' ? (
          <p role="alert" className="text-alert">
            {ui.viewer.error}
          </p>
        ) : null}
        <img
          src={page.src}
          alt={fill(ui.viewer.pageAlt, { n: index + 1 })}
          lang="hi"
          className={status === 'ready' ? 'w-full' : 'hidden'}
          onLoad={() => setStatus('ready')}
          onError={() => setStatus('error')}
        />
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={index === 0}
          onClick={() => go(index - 1)}
          className="min-h-11 rounded-ctl border border-line px-4 font-semibold text-ink disabled:text-ink-2"
        >
          {ui.viewer.prev}
        </button>
        <span className="tabular text-[14px] font-medium text-ink-2">
          {fill(ui.viewer.page, { n: index + 1, total: pages.length })}
        </span>
        <button
          type="button"
          disabled={index === pages.length - 1}
          onClick={() => go(index + 1)}
          className="min-h-11 rounded-ctl border border-line px-4 font-semibold text-ink disabled:text-ink-2"
        >
          {ui.viewer.next}
        </button>
      </div>
    </div>
  );
}
