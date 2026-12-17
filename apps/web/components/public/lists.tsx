'use client';

import { useState } from 'react';
import { ui } from '../../lib/ui-text';

const H2 = 'font-head text-[20px] font-semibold text-ink md:text-[24px]';

export function EligibilityList({ items }: { items: string[] }) {
  return (
    <section>
      <h2 className={H2}>{ui.eligibility.title}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-ink-2">{ui.eligibility.empty}</p>
      ) : (
        <>
          <p className="mt-2 font-semibold text-ink">{ui.eligibility.intro}</p>
          <ul className="mt-2 grid gap-2">
            {items.map((item) => (
              <li key={item} className="flex gap-2 text-ink">
                <span aria-hidden="true" className="text-open">
                  ✓
                </span>
                {item}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function DocumentsList({ items }: { items: string[] }) {
  return (
    <section>
      <h2 className={H2}>{ui.documents.title}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-ink-2">{ui.documents.empty}</p>
      ) : (
        <>
          <ul className="mt-2 grid gap-2">
            {items.map((item) => (
              <li key={item} className="flex gap-2 text-ink">
                <span aria-hidden="true">☐</span>
                {item}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => window.print()}
            className="mt-3 min-h-11 rounded-ctl border border-line px-5 font-semibold text-ink print:hidden"
          >
            {ui.documents.print}
          </button>
        </>
      )}
    </section>
  );
}

export interface HowToApplyData {
  online: string[];
  /** Local office or camp steps, with an address. */
  offline: { steps: string[]; address?: string };
}

export function HowToApply({ how }: { how: HowToApplyData }) {
  const [tab, setTab] = useState<'online' | 'offline'>('online');
  const steps = tab === 'online' ? how.online : how.offline.steps;
  return (
    <section>
      <h2 className={H2}>{ui.how.title}</h2>
      <div role="tablist" aria-label={ui.how.title} className="mt-2 flex gap-2">
        {(['online', 'offline'] as const).map((key) => (
          <button
            key={key}
            role="tab"
            type="button"
            id={`how-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="how-panel"
            onClick={() => setTab(key)}
            className={`min-h-11 rounded-chip px-5 font-semibold ${
              tab === key ? 'bg-primary text-primary-ink' : 'bg-primary-soft text-ink'
            }`}
          >
            {ui.how[key]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="how-panel" aria-labelledby={`how-tab-${tab}`} className="mt-3">
        {steps.length === 0 ? (
          <p className="text-ink-2">{ui.how.empty}</p>
        ) : (
          <ol className="grid list-decimal gap-2 pl-6 text-ink">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {tab === 'offline' && how.offline.address ? (
          <p className="mt-3 text-ink">
            <span className="font-semibold">{ui.how.address}: </span>
            {how.offline.address}
          </p>
        ) : null}
      </div>
    </section>
  );
}
