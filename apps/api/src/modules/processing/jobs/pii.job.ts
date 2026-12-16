import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { PiiService } from '../services/pii.service';

export interface PiiJobData {
  intakeItemId: string;
}

/** `processing.pii` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class PiiJob extends BaseJob<PiiJobData> {
  readonly name = 'processing.pii';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly pii: PiiService) {
    super();
  }

  idempotencyKey({ intakeItemId }: PiiJobData): string {
    return `${intakeItemId}:pii`;
  }

  async handle({ intakeItemId }: PiiJobData): Promise<void> {
    await this.pii.run(intakeItemId);
  }
}
