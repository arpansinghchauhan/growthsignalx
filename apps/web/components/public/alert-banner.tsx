'use client';

import { useState } from 'react';
import { fill, ui } from '../../lib/ui-text';

export interface AlertData {
  id: string;
  title: string;
  area: string;
  window: string;
  department: string;
}

/** Disruption alerts only. Dismissal lasts for the session (state, not storage). */
export function AlertBanner({ alert }: { alert: AlertData }) {
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <section
      role="alert"
      aria-label={ui.alert.label}
      className="flex items-start gap-3 rounded-card border border-alert bg-alert-bg p-4 text-ink"
    >
      <span aria-hidden="true" className="text-alert">
        ⚠
      </span>
      <div className="flex-1">
        <h2 className="font-head text-[20px] font-semibold">{alert.title}</h2>
        <p className="text-[14px] font-medium">
          {ui.alert.area}: {alert.area} · {ui.alert.window}: {alert.window} ·{' '}
          {fill(ui.card.source, { dept: alert.department })}
        </p>
      </div>
      <button
        type="button"
        aria-label={ui.alert.dismiss}
        onClick={() => setOpen(false)}
        className="min-h-11 min-w-11 rounded-ctl font-semibold text-ink"
      >
        ✕
      </button>
    </section>
  );
}
