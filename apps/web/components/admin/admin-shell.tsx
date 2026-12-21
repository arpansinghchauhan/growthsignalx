'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import hi from '../../i18n/hi.json';
import { useAuth } from './auth-provider';
import { useCriticalAlert } from './use-critical-alert';

const NAV = ['queue', 'intake', 'checklist', 'sources', 'health', 'users'] as const;
/** Pages that exist so far; the other entries are placeholders. */
const PAGES: Partial<Record<(typeof NAV)[number], string>> = {
  queue: '/admin/queue',
  intake: '/admin/intake',
  checklist: '/admin/checklist',
  sources: '/admin/sources',
  health: '/admin/health',
};
const t = hi.admin;

/** The signed-in frame: nav placeholder and sign-out. Sends everyone else to the login page. */
export function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status, user, signOut } = useAuth();
  const allowed = status === 'signedIn' && user !== null && !user.mustChangePassword;
  const critical = useCriticalAlert(allowed);

  useEffect(() => {
    if (status !== 'loading' && status !== 'unavailable' && !allowed)
      router.replace('/admin/login');
  }, [status, allowed, router]);

  if (status === 'unavailable') {
    return (
      <div role="alert" className="p-6 text-ink-2">
        <p>{t.shell.unreachable}</p>
        <button
          type="button"
          className="mt-3 rounded-ctl border border-line px-3 py-1 text-ink"
          onClick={() => window.location.reload()}
        >
          {t.shell.retry}
        </button>
      </div>
    );
  }
  if (!allowed) return <p className="p-6 text-ink-2">{t.loading}</p>;

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-line bg-surface px-4 py-3">
        <span className="font-head text-[20px] text-ink">{t.title}</span>
        <div className="flex items-center gap-4">
          <span className="text-ink-2">{user.name}</span>
          <button
            type="button"
            className="rounded-ctl border border-line px-3 py-1 text-ink"
            onClick={() => void signOut().then(() => router.replace('/admin/login'))}
          >
            {t.shell.signOut}
          </button>
        </div>
      </header>
      <div className="flex">
        <nav aria-label={t.shell.nav} className="w-48 border-r border-line bg-surface p-4">
          <ul className="space-y-2 text-ink-2">
            {NAV.map((key) => (
              <li key={key}>
                {PAGES[key] ? (
                  <Link href={PAGES[key]} className="text-ink underline">
                    {t.nav[key]}
                  </Link>
                ) : (
                  t.nav[key]
                )}
                {key === 'health' && critical && (
                  <span className="ml-2 inline-block h-2 w-2 rounded-chip bg-alert">
                    <span className="sr-only">{t.health.criticalOpenNav}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
