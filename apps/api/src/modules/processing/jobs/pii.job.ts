import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { PII_MAX_ATTEMPTS } from '../repositories/record-pipeline.repository';
import { PiiStaleSnapshotError } from '../repositories/record.repository';
import { PiiIncompleteError, PiiService } from '../services/pii.service';

export interface PiiJobData {
  intakeItemId: string;
  /**
   * The record version this check is for (a re-check after a merge). It is part of the idempotency key, so a check for a
   * NEW version is never suppressed by an older check that is still queued or running; the older one fails its
   * compare-and-set and retries on fresh data.
   */
  recordVersion?: number;
}

/** `processing.pii` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class PiiJob extends BaseJob<PiiJobData> {
  readonly name = 'processing.pii';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly pii: PiiService) {
    super();
  }

  idempotencyKey({ intakeItemId, recordVersion }: PiiJobData): string {
    return recordVersion === undefined
      ? `${intakeItemId}:pii`
      : `${intakeItemId}:pii:v${recordVersion}`;
  }

  /**
   * An obsolete or already-certified job is a no-op inside the service (no model call). A terminal outcome (an incomplete
   * check that cannot change, or attempts used up at this version) ends the job without a retry; its state is durable on the
   * intake item. A stale snapshot is contention, not a failure: it retries on fresh data. Any other error is counted per
   * record version before it propagates, so a permanently failing record stops after `PII_MAX_ATTEMPTS`.
   */
  async handle({ intakeItemId, recordVersion }: PiiJobData): Promise<void> {
    try {
      await this.pii.run(intakeItemId, recordVersion);
    } catch (error) {
      if (error instanceof PiiIncompleteError) {
        if (error.terminal) return;
        throw error;
      }
      if (error instanceof PiiStaleSnapshotError) throw error;
      const attempts = await this.pii.recordFailure(intakeItemId, error);
      if (attempts >= PII_MAX_ATTEMPTS) return;
      throw error;
    }
  }
}
