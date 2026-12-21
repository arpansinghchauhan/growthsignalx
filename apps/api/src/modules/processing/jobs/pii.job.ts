import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { PiiFailedError, PiiIncompleteError, PiiService } from '../services/pii.service';

export interface PiiJobData {
  intakeItemId: string;
  /**
   * The record this check is for. With it, every producer (the drafted listener, the merge, the sweeper) shares ONE record-scoped
   * key, so two intake items of one record cannot queue the same work twice, and the service refuses the job if the item has been
   * relinked to another record. Optional only for jobs queued before it existed.
   */
  recordId?: string;
  /**
   * The record version this check is for (a re-check after a merge). Part of the key, so a check for a NEW version is never
   * suppressed by older work still queued or running; the older one is a no-op or fails its compare-and-set.
   */
  recordVersion?: number;
}

/** `processing.pii` (Feature004 §4): idempotent by (record, version), falling back to (intake item) for old payloads. */
@Injectable()
export class PiiJob extends BaseJob<PiiJobData> {
  readonly name = 'processing.pii';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly pii: PiiService) {
    super();
  }

  idempotencyKey({ intakeItemId, recordId, recordVersion }: PiiJobData): string {
    const scope = recordId ?? intakeItemId;
    return recordVersion === undefined ? `${scope}:pii` : `${scope}:pii:v${recordVersion}`;
  }

  /**
   * Attempt accounting, the terminal bound and the identity checks live in the service, atomically under the record lock; this only
   * decides whether the queue should retry. A terminal outcome (an incomplete check that cannot change, or attempts used up at this
   * version) ends the job: its state is durable on the intake items. A stale snapshot is contention and is retried.
   */
  async handle({ intakeItemId, recordId, recordVersion }: PiiJobData): Promise<void> {
    try {
      await this.pii.run(intakeItemId, { recordId, recordVersion });
    } catch (error) {
      if (error instanceof PiiIncompleteError || error instanceof PiiFailedError) {
        if (error.terminal) return;
        throw error instanceof PiiFailedError ? error.failure : error;
      }
      throw error;
    }
  }
}
