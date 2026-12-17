'use client';

import { useState } from 'react';
import { fill, ui } from '../../lib/ui-text';

export function CorrectionNotice({ date, historyHref }: { date: string; historyHref: string }) {
  return (
    <p className="rounded-ctl border border-line bg-primary-soft p-3 text-ink">
      {fill(ui.correction.text, { date })}{' '}
      <a href={historyHref} className="font-semibold text-primary underline">
        {ui.correction.history}
      </a>
    </p>
  );
}

/** The disclosure line every public page ends with. Brand and city names come from the caller, never from here. */
export function DisclosureFooter({ extra }: { extra?: string }) {
  return (
    <footer
      aria-label={ui.footer.label}
      className="border-t border-line py-6 text-[14px] text-ink-2"
    >
      <p>{ui.footer.text}</p>
      {extra ? <p className="mt-2">{extra}</p> : null}
    </footer>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/** Primary button plus the "you are going to a government website" sheet (flow 1, steps 5-7). */
export function ApplyButton({ url, label = ui.apply.go }: { url: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const domain = hostOf(url);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 rounded-ctl bg-primary px-6 font-semibold text-primary-ink"
      >
        {label}
      </button>
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="apply-title"
          className="fixed inset-x-0 bottom-0 rounded-t-card border border-line bg-surface p-6 shadow-card"
        >
          <h2 id="apply-title" className="font-head text-[20px] font-semibold text-ink">
            {ui.apply.interstitialTitle}
          </h2>
          <p className="mt-2 text-ink">
            {ui.apply.domain}: <span className="font-semibold">{domain}</span>
          </p>
          <p className="mt-2 font-semibold text-closing">{ui.apply.noFee}</p>
          <div className="mt-4 flex gap-3">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-11 items-center rounded-ctl bg-primary px-5 font-semibold text-primary-ink"
            >
              {ui.apply.continue}
            </a>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="min-h-11 rounded-ctl border border-line px-5 font-semibold text-ink"
            >
              {ui.apply.cancel}
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
