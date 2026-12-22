'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { HealthSummary } from '../../lib/admin-api';
import { useAuth } from './auth-provider';

const REFRESH_MS = 60_000;
/** Fired by the health page after it changes an alert. */
export const ALERTS_CHANGED = 'gsx:alerts-changed';

/** True while an unresolved critical alert exists (the red dot in the admin nav, Feature007 §8). */
export function useCriticalAlert(enabled: boolean): boolean {
  const { authedCall } = useAuth();
  const pathname = usePathname();
  const [critical, setCritical] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = async () => {
      try {
        const summary = await authedCall<HealthSummary>('/admin/health/summary');
        if (live) setCritical((summary?.alerts?.critical ?? 0) > 0);
      } catch {
        // The dot is a hint: a failed read leaves it as it is.
      }
    };
    void load();
    const timer = setInterval(() => void load(), REFRESH_MS);
    window.addEventListener(ALERTS_CHANGED, load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener(ALERTS_CHANGED, load);
    };
  }, [enabled, authedCall, pathname]);

  return critical;
}
