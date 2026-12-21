import { Injectable } from '@nestjs/common';
import { BaseJob, RetryPolicy } from '../../../core/queue/base-job';
import { EditionizeService } from '../services/editionize.service';

export interface EditionizeJobData {
  recordId: string;
}

/** `processing.editionize` (Feature004 §4 step 6a): per-edition relevance and draft copy. */
@Injectable()
export class EditionizeJob extends BaseJob<EditionizeJobData> {
  readonly name = 'processing.editionize';
  readonly retry: RetryPolicy = { retryLimit: 3, retryDelaySeconds: 60, retryBackoff: true };

  constructor(private readonly editionize: EditionizeService) {
    super();
  }

  idempotencyKey({ recordId }: EditionizeJobData): string {
    return `${recordId}:editionize`;
  }

  async handle({ recordId }: EditionizeJobData): Promise<void> {
    await this.editionize.run(recordId);
  }
}
