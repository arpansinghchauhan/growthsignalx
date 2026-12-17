import type { ReactNode } from 'react';
import { ui } from '../../lib/ui-text';

/** Skeleton block (no spinners on content, Feature006 §5.11). */
export function Skeleton({ className = '' }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-ctl bg-line ${className}`} />;
}

export function EmptyState({
  title = ui.empty.title,
  body = ui.empty.body,
  actionHref = '/yojana',
  actionLabel = ui.empty.all,
}: {
  title?: string;
  body?: string;
  actionHref?: string;
  actionLabel?: string;
}) {
  return (
    <section className="rounded-card border border-line bg-surface p-6 text-center shadow-card">
      <h2 className="font-head text-[20px] font-semibold text-ink md:text-[24px]">{title}</h2>
      <p className="mt-2 text-ink-2">{body}</p>
      <a
        href={actionHref}
        className="mt-4 inline-flex min-h-11 items-center rounded-ctl bg-primary px-5 font-semibold text-primary-ink"
      >
        {actionLabel}
      </a>
    </section>
  );
}

export function ErrorState({
  title = ui.error.title,
  body = ui.error.body,
  onRetry,
}: {
  title?: string;
  body?: string;
  onRetry?: () => void;
}) {
  return (
    <section role="alert" className="rounded-card border border-alert bg-alert-bg p-6 shadow-card">
      <h2 className="font-head text-[20px] font-semibold text-ink">{title}</h2>
      <p className="mt-2 text-ink">{body}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 min-h-11 rounded-ctl border border-ink px-5 font-semibold text-ink"
        >
          {ui.common.retry}
        </button>
      ) : null}
    </section>
  );
}

/** Shared frame for a list component's loading, empty, error and ready states. */
export type LoadState = 'loading' | 'empty' | 'error' | 'ready';

export function StateFrame({
  state,
  skeleton,
  children,
  onRetry,
  empty,
}: {
  state: LoadState;
  skeleton: ReactNode;
  children: ReactNode;
  onRetry?: () => void;
  empty?: ReactNode;
}) {
  if (state === 'loading')
    return (
      <div role="status" aria-busy="true" aria-label={ui.common.loading}>
        {skeleton}
      </div>
    );
  if (state === 'error') return <ErrorState onRetry={onRetry} />;
  if (state === 'empty') return <>{empty ?? <EmptyState />}</>;
  return <>{children}</>;
}
