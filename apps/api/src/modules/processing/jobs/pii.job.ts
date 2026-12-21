import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { PiiService } from '../services/pii.service';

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

  async handle({ intakeItemId }: PiiJobData): Promise<void> {
    await this.pii.run(intakeItemId);
  }
}
