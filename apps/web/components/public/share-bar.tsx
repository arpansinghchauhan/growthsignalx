'use client';

import { useState } from 'react';
import { fill, ui } from '../../lib/ui-text';

export interface ShareData {
  title: string;
  benefit: string;
  lastDate: string;
  url: string;
}

/** Builds the WhatsApp link: title, one-line benefit, last date and the page URL (Feature006 flow 5). */
export function whatsappUrl(share: ShareData): string {
  return `https://wa.me/?text=${encodeURIComponent(fill(ui.share.text, share as unknown as Record<string, string>))}`;
}

export function ShareBar({ share }: { share: ShareData }) {
  const [toast, setToast] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(share.url);
      setToast(ui.share.copied);
    } catch {
      setToast(ui.share.copyFailed);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-3" role="group" aria-label={ui.share.label}>
      <a
        href={whatsappUrl(share)}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center rounded-ctl bg-primary px-5 font-semibold text-primary-ink"
      >
        {ui.share.whatsapp}
      </a>
      <button
        type="button"
        onClick={copy}
        className="min-h-11 rounded-ctl border border-primary px-5 font-semibold text-primary"
      >
        {ui.share.copy}
      </button>
      <span role="status" className="text-[14px] font-medium text-ink-2">
        {toast}
      </span>
    </div>
  );
}
