import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { istDate, istHour } from '../../../shared/utils/dates';
import { FetchService } from '../services/fetch.service';

export interface FetchJobData {
  sourceKey: string;
  /** The hour this run belongs to, `YYYY-MM-DDTHH` in IST: see `fetchSlot`. */
  slot: string;
  trigger: 'scheduled' | 'manual';
}

/** The hour a run belongs to. Two requests in one hour for one source are one run. */
export function fetchSlot(instant: Date): string {
  return `${istDate(instant)}T${String(istHour(instant)).padStart(2, '0')}`;
}

/** `collection.fetch` (Feature003 §5): one source, one run. */
@Injectable()
export class FetchJob extends BaseJob<FetchJobData> {
  readonly name = 'collection.fetch';
  // Collection errors are recorded, not thrown, so a retry only follows our own failures.
  readonly retry: RetryPolicy = { retryLimit: 2, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly fetches: FetchService) {
    super();
  }

  idempotencyKey({ sourceKey, slot, trigger }: FetchJobData): string {
    // A manual run is its own work: it must not be swallowed by the scheduled run of that hour.
    return trigger === 'manual' ? `${sourceKey}:${slot}:manual` : `${sourceKey}:${slot}`;
  }

  async handle({ sourceKey, trigger }: FetchJobData): Promise<void> {
    await this.fetches.run({ sourceKey, trigger });
  }
}
