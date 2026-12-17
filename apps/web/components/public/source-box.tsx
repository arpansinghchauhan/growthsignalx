'use client';

import { useState } from 'react';
import { ui } from '../../lib/ui-text';
import { EvidenceViewer, type SavedPage } from './evidence-viewer';

export interface SourceBoxData {
  department: string;
  documentTitle: string;
  /** Preformatted dates (Hindi long date). */
  documentDate: string;
  verifiedOn: string;
  officialUrl: string;
  /** Saved page images. Omitted when there is no copy. */
  savedPages?: SavedPage[];
  /** A PII-flagged document never shows its saved copy (Feature004). */
  piiFlagged?: boolean;
}

export function SourceBox({ source }: { source: SourceBoxData }) {
  const [showCopy, setShowCopy] = useState(false);
  const canShowCopy = !source.piiFlagged && (source.savedPages?.length ?? 0) > 0;
  const rows: [string, string][] = [
    [ui.source.department, source.department],
    [ui.source.document, source.documentTitle],
    [ui.source.documentDate, source.documentDate],
    [ui.source.verifiedOn, source.verifiedOn],
  ];
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-card">
      <h2 className="font-head text-[20px] font-semibold text-ink md:text-[24px]">
        {ui.source.title}
      </h2>
      <dl className="mt-3 grid gap-2">
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[14px] font-medium text-ink-2">{label}</dt>
            <dd className="tabular text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 flex flex-wrap gap-3">
        <a
          href={source.officialUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center rounded-ctl bg-primary px-5 font-semibold text-primary-ink"
        >
          {ui.source.officialLink}
        </a>
        {canShowCopy ? (
          <button
            type="button"
            aria-expanded={showCopy}
            onClick={() => setShowCopy((v) => !v)}
            className="min-h-11 rounded-ctl border border-primary px-5 font-semibold text-primary"
          >
            {showCopy ? ui.source.hideCopy : ui.source.savedCopy}
          </button>
        ) : null}
      </div>
      {!canShowCopy && !source.piiFlagged ? (
        <p className="mt-3 text-[14px] font-medium text-ink-2">{ui.source.noCopy}</p>
      ) : null}
      {canShowCopy && showCopy ? (
        <div className="mt-4">
          <EvidenceViewer pages={source.savedPages ?? []} />
        </div>
      ) : null}
    </section>
  );
}
