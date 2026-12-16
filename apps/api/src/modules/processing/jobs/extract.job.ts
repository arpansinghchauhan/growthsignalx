import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { ExtractService } from '../services/extract.service';

export interface ExtractJobData {
  intakeItemId: string;
}

/** `processing.extract` (Feature004 §4): idempotent by (intake item, step). */
@Injectable()
export class ExtractJob extends BaseJob<ExtractJobData> {
  readonly name = 'processing.extract';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly extract: ExtractService) {
    super();
  }

  idempotencyKey({ intakeItemId }: ExtractJobData): string {
    return `${intakeItemId}:extract`;
  }

  async handle({ intakeItemId }: ExtractJobData): Promise<void> {
    await this.extract.run(intakeItemId);
  }
}
