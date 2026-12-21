import { ui, fill } from '../../lib/ui-text';
import { DeadlineChip } from '../ui/badges';
import { Skeleton } from '../ui/states';

export type RecordType = 'scheme' | 'opportunity' | 'deadline' | 'alert' | 'priceChange';

export interface RecordCardData {
  id: string;
  href: string;
  type: RecordType;
  title: string;
  /** What the reader gets, one line. */
  benefit: string;
  /** Preformatted amount (for example ₹1,20,000); shown as a money badge when present. */
  amountLabel?: string;
  daysLeft?: number;
  area?: string;
  department: string;
  verified: boolean;
}

export function RecordCard({ record }: { record: RecordCardData }) {
  return (
    <article className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4 shadow-card">
      <span className="w-fit rounded-chip bg-primary-soft px-3 py-1 text-[14px] font-medium text-ink">
        {ui.type[record.type]}
      </span>
      <h3 className="line-clamp-2 font-head text-[20px] font-semibold leading-snug text-ink">
        <a href={record.href} className="underline-offset-4 hover:underline">
          {record.title}
        </a>
      </h3>
      <p className="line-clamp-1 text-ink">
        {record.amountLabel ? (
          <span className="tabular mr-2 rounded-chip bg-accent-soft px-2 py-0.5 font-semibold text-ink">
            {record.amountLabel}
          </span>
        ) : null}
        {record.benefit}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {record.daysLeft === undefined ? null : <DeadlineChip daysLeft={record.daysLeft} />}
        {record.area ? (
          <span className="text-[14px] font-medium text-ink-2">
            {fill(ui.card.area, { area: record.area })}
          </span>
        ) : null}
      </div>
      <p className="flex flex-wrap items-center gap-3 text-[14px] font-medium text-ink-2">
        <span>{fill(ui.card.source, { dept: record.department })}</span>
        {record.verified ? <span className="text-open">{ui.card.verifiedMark}</span> : null}
      </p>
    </article>
  );
}

export function RecordCardSkeleton() {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4 shadow-card">
      <Skeleton className="h-6 w-20" />
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-5 w-3/4" />
      <Skeleton className="h-5 w-1/2" />
    </div>
  );
}

/** Per-card error: the card slot stays, the rest of the list is unaffected. */
export function RecordCardError() {
  return (
    <div role="alert" className="rounded-card border border-alert bg-alert-bg p-4 text-ink">
      {ui.card.error}
    </div>
  );
}
