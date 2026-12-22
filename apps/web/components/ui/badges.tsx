import { daysBetween, fill, ui } from '../../lib/ui-text';

export type RecordStatus = 'open' | 'closing' | 'closed';

const STATUS_CLASS: Record<RecordStatus, string> = {
  open: 'bg-open-bg text-open',
  closing: 'bg-closing-bg text-closing',
  closed: 'bg-closed-bg text-closed',
};

// Status is never colour alone: a word, an icon and the colour (Feature006 §5.2).
const STATUS_ICON: Record<RecordStatus, string> = { open: '●', closing: '▲', closed: '■' };

export function StatusBadge({ status }: { status: RecordStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-chip px-3 py-1 text-[14px] font-medium ${STATUS_CLASS[status]}`}
    >
      <span aria-hidden="true">{STATUS_ICON[status]}</span>
      {ui.status[status]}
    </span>
  );
}

/** Status for a number of days left: negative = closed, 0..3 = closing soon. */
export function statusForDays(daysLeft: number): RecordStatus {
  if (daysLeft < 0) return 'closed';
  return daysLeft <= 3 ? 'closing' : 'open';
}

export function deadlineLabel(daysLeft: number): string {
  if (daysLeft < 0) return ui.deadline.closed;
  if (daysLeft === 0) return ui.deadline.today;
  if (daysLeft === 1) return ui.deadline.leftOne;
  return fill(ui.deadline.left, { n: daysLeft });
}

export function DeadlineChip({ daysLeft }: { daysLeft: number }) {
  const status = statusForDays(daysLeft);
  const tone = status === 'open' ? 'bg-primary-soft text-ink' : STATUS_CLASS[status];
  return (
    <span
      className={`tabular inline-flex items-center gap-1 rounded-chip px-3 py-1 text-[14px] font-medium ${tone}`}
    >
      <span aria-hidden="true">⏱</span>
      {deadlineLabel(daysLeft)}
    </span>
  );
}

/** Convenience for pages that hold dates, not day counts. */
export function daysLeftFrom(today: string, lastDate: string): number {
  return daysBetween(today, lastDate);
}
